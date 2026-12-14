import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { initialConfig } from '../src/rules.ts';
import { normalizeProxy, routing } from '../src/proxy/routing.ts';
import { applyProxy, proxyStatus, registerProxy } from '../src/proxy/index.ts';
import { prepareCredentials } from '../src/proxy/credentials.ts';

const proxy = { scheme: 'http', host: 'a.test', port: 3128 };

test('only valid HTTP(S) endpoints and complete credentials are allowed', () => {
  for (const invalid of [{ host: 'a; DIRECT' }, { host: 'user@a' }, { host: 'a:3128' },
    { scheme: 'socks' }, { port: 0 }, { port: 1.5 }, { port: 65536 }, { username: 'user' }]) {
    assert.throws(() => normalizeProxy({ ...proxy, ...invalid }));
  }
  assert.equal(normalizeProxy({ ...proxy, host: 'BÜCHER.test.' }).host, 'xn--bcher-kva.test');
});

test('mandatory PAC routes by destination, respects both coverage modes and never includes credentials', () => {
  const c = initialConfig();
  c.profiles[1].proxy = { ...proxy, username: 'hidden', password: 'secret' };
  c.profiles[2].proxy = { ...proxy, scheme: 'https', host: 'b.test' };
  assert.equal(routing(c), undefined);
  c.rules = {
    '*.test': { profileId: 'low', enabled: true },
    '*.shop.test': { profileId: 'medium', enabled: true },
    'ads.shop.test': { profileId: 'real', enabled: true },
    'cdn.shop.test': { profileId: 'low', enabled: false },
  };
  c.lists.except = { '*.test': { enabled: true }, '*.shop.test': { enabled: true },
    'ads.shop.test': { enabled: true }, 'skip.test': { enabled: true, native: true } };
  const { data } = routing(c);
  assert.doesNotMatch(data, /hidden|secret/);
  const pac = runInNewContext(data + '; FindProxyForURL');
  assert.equal(pac('', 'skip.test'), 'DIRECT');
  assert.equal(pac('', 'ads.shop.test'), 'DIRECT');
  assert.equal(pac('', 'www.ads.shop.test'), 'DIRECT');
  assert.equal(pac('', 'www.skip.test'), 'DIRECT');
  assert.equal(pac('', 'mail.ads.shop.test'), 'HTTPS b.test:3128');
  assert.equal(pac('', 'shop.test'), 'PROXY a.test:3128');
  assert.equal(pac('', 'CDN.shop.test.'), 'HTTPS b.test:3128');
  c.mode = 'only';
  assert.equal(routing(c), undefined);
  c.lists.only['*.shop.test'] = true;
  c.lists.only['maps.shop.test'] = false;
  const only = runInNewContext(routing(c).data + '; FindProxyForURL');
  assert.equal(only('', 'shop.test'), 'DIRECT');
  assert.equal(only('', 'cdn.shop.test'), 'HTTPS b.test:3128');
  assert.equal(only('', 'maps.shop.test'), 'DIRECT');
  assert.equal(only('', 'www.maps.shop.test'), 'DIRECT');
});

test('permission denial, opaque prior routes and conflicting controllers prevent activation', async () => {
  const previous = initialConfig();
  const c = initialConfig();
  c.profiles[1].proxy = proxy;
  c.rules['site.test'] = { profileId: 'low', enabled: true };
  c.lists.except['site.test'] = { enabled: true };
  let allowed = false;
  let levelOfControl = 'controllable_by_this_extension';
  const writes = [];
  globalThis.chrome = {
    storage: { local: { get: async () => ({}), set: async () => {} }, session: { remove: async () => {} } },
    permissions: { contains: async () => allowed },
    proxy: { settings: {
      get: async () => ({ levelOfControl, value: { mode: 'system' } }),
      set: async value => writes.push(value),
    } },
  };
  await assert.rejects(applyProxy(c, previous), /permissions/);
  allowed = true;
  await assert.rejects(applyProxy(c, previous), /prior direct/);
  levelOfControl = 'controlled_by_other_extensions';
  await assert.rejects(applyProxy(c, previous), /control lost/);
  assert.deepEqual(writes, []);
});

