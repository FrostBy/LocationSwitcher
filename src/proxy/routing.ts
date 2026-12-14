import type { Config, ProxyConfig } from '../model.ts';
import { activeKeys, resolve } from '../rules.ts';

export function normalizeProxy(proxy: ProxyConfig): ProxyConfig {
  const { scheme, port, username, password } = proxy;
  const input = proxy.host.trim();
  if ((scheme !== 'http' && scheme !== 'https') ||
      !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Use an HTTP or HTTPS proxy with a port from 1 to 65535.');
  }
  if (!input || /[\s*/\\?#@%]/.test(input) ||
      (input.includes(':') && !/^\[[\da-f:.]+\]$/i.test(input))) {
    throw new Error('Enter only the proxy hostname or IP address.');
  }
  const host = new URL('http://' + input).hostname.replace(/\.$/, '');
  if (!host.startsWith('[') && (host.length > 253 || host.split('.').some(label =>
    !/^[a-z0-9-]{1,63}$/.test(label) || label.startsWith('-') || label.endsWith('-')))) {
    throw new Error('Invalid proxy hostname.');
  }
  if ((username !== undefined || password !== undefined) &&
      (typeof username !== 'string' || !username || typeof password !== 'string' || !password)) {
    throw new Error('Enter both a proxy username and password.');
  }
  return { ...proxy, host };
}

export function route(c: Config, host: string) {
  const { covered, profile } = resolve(c, host);
  return covered && profile.proxy ? profile : undefined;
}

export function routing(c: Config) {
  if (!c.profiles.some(p => p.proxy)) return;
  const keys = activeKeys(c);
  const table: Record<string, string> = Object.create(null);
  const profileIds = new Set<string>();
  let auth = false;
  // One representative per suffix is enough once more specific entries have their own row.
  for (const key of [...keys, '']) {
    let host = key || 'unlisted';
    if (key.startsWith('*.')) {
      let n = 0;
      do { host = 'x' + n++ + key.slice(1); } while (keys.has(host));
    }
    const profile = route(c, host);
    if (profile) profileIds.add(profile.id);
    const proxy = profile?.proxy;
    if (proxy?.hasCredentials) auth = true;
    table[key] = proxy
      ? (proxy.scheme === 'https' ? 'HTTPS ' : 'PROXY ') + proxy.host + ':' + proxy.port
      : 'DIRECT';
  }
  const values = Object.values(table);
  if (values.every(v => v === 'DIRECT')) return;
  const data = `var routes = ${JSON.stringify(table)};
function FindProxyForURL(url, host) {
  host = host.toLowerCase().replace(/\\.$/, "");
  if (host.indexOf(":") >= 0 && host[0] !== "[") host = "[" + host + "]";
  if (typeof routes[host] === "string") return routes[host];
  for (var i = host.indexOf("."); i >= 0; i = host.indexOf(".", i + 1)) {
    var match = routes["*" + host.slice(i)];
    if (match) return match;
  }
  return routes[""];
}`;
  return { data, auth, partial: values.includes('DIRECT'), profileIds };
}
