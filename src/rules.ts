import type { Config, Profile } from './model.ts';

export function initialConfig(): Config {
  return {
    profiles: [
      { id: 'real', name: 'Real', kind: 'real' },
      { id: 'low', name: 'Low', kind: 'low', radius: 200, minutes: 10 },
      { id: 'medium', name: 'Medium', kind: 'medium', radius: 500, minutes: 30 },
      { id: 'high', name: 'High', kind: 'high', radius: 2000, minutes: 60 },
    ],
    defaultId: 'real',
    mode: 'except',
    lists: { except: {}, only: {} },
    rules: {},
  };
}

export function validateProfile(p: Profile): void {
  if (p.paranoid !== undefined && typeof p.paranoid !== 'boolean') throw new Error('Invalid Paranoid mode.');
  if (!p.id.trim() || !p.name.trim()) throw new Error('Profile ID and name are required.');
  if (p.kind === 'fixed') {
    if (p.address !== undefined && typeof p.address !== 'string') throw new Error('Invalid address.');
    if (!Number.isFinite(p.latitude) || Math.abs(p.latitude!) > 90 ||
        !Number.isFinite(p.longitude) || Math.abs(p.longitude!) > 180) {
      throw new Error('Latitude must be within ±90 and longitude within ±180.');
    }
  } else {
    if (!['real', 'low', 'medium', 'high'].includes(p.kind) || p.id !== p.kind) {
      throw new Error('Invalid built-in profile.');
    }
    if (p.kind !== 'real' && (!Number.isFinite(p.radius) || p.radius! <= 0 ||
        !Number.isFinite(p.minutes) || p.minutes! < 0)) {
      throw new Error('Use a positive radius and a non-negative cache duration.');
    }
  }
  if (p.languages !== undefined) {
    if (!Array.isArray(p.languages) || p.languages.some(tag => typeof tag !== 'string') ||
        Intl.getCanonicalLocales(p.languages).length !== p.languages.length) {
      throw new Error('Use distinct language tags.');
    }
  }
  if (p.locale !== undefined && (typeof p.locale !== 'string' || !Intl.getCanonicalLocales(p.locale).length)) {
    throw new Error('Invalid locale.');
  }
  if (p.timeZone !== undefined) {
    if (typeof p.timeZone !== 'string' || /^[+-]/.test(p.timeZone)) throw new Error('Use an IANA time zone.');
    new Intl.DateTimeFormat(undefined, { timeZone: p.timeZone });
  }
}

// 0.1.0 stored true for native bypass and false when applying a site profile.
// Only upgrade the copy returned by storage. New entries are never booleans.
export function upgradeExceptions(c: Config): Config {
  for (const [key, value] of Object.entries(c?.lists?.except ?? {})) {
    if (typeof value !== 'boolean') continue;
    c.lists.except[key] = value
      ? { enabled: true, native: true }
      : { enabled: c.rules?.[key]?.enabled === true };
  }
  return c;
}

export function validateConfig(c: Config): void {
  if (c.mode !== 'only' && c.mode !== 'except') throw new Error('Invalid coverage mode.');
  const ids = new Set<string>();
  const builtIns = new Set<string>();
  for (const p of c.profiles) {
    validateProfile(p);
    if (ids.has(p.id)) throw new Error('Duplicate profile ID.');
    ids.add(p.id);
    if (p.kind !== 'fixed') builtIns.add(p.kind);
  }
  if (builtIns.size !== 4 || !ids.has(c.defaultId)) throw new Error('Missing built-in or default profile.');
  for (const list of [c.lists.only, c.lists.except, c.rules]) {
    if (!list || typeof list !== 'object' || Array.isArray(list)) throw new Error('Invalid site list.');
    for (const key of Object.keys(list)) {
      if (normalizeKey(key) !== key) throw new Error('Non-canonical site key.');
    }
  }
  for (const enabled of Object.values(c.lists.only)) {
    if (typeof enabled !== 'boolean') throw new Error('Invalid coverage state.');
  }
  for (const entry of Object.values(c.lists.except)) {
    if (typeof entry?.enabled !== 'boolean' || (entry.native !== undefined && typeof entry.native !== 'boolean')) {
      throw new Error('Invalid coverage state.');
    }
  }
  for (const rule of Object.values(c.rules)) {
    if (!ids.has(rule.profileId) || typeof rule.enabled !== 'boolean') throw new Error('Invalid assignment.');
  }
}

function isIp(host: string) {
  return host.startsWith('[') || /^\d+\.\d+\.\d+\.\d+$/.test(host);
}

