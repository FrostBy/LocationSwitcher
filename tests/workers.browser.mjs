import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';

const read = () => [
  navigator.language, Intl.NumberFormat().resolvedOptions().locale,
  Intl.DateTimeFormat().resolvedOptions().timeZone, Temporal.Now.timeZoneId(),
  Temporal.Now.zonedDateTimeISO('UTC').timeZoneId, new Date('2024-01-01Z').getTimezoneOffset(),
];
const script = `'use strict';
  const first = (${read})();
  self.onmessage = e => postMessage([first, e.data, self.name, (function () { return this === undefined; })()]);`;

test('Paranoid mode is opt-in per profile and scoped to dedicated workers', { timeout: 45000 }, async t => {
  const server = createServer((req, res) => {
    if (req.url.endsWith('.js')) {
      res.setHeader('content-type', 'text/javascript');
      if (req.url === '/restricted.js') {
        res.setHeader('Content-Security-Policy', "connect-src 'none'");
        return res.end(`const first = (${read})();
          fetch(${JSON.stringify('http://' + req.headers.host + '/probe')})
            .then(() => postMessage('connected'), () => postMessage([first, location.pathname, 'blocked']));`);
      }
      if (req.url === '/dir/classic.js') return res.end('importScripts("./child.js");');
      if (req.url === '/dir/module.js') return res.end('import "./child.js";');
      if (req.url === '/shared.js') return res.end(`onconnect = e => e.ports[0].postMessage((${read})())`);
      if (req.url === '/sw.js') return res.end(`onmessage = e => e.ports[0].postMessage((${read})())`);
      if (req.url === '/dir/child.js') return res.end(script);
      res.statusCode = 404;
      return res.end();
    }
    if (req.url === '/strict') res.setHeader('Content-Security-Policy', "worker-src 'self'");
    res.setHeader('content-type', 'text/html');
    res.end(`<script>
      window.first = (${read})();
      if (location.pathname !== '/strict') {
        const url = URL.createObjectURL(new Blob([${JSON.stringify('postMessage((' + read + ')())')}]));
        const worker = new Worker(url);
        URL.revokeObjectURL(url);
        window.early = new Promise((ok, fail) => {
          worker.onmessage = e => { worker.terminate(); ok(e.data); };
          worker.onerror = () => fail(Error('Early blob failed'));
        });
      }
    </script>`);
  });
  server.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const extension = resolve('.output/chrome-mv3');
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true,
    args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension],
  });
  t.after(() => context.close());
  context.setDefaultTimeout(5000);
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const settings = await context.newPage();
  await settings.goto(new URL('/options.html', worker.url()).href);
  await settings.evaluate(async () => {
    await chrome.storage.local.set({ uiLanguage: 'en' });
    const { value: config } = await chrome.runtime.sendMessage({ action: 'load' });
    Object.assign(config.profiles[1], { timeZone: 'Europe/Berlin', languages: ['de-DE'], locale: 'de-DE' });
    Object.assign(config.profiles[2], { timeZone: 'Asia/Tokyo', languages: ['ja-JP'], locale: 'ja-JP', paranoid: true });
    config.rules = {
      'one.localhost': { enabled: true, profileId: 'low' },
      '*.one.localhost': { enabled: true, profileId: 'medium' },
    };
    config.lists.except = {
      'one.localhost': { enabled: true }, '*.one.localhost': { enabled: true },
      'skip.one.localhost': { enabled: true, native: true },
    };
    const result = await chrome.runtime.sendMessage({ action: 'save', config });
    if (result.error) throw Error(result.error);
  });
  await settings.reload();
  const page = await context.newPage();
  const visit = host => page.goto('http://' + host + '.localhost:' + server.address().port);
  const run = (type = 'classic', mime, path = '/dir/' + type + '.js') => page.evaluate(({ type, mime, path, script }) => {
    const url = mime === undefined ? path : URL.createObjectURL(new Blob([script], { type: mime }));
    const w = new Worker(url, { type, name: 'probe' });
    if (mime !== undefined) URL.revokeObjectURL(url);
    return new Promise((ok, fail) => {
      const timer = setTimeout(() => fail(Error('No worker reply')), 4000);
      w.onerror = e => { clearTimeout(timer); e.preventDefault(); ok('blocked'); };
      w.onmessage = e => { clearTimeout(timer); w.terminate(); ok(e.data); };
      w.postMessage('hello');
    });
  }, { type, mime, path, script });
  const reply = values => [values, 'hello', 'probe', true];
  await visit('control');
  const native = await page.evaluate(() => window.first);
  assert.equal(native.length, 6);
  const types = ['classic', 'module'];
  const controls = ['text/plain', 'application/json', 'image/png'];
  const unwrapped = new Map();
  for (const type of types) {
    assert.deepEqual(await run(type, undefined, '/restricted.js'), [native, '/restricted.js', 'blocked']);
    for (const mime of controls) unwrapped.set(type + mime, await run(type, mime));
  }
  await visit('one');
  assert.deepEqual(await page.evaluate(() => window.early), native);
  assert.deepEqual(await run(), reply(native));
  const edit = settings.getByRole('button', { name: 'Edit Low' });
  const checkbox = settings.getByRole('checkbox', { name: 'Paranoid mode' });
  const save = settings.getByRole('button', { name: 'Save profile' });
  await edit.click();
  assert.equal(await checkbox.isChecked(), false);
  await checkbox.check();
  await save.click();
  await edit.waitFor();
  await settings.reload();
  await edit.click();
  assert.equal(await checkbox.isChecked(), true);
  for (const [host, expected] of [
    ['one', ['de-DE', 'de-DE', 'Europe/Berlin', 'Europe/Berlin', 'UTC', -60]],
    ['two.one', ['ja-JP', 'ja-JP', 'Asia/Tokyo', 'Asia/Tokyo', 'UTC', -540]],
    ['skip.one', native],
  ]) {
    await visit(host);
    assert.deepEqual(await page.evaluate(() => window.first), expected);
    assert.deepEqual(await page.evaluate(() => window.early), expected);
    for (const type of types) {
      assert.deepEqual(await run(type), reply(native));
      assert.deepEqual(await run(type, 'text/javascript'), reply(expected));
    }
  }
  await visit('one');
  const regional = await page.evaluate(() => window.first);
  for (const type of types) {
    assert.deepEqual(await run(type, undefined, '/restricted.js'), [native, '/restricted.js', 'blocked']);
    for (const mime of ['application/x-javascript', 'Application/X-JavaScript; charset=utf-8',
      'text/x-ecmascript', 'application/ecmascript', 'text/javascript1.5', 'text/jscript', 'text/livescript', '']) {
      assert.deepEqual(await run(type, mime), reply(regional), type + ' ' + mime);
    }
    for (const mime of controls) assert.deepEqual(await run(type, mime), unwrapped.get(type + mime));
  }
  const untouched = await page.evaluate(async () => {
    const get = port => new Promise(ok => { port.onmessage = e => ok(e.data); });
    const shared = new SharedWorker('/shared.js');
    const data = await get(shared.port);
    shared.port.close();
    await navigator.serviceWorker.register('/sw.js');
    const registration = await navigator.serviceWorker.ready;
    const channel = new MessageChannel();
    registration.active.postMessage('read', [channel.port2]);
    const sw = await get(channel.port1);
    await registration.unregister();
    return [data, sw];
  });
  assert.deepEqual(untouched, [native, native]);
  await page.goto(new URL('/strict', page.url()).href);
  assert.deepEqual(await run(), reply(native));
  assert.equal(await run('classic', 'text/javascript'), 'blocked');
  await checkbox.uncheck();
  await save.click();
  await edit.waitFor();
  await page.reload();
  assert.deepEqual(await run(), reply(native));
});
