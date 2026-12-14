import type { Config, ProxyConfig } from '../model.ts';
import { normalizeProxy } from './routing.ts';

type Cipher = { iv: number[]; data: number[] };
export type Vault = Record<string, Cipher>;
const encoder = new TextEncoder();

async function key(create: boolean): Promise<CryptoKey> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('proxy', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('keys');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    const existing = await new Promise<CryptoKey | undefined>((resolve, reject) => {
      const request = db.transaction('keys').objectStore('keys').get('aes');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    if (existing) return existing;
    if (!create) throw new Error('Missing encryption key.');
    const generated = await crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
    );
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('keys', 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      tx.objectStore('keys').add(generated, 'aes');
    });
    return generated;
  } finally {
    db.close();
  }
}

function binding(id: string, p: ProxyConfig) {
  return JSON.stringify([id, p.scheme, p.host, p.port]);
}

export async function savedCredentials(): Promise<Vault> {
  return (await chrome.storage.local.get<{ proxyVault?: Vault }>('proxyVault')).proxyVault ?? {};
}

export async function prepareCredentials(next: Config, previous: Config, saved: Vault) {
  const vault: Vault = Object.create(null);
  for (const profile of next.profiles) {
    if (!profile.proxy) continue;
    const { id } = profile;
    const p = normalizeProxy(profile.proxy);
    const { scheme, host, port, username, password } = p;
    profile.proxy = { scheme, host, port };
    if (p.clearCredentials) continue;
    const old = previous.profiles.find(item => item.id === id)?.proxy;
    const aad = binding(id, p);
    if (username && password) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const encrypted = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: encoder.encode(aad) },
        await key(true), encoder.encode(JSON.stringify({ username, password })),
      );
      vault[id] = { iv: [...iv], data: [...new Uint8Array(encrypted)] };
    } else if (old?.hasCredentials && binding(id, old) === aad) {
      if (Object.hasOwn(saved, id)) vault[id] = saved[id]!;
    } else {
      continue;
    }
    profile.proxy.hasCredentials = true;
  }
  return vault;
}

export async function decrypt(id: string, p: ProxyConfig, vault?: Vault) {
  const record = vault?.[id];
  if (!record) throw new Error('Missing credentials.');
  const data = await crypto.subtle.decrypt({
    name: 'AES-GCM', iv: new Uint8Array(record.iv),
    additionalData: encoder.encode(binding(id, p)),
  }, await key(false), new Uint8Array(record.data));
  return JSON.parse(new TextDecoder().decode(data));
}