function hostname(input: string): string {
  if (!input || /[\s*/\\?#@%]/.test(input) || (input.includes(':') && !/^\[[\da-f:.]+\]$/i.test(input))) {
    throw new Error('Enter a hostname without a scheme, port or path.');
  }
  const host = new URL('https://' + input).hostname.replace(/\.$/, '');
  if (!isIp(host) && (host.length > 253 || host.split('.').some(label =>
    !/^[a-z0-9_-]{1,63}$/.test(label) || label.startsWith('-') || label.endsWith('-')))) {
    throw new Error('Invalid host label.');
  }
  return host;
}

export function normalizeKey(input: string): string {
  const key = input.trim();
  const wildcard = key.startsWith('*.');
  const zone = key.startsWith('.');
  const host = hostname(key.slice(wildcard ? 2 : zone ? 1 : 0));
  if ((zone && host.includes('.')) || ((wildcard || zone) && isIp(host))) {
    throw new Error('Invalid wildcard or zone.');
  }
  return wildcard || zone || (!host.includes('.') && host !== 'localhost' && !isIp(host))
    ? '*.' + host : host;
}

function hasWwwAlias(key: string) {
  return key.includes('.') && !key.startsWith('*.') && !key.startsWith('www.') && !isIp(key) && key.length <= 249;
}

export function activeKeys(c: Config) {
  const keys = new Set([
    ...Object.keys(c.rules).filter(key => c.mode === 'only' && c.rules[key]!.enabled),
    ...Object.keys(c.lists[c.mode]),
  ]);
  // Chrome and PAC must partition the same hosts as resolve(), without persisting aliases.
  for (const key of keys) {
    if (hasWwwAlias(key)) keys.add('www.' + key);
  }
  return keys;
}

export function resolve(c: Config, host: string): {
  covered: boolean; profile: Profile; rule?: string; listKey?: string; active: boolean;
} {
  const exact = hostname(/^https?:\/\//i.test(host) ? new URL(host).hostname : host);
  const candidates = [exact];
  if (exact.startsWith('www.') && hasWwwAlias(exact.slice(4))) candidates.push(exact.slice(4));
  if (!isIp(exact)) {
    for (let i = exact.indexOf('.'); i >= 0; i = exact.indexOf('.', i + 1)) {
      candidates.push('*' + exact.slice(i));
    }
  }
  const list = c.lists[c.mode];
  const listKey = candidates.find(key => Object.hasOwn(list, key));
  const exception = c.mode === 'except' && listKey ? c.lists.except[listKey] : undefined;
  const active = c.mode === 'only' ? !!listKey && c.lists.only[listKey] === true : !!exception?.enabled;
  let rule: string | undefined;
  let covered = true;
  if (c.mode === 'only') {
    rule = candidates.find(key => c.rules[key]?.enabled);
    covered = active;
  } else if (active && listKey) {
    const assigned = c.rules[listKey];
    if (exception?.native || !assigned) covered = false;
    else if (assigned.enabled) rule = listKey;
  }
  const id = rule ? c.rules[rule]!.profileId : c.defaultId;
  const profile = c.profiles.find(p => p.id === id);
  if (!profile) throw new Error('Missing assigned profile.');
  return { covered, profile, rule, listKey, active };
}

export function searchKeys(keys: string[], query: string): string[] {
  const filter = query.trim().toLowerCase();
  if (!filter) return keys;
  if (!filter.includes('*')) {
    try {
      const exact = normalizeKey(filter);
      return keys.filter(key => key === exact);
    } catch {
      return [];
    }
  }
  const parts = filter.split('*');
  const first = parts.shift()!;
  const last = parts.pop()!;
  return keys.filter(key => {
    if (!key.startsWith(first) || !key.endsWith(last)) return false;
    let offset = first.length;
    for (const part of parts) {
      const index = key.indexOf(part, offset);
      if (index < 0) return false;
      offset = index + part.length;
    }
    return offset <= key.length - last.length;
  });
}

export function conflicts(c: Config, keys: string[], profileId: string): string[] {
  return [...new Set(keys.map(normalizeKey))].filter(key =>
    c.rules[key] && c.rules[key].profileId !== profileId);
}

export function assign(c: Config, keys: string[], profileId: string, confirmed = false): Config {
  if (!c.profiles.some(p => p.id === profileId)) throw new Error('Unknown profile.');
  const rules = { ...c.rules };
  const lists = { except: { ...c.lists.except }, only: { ...c.lists.only } };
  for (const key of keys.map(normalizeKey)) {
    if (!confirmed && rules[key] && rules[key].profileId !== profileId) {
      throw new Error('Confirm transfer of ' + key + '.');
    }
    rules[key] = { profileId, enabled: true };
    if (c.mode === 'only') lists.only[key] = true;
    else lists.except[key] = { enabled: true };
  }
  return { ...c, rules, lists };
}

export function deleteProfile(c: Config, id: string): Config {
  if (c.profiles.find(p => p.id === id)?.kind !== 'fixed') throw new Error('Select a fixed profile.');
  if (id === c.defaultId || Object.values(c.rules).some(rule => rule.profileId === id)) {
    throw new Error('Change the default or remove all assignments before deleting this profile.');
  }
  return { ...c, profiles: c.profiles.filter(p => p.id !== id) };
}
