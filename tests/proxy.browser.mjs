import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { initialConfig } from '../src/rules.ts';

test('isolated MV3 HTTP and HTTPS proxies, authentication, mode switch, cold restart and failure', async t => {
  const root = await mkdtemp(join(tmpdir(), 'proxy-test-'));
  const dir = join(root, 'extension');
  const second = join(root, 'controller');
  let context;
  const servers = [];
  t.after(async () => {
    await context?.close();
    for (const server of servers) server.close();
    await rm(root, { force: true, recursive: true, maxRetries: 3 });
  });
  await mkdir(join(dir, 'proxy'), { recursive: true });
  await mkdir(second);
  await writeFile(join(second, 'manifest.json'), JSON.stringify({
    manifest_version: 3, name: 'Other controller', version: '1.0',
    permissions: ['proxy'], background: { service_worker: 'takeover.js' },
  }));
  await writeFile(join(second, 'takeover.js'), 'chrome.runtime.onInstalled.addListener(() => {});');
  for (const file of ['rules', 'proxy/index', 'proxy/routing', 'proxy/credentials']) {
    const source = await readFile(new URL('../src/' + file + '.ts', import.meta.url), 'utf8');
    await writeFile(join(dir, file + '.js'), stripTypeScriptTypes(source).replaceAll(".ts'", ".js'"));
  }
  // Pre-grant only the fixture's permissions to avoid interactive browser prompts.
  await writeFile(join(dir, 'manifest.json'), JSON.stringify({
    manifest_version: 3, name: 'Proxy test', version: '1.0',
    permissions: ['storage', 'proxy', 'webRequest', 'webRequestAuthProvider'],
    host_permissions: ['http://*/*', 'https://*/*'],
    background: { service_worker: 'worker.js', type: 'module' },
  }));
  await writeFile(join(dir, 'worker.js'), `
    import { applyProxy, proxyStatus, registerProxy } from './proxy/index.js';
    registerProxy();
    self.statusText = proxyStatus;
    self.save = async (c, interrupt = false) => {
      const { config } = await chrome.storage.local.get('config');
      const { proxyVault, committed } = await applyProxy(c, config ?? { profiles: [] });
      if (interrupt) return;
      await chrome.storage.local.set({ config: c, proxyVault });
      await committed();
    };
  `);
  async function server(handler, tls) {
    const s = (tls ? createHttpsServer(tls, handler) : createServer(handler)).listen(0, '127.0.0.1');
    servers.push(s);
    await once(s, 'listening');
    return s.address().port;
  }
  let direct = 0;
  const origin = await server((_, res) => { direct++; res.end('direct'); });
  let challenges = 0;
  let accepted = 0;
  const port = await server((req, res) => {
    if (req.headers['proxy-authorization'] !== 'Basic ' + Buffer.from('fakeuser:fakepassword').toString('base64')) {
      challenges++;
      res.writeHead(407, { 'Proxy-Authenticate': 'Basic realm="test"' }).end();
    } else {
      accepted++;
      res.end('authenticated');
    }
  });
  const gitOpenSSL = 'C:/Program Files/Git/usr/bin/openssl.exe';
  execFileSync(existsSync(gitOpenSSL) ? gitOpenSSL : 'openssl', [
    'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes',
    '-days', '1', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1',
    '-keyout', 'key.pem', '-out', 'cert.pem',
  ], { cwd: root });
  const cert = await readFile(join(root, 'cert.pem'));
  const spki = new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' });
  const fingerprint = createHash('sha256').update(spki).digest('base64');
  const other = await server((req, res) => {
    assert.equal(req.socket.encrypted, true);
    assert.match(req.url, /^http:\/\//);
    assert.equal(req.headers['proxy-authorization'], undefined);
    res.end('second');
  }, { cert, key: await readFile(join(root, 'key.pem')) });
  async function launch() {
    const extensions = [dir, second].join(',');
    context = await chromium.launchPersistentContext(join(root, 'profile'), {
      channel: 'chromium', headless: true,
      args: ['--disable-extensions-except=' + extensions, '--load-extension=' + extensions,
        '--ignore-certificate-errors-spki-list=' + fingerprint,
        '--host-resolver-rules=MAP *.test 127.0.0.1'],
    });
    const predicate = w => w.url().endsWith('/worker.js');
    return context.serviceWorkers().find(predicate) ?? await context.waitForEvent('serviceworker', { predicate });
  }
  let worker = await launch();
  await worker.evaluate(() => chrome.proxy.settings.set({ value: { mode: 'direct' } }));
  const c = initialConfig();
  c.profiles[1].proxy = { scheme: 'http', host: '127.0.0.1', port, username: 'fakeuser', password: 'fakepassword' };
  c.profiles[2].proxy = { scheme: 'https', host: '127.0.0.1', port: other };
  c.rules['one.test'] = { profileId: 'low', enabled: true };
  c.rules['two.test'] = { profileId: 'medium', enabled: true };
  c.lists.except = { 'one.test': { enabled: true }, 'two.test': { enabled: true } };
  await worker.evaluate(c => self.save(c), c);
  const stored = await worker.evaluate(() => chrome.storage.local.get(null));
  assert.doesNotMatch(JSON.stringify(stored), /fakeuser|fakepassword/);
  assert.equal(stored.proxyVault.low.iv.length, 12);
  const visit = async host => {
    const page = await context.newPage();
    try {
      const response = await page.goto('http://' + host + '.test:' + origin + '/', { timeout: 5000 });
      return await response.text();
    } finally {
      await page.close();
    }
  };
  assert.equal(await visit('one'), 'authenticated');
  assert.equal(await visit('www.one'), 'authenticated');
  assert.equal(await visit('mail.one'), 'direct');
  assert.equal(await visit('two'), 'second');
  assert.equal(await visit('other'), 'direct');
  stored.config.mode = 'only';
  stored.config.lists.only['one.test'] = true;
  await worker.evaluate(c => self.save(c), stored.config);
  assert.equal(await visit('two'), 'direct');
  assert.equal(await visit('one'), 'authenticated');
  stored.config.mode = 'except';
  stored.config.defaultId = 'medium';
  await worker.evaluate(c => self.save(c), stored.config);
  const interrupted = structuredClone(stored.config);
  interrupted.profiles[1].proxy = { ...interrupted.profiles[2].proxy };
  await worker.evaluate(c => self.save(c, true), interrupted);
  const snapshot = await worker.evaluate(() => chrome.storage.local.get(null));
  assert.deepEqual(snapshot.config, stored.config);
  assert.deepEqual(snapshot.proxyVault, stored.proxyVault);
  await context.close();
  const first = challenges;
  worker = await launch();
  assert.equal(await worker.evaluate(() => self.statusText()), null);
  assert.equal(await worker.evaluate(async () => (await chrome.proxy.settings.get({})).value.mode), 'pac_script');
  assert.equal(await visit('one'), 'authenticated');
  assert.ok(challenges > first);
  assert.equal(await visit('two'), 'second');
  await context.close();
  worker = await launch();
  const prior = direct;
  const priorAuth = accepted;
  assert.equal(await worker.evaluate(() => self.statusText()), null);
  await worker.evaluate(async () => {
    const { proxyVault } = await chrome.storage.local.get('proxyVault');
    proxyVault.low.data[0] ^= 1;
    await chrome.storage.local.set({ proxyVault });
  });
  await assert.rejects(visit('one'));
  assert.equal(accepted, priorAuth);
  assert.equal(direct, prior);
  const auth = { reason: 'auth', profileId: 'low' };
  assert.deepEqual(await worker.evaluate(() => self.statusText()), auth);
  stored.config.profiles[3].minutes += 1;
  await worker.evaluate(c => self.save(c), stored.config);
  assert.deepEqual(await worker.evaluate(() => self.statusText()), auth);
  assert.equal(await visit('two'), 'second');
  assert.deepEqual(await worker.evaluate(() => self.statusText()), auth);
  await worker.evaluate(async proxyVault => {
    await chrome.storage.local.set({ proxyVault });
    await new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase('proxy');
      request.onsuccess = resolve;
      request.onerror = reject;
    });
  }, stored.proxyVault);
  await assert.rejects(visit('one'));
  assert.equal(accepted, priorAuth);
  assert.equal(direct, prior);
  const wrong = structuredClone(stored.config);
  Object.assign(wrong.profiles[1].proxy, { username: 'fakeuser', password: 'bad-password' });
  await worker.evaluate(c => self.save(c), wrong);
  const beforeWrong = challenges;
  await assert.rejects(visit('one'));
  assert.equal(challenges - beforeWrong, 2);
  assert.equal(direct, prior);
  assert.deepEqual(await worker.evaluate(() => self.statusText()), auth);
  const changed = stored.config;
  changed.profiles[1].proxy = { ...changed.profiles[2].proxy };
  await worker.evaluate(c => self.save(c), changed);
  assert.deepEqual(await worker.evaluate(async () => (await chrome.storage.local.get('proxyVault')).proxyVault), {});
  assert.equal(await visit('one'), 'second');
  assert.equal(await worker.evaluate(() => self.statusText()), null);
  servers[2].close();
  servers[2].closeAllConnections();
  await assert.rejects(visit('one'));
  assert.equal(direct, prior);
  const connection = { reason: 'connection', profileId: 'low' };
  assert.deepEqual(await worker.evaluate(() => self.statusText()), connection);
  servers[1].close();
  servers[1].closeAllConnections();
  changed.profiles[1].proxy = { scheme: 'http', host: '127.0.0.1', port };
  await worker.evaluate(c => self.save(c), changed);
  await assert.rejects(visit('one'));
  assert.equal(direct, prior);
  assert.deepEqual(await worker.evaluate(() => self.statusText()), connection);
  const controller = context.serviceWorkers().find(w => w.url().endsWith('/takeover.js'));
  await controller.evaluate(() => chrome.proxy.settings.set({ value: { mode: 'direct' } }));
  assert.deepEqual(await worker.evaluate(() => self.statusText()), { reason: 'control' });
  await worker.evaluate(c => self.save(c), initialConfig());
  assert.equal(await controller.evaluate(async () => (await chrome.proxy.settings.get({})).levelOfControl),
    'controlled_by_this_extension');
  await controller.evaluate(() => chrome.proxy.settings.clear({}));
  assert.notEqual(await worker.evaluate(async () => (await chrome.proxy.settings.get({})).levelOfControl),
    'controlled_by_this_extension');
  assert.equal(await worker.evaluate(() => self.statusText()), null);
});