test('deleting a profile or explicitly clearing credentials drops its ciphertext', async () => {
  const c = initialConfig();
  c.profiles.push({ id: 'temporary', kind: 'fixed', proxy: { ...proxy, hasCredentials: true } });
  const saved = { temporary: { iv: [1], data: [2] } };
  const next = structuredClone(c);
  next.profiles.at(-1).proxy.clearCredentials = true;
  assert.deepEqual(Object.keys(await prepareCredentials(next, c, saved)), []);
  assert.deepEqual(Object.keys(await prepareCredentials(initialConfig(), c, saved)), []);
});

test('webRequest alone registers error handling, extra permission enables scoped challenges', async () => {
  const c = initialConfig();
  c.profiles[1].proxy = { ...proxy, hasCredentials: true };
  c.rules['site.test'] = { profileId: 'low', enabled: true };
  c.lists.except['site.test'] = { enabled: true };
  let allowed = false;
  const event = () => ({
    addListener(fn) { this.fn = fn; },
    hasListener(fn) { return this.fn === fn; },
  });
  const web = { onAuthRequired: event(), onCompleted: event(), onErrorOccurred: event() };
  globalThis.chrome = {
    storage: {
      local: { get: async () => ({ config: c }) },
      session: { get: async () => ({}), set: async () => {} },
    },
    proxy: { settings: { onChange: event(), get: async () => ({ value: { mode: 'system' } }) } },
    permissions: { contains: async () => allowed, onAdded: event() },
    webRequest: web,
  };
  registerProxy();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(typeof web.onErrorOccurred.fn, 'function');
  assert.equal(web.onAuthRequired.fn, undefined);
  allowed = true;
  chrome.permissions.onAdded.fn();
  await new Promise(resolve => setImmediate(resolve));
  const challenge = { isProxy: true, url: 'https://site.test/', challenger: proxy };
  for (const patch of [{ isProxy: false }, { url: 'https://other.test/' },
    { challenger: { ...proxy, host: 'different.test' } }, { challenger: { ...proxy, port: 3129 } }]) {
    assert.deepEqual(await new Promise(resolve => web.onAuthRequired.fn({ ...challenge, ...patch }, resolve)), {});
  }
});

test('startup repairs obsolete owned PAC, failed rollback preserves committed ciphertext and reports a mismatch', async () => {
  const c = initialConfig();
  c.profiles[1].proxy = { ...proxy, hasCredentials: true };
  c.defaultId = 'low';
  const next = structuredClone(c);
  next.profiles[1].proxy.host = 'new.test';
  const snapshot = { config: c, proxyVault: { low: { iv: [1], data: [2] } } };
  const session = {};
  const value = { mode: 'pac_script', pacScript: { data: routing(next).data, mandatory: true } };
  const state = { levelOfControl: 'controlled_by_this_extension', value };
  let blocked = false;
  let onChange;
  globalThis.chrome = {
    storage: {
      local: { get: async () => structuredClone(snapshot) },
      session: {
        get: async () => session,
        set: async values => Object.assign(session, values),
        remove: async key => { delete session[key]; },
      },
    },
    permissions: { contains: async () => true, onAdded: { addListener() {} } },
    proxy: { settings: {
      get: async () => structuredClone(state),
      set: async ({ value }) => {
        if (blocked) throw new Error('Rejected setting');
        state.value = value;
      },
      onChange: { addListener(listener) { onChange = listener; } },
    } },
  };
  registerProxy();
  assert.equal(await proxyStatus(), null);
  assert.equal(state.value.pacScript.data, routing(c).data);
  const { rollback, proxyVault } = await applyProxy(next, c);
  assert.deepEqual(Object.keys(proxyVault), []);
  blocked = true;
  await assert.rejects(rollback(), /Rejected setting/);
  assert.deepEqual(snapshot.proxyVault.low.data, [2]);
  assert.deepEqual(await proxyStatus(), { reason: 'control' });
  blocked = false;
  await onChange();
  assert.equal(state.value.pacScript.data, routing(c).data);
  assert.equal(await proxyStatus(), null);
});
