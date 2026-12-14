import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { installOnce } from './install.mjs';

test('installed production proxy authenticates the first navigation after restart', {
  skip: process.env.LOCATION_SWITCHER_RESTART !== '1', timeout: 90000,
}, async t => {
  const root = await mkdtemp(join(tmpdir(), 'proxy-startup-'));
  let context;
  const servers = [];
  t.after(async () => {
    await context?.close();
    for (const server of servers) server.close();
    await rm(root, { force: true, recursive: true, maxRetries: 3 });
  });
  async function listen(server) {
    servers.push(server);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return server.address().port;
  }
  const gitOpenSSL = 'C:/Program Files/Git/usr/bin/openssl.exe';
  execFileSync(existsSync(gitOpenSSL) ? gitOpenSSL : 'openssl', [
    'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes',
    '-days', '1', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1',
    '-keyout', 'key.pem', '-out', 'cert.pem',
  ], { cwd: root });
  const cert = await readFile(join(root, 'cert.pem'));
  const spki = new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' });
  const fingerprint = createHash('sha256').update(spki).digest('base64');
  let direct = 0;
  const origin = await listen(createServer((_, res) => { direct++; res.end('direct'); }));
  const launch = (install = false) => chromium.launchPersistentContext(join(root, 'profile'), {
    channel: 'chromium', headless: !install, locale: 'en-US',
    ignoreDefaultArgs: ['--disable-extensions'],
    args: ['--lang=en-US', '--ignore-certificate-errors-spki-list=' + fingerprint,
      '--host-resolver-rules=MAP startup.test 127.0.0.1'],
  });
  context = await launch(true);
  await installOnce(context);
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const options = new URL('/options.html', worker.url()).href;
  const expected = 'Basic ' + Buffer.from('fakeuser:fakepassword').toString('base64');
  for (const scheme of ['http', 'https']) {
    let url;
    let reject;
    const attempts = [];
    function handle(req, res) {
      if (req.url !== url) return res.writeHead(404).end();
      const auth = req.headers['proxy-authorization'];
      attempts.push(!auth ? 'challenge' : auth === expected ? 'credentials' : 'unexpected');
      if (reject || auth !== expected) {
        res.writeHead(407, { 'Proxy-Authenticate': 'Basic realm="test"' }).end();
      } else {
        res.end('authenticated via ' + scheme);
      }
    }
    const proxy = scheme === 'http' ? createServer(handle)
      : createHttpsServer({ cert, key: await readFile(join(root, 'key.pem')) }, handle);
    const port = await listen(proxy);
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    await page.goto(options);
    await page.getByRole('button', { name: 'Edit Real', exact: true }).click();
    const field = name => page.getByLabel(name, { exact: true });
    await page.getByRole('combobox', { name: 'Connection' }).selectOption(scheme);
    await field('Host').fill('127.0.0.1');
    await field('Port').fill(String(port));
    await field('Username').fill('fakeuser');
    await field('Password').fill('fakepassword');
    await page.getByRole('button', { name: 'Save profile' }).click();
    await page.getByText(scheme.toUpperCase() + ' proxy').waitFor();
    assert.ok(await page.evaluate(() => chrome.permissions.contains({
      permissions: ['webRequest', 'webRequestAuthProvider'],
    })));

    for (const outcome of ['success', 'rejected', 'offline']) {
      await context.close();
      if (outcome === 'offline') {
        proxy.close();
        await once(proxy, 'close');
      }
      reject = outcome === 'rejected';
      attempts.length = 0;
      url = 'http://startup.test:' + origin + '/' + scheme + '/' + outcome;
      // No worker lookup or extension page before the first navigation.
      context = await launch();
      const navigation = context.pages()[0].goto(url, { timeout: 10000 }).catch(async error => {
        if (outcome === 'success') {
          const sw = context.serviceWorkers()[0];
          const status = await sw?.evaluate(async () => ({
            listeners: chrome.webRequest?.onAuthRequired.hasListeners(),
            issue: (await chrome.storage.session.get('proxyError')).proxyError?.reason,
            control: (await chrome.proxy.settings.get({})).levelOfControl,
          }));
          t.diagnostic(JSON.stringify({ scheme, attempts, direct, status }));
        }
        throw error;
      });
      if (outcome === 'success') {
        assert.equal(await (await navigation).text(), 'authenticated via ' + scheme);
      } else {
        await assert.rejects(navigation, outcome === 'offline' ? /ERR_PROXY_CONNECTION_FAILED/ : /ERR_/);
      }
      assert.deepEqual(attempts, outcome === 'offline' ? [] : ['challenge', 'credentials']);
      assert.equal(direct, 0);
      t.diagnostic(scheme + ' ' + outcome + ' - attempts: ' + attempts.length + ', direct: ' + direct);
    }
  }
});
