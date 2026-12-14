import assert from 'node:assert/strict';
import { installOnce } from './install.mjs';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';

const restart = process.env.LOCATION_SWITCHER_RESTART === '1';

test(restart ? 'single install and 20 cold restarts' : 'production profiles, first script, frames and watches', { timeout: 120000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'location-test-'));
  const extension = resolve('.output/chrome-mv3');
  const server = createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(`<!doctype html><head><script>
      window.first = [navigator.language, Intl.DateTimeFormat().resolvedOptions().timeZone,
        new Date('2024-01-01T00:00:00Z').getTimezoneOffset(), ${JSON.stringify(req.headers['accept-language'])},
        Temporal.Now.timeZoneId(), Temporal.Now.zonedDateTimeISO().timeZoneId,
        Temporal.Now.zonedDateTimeISO('UTC').timeZoneId];
      window.locate = () => new Promise((ok, fail) => navigator.geolocation.getCurrentPosition(
        p => ok([p.coords.latitude, p.coords.longitude]), e => fail(new Error(e.message))));
      if (location.hostname === 'one.localhost') window.earlyPosition = window.locate();
    </script></head><body></body>`);
  });
  let context;
  t.after(async () => {
    await context?.close();
    server.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = host => 'http://' + host + '.localhost:' + server.address().port;
  const launch = (install = false) => chromium.launchPersistentContext(dir, {
    channel: 'chromium', headless: !install, geolocation: { latitude: 12, longitude: 34 },
    // Repeating --load-extension reinstalls the extension and loses its registered scripts.
    ignoreDefaultArgs: ['--disable-extensions'],
    args: restart ? [] : ['--disable-extensions-except=' + extension, '--load-extension=' + extension],
  });
  context = await launch(restart);
  if (restart) await installOnce(context);
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const settings = await context.newPage();
  await settings.goto(new URL('/options.html', worker.url()).href);
  const call = (action, config) => settings.evaluate(async message => {
    const response = await chrome.runtime.sendMessage(message);
    if (response.error) throw new Error(response.error);
    return response.value;
  }, { action, config });
  const config = await call('load');
  assert.equal(config.defaultId, 'real');
  config.profiles.push(
    { kind: 'fixed', name: 'Berlin', id: 'a', latitude: 1, longitude: 2,
      timeZone: 'Europe/Berlin', locale: 'de-DE', languages: ['de-DE', 'de'], paranoid: true },
    { kind: 'fixed', name: 'Tokyo', id: 'b', latitude: 3, longitude: 4,
      timeZone: 'Asia/Tokyo', locale: 'ja-JP', languages: ['ja-JP'] },
  );
  for (const [key, profileId] of [['one.localhost', 'a'], ['*.one.localhost', 'b'], ['noise.localhost', 'medium']]) {
    config.rules[key] = { enabled: true, profileId };
    config.lists.except[key] = { enabled: true };
  }
  const saved = await call('save', config);
  const excessive = structuredClone(saved);
  const limit = await worker.evaluate(() => chrome.declarativeNetRequest.MAX_NUMBER_OF_REGEX_RULES);
  assert.ok(limit > 0);
  for (let i = 0; i <= limit; i++) {
    excessive.rules['limit' + i + '.test'] = { profileId: 'a', enabled: true };
    excessive.lists.except['limit' + i + '.test'] = { enabled: true };
  }
  await assert.rejects(call('save', excessive), /regex|rules.*limit|exceed/i);
  assert.deepEqual(await call('load'), saved);
  await assert.rejects(call('save', config), /changed elsewhere/);
  const invalid = structuredClone(saved);
  invalid.profiles.at(-1).latitude = 91;
  await assert.rejects(call('save', invalid), /Latitude/);
  assert.deepEqual(await call('load'), saved);
  const rename = structuredClone(saved);
  rename.profiles.at(-1).name = 'Renamed';
  await worker.evaluate(() => {
    const set = chrome.storage.local.set;
    chrome.storage.local.set = data => {
      chrome.storage.local.set = set;
      if (data.config) return Promise.reject(new Error('Simulated storage failure'));
      return set(data);
    };
  });
  await assert.rejects(call('save', rename), /Simulated storage failure/);
  assert.deepEqual(await call('load'), saved);
  const berlin = ['de-DE', 'Europe/Berlin', -60, 'de-DE, de', 'Europe/Berlin', 'Europe/Berlin', 'UTC'];
  const tokyo = ['ja-JP', 'Asia/Tokyo', -540, 'ja-JP', 'Asia/Tokyo', 'Asia/Tokyo', 'UTC'];
  for (let cold = 0; cold <= (restart ? 20 : 0); cold++) {
    if (cold) {
      await context.close();
      context = await launch();
    }
    const page = cold ? context.pages()[0] : await context.newPage();
    page.on('pageerror', e => console.error(e.message));
    page.setDefaultTimeout(5000);
    await page.goto(url('one'));
    assert.deepEqual(await page.evaluate(() => window.first), berlin);
    assert.deepEqual(await page.evaluate(() => window.earlyPosition), [1, 2]);
    assert.deepEqual(await page.evaluate(() => window.locate()), [1, 2]);
    assert.equal(await page.evaluate(async () =>
      (await navigator.permissions.query({ name: 'geolocation' })).state), 'prompt');
    assert.equal(await page.evaluate(() => new Promise(ok => {
      const handle = navigator.geolocation.watchPosition(() => ok(false), () => ok(false));
      navigator.geolocation.clearWatch(handle);
      setTimeout(() => ok(true), 100);
    })), true);
    assert.deepEqual(await page.evaluate(() => new Promise(resolve => {
      const id = navigator.geolocation.watchPosition(p => {
        navigator.geolocation.clearWatch(id);
        resolve([p.coords.latitude, p.coords.longitude]);
      });
    })), [1, 2]);
    const peer = await context.newPage();
    await peer.goto(url('two.one'));
    assert.deepEqual(await peer.evaluate(() => window.first), tokyo);
    assert.deepEqual(await peer.evaluate(() => window.locate()), [3, 4]);
    await peer.goto(url('www.one'));
    assert.deepEqual(await peer.evaluate(() => window.first), berlin);
    assert.deepEqual(await peer.evaluate(() => window.locate()), [1, 2]);
    if (cold) {
      t.diagnostic('Cold start ' + cold + '/20 passed for both profiles');
      continue;
    }
    for (const host of ['one', 'two.one']) {
      await page.evaluate(src => new Promise(ok => {
        const node = document.createElement('iframe');
        node.onload = () => ok();
        node.src = src;
        document.body.append(node);
      }), url(host));
      assert.deepEqual(await page.frames().at(-1).evaluate(() => window.first), host === 'one' ? berlin : tokyo);
    }
    const [blank, workerMatches] = await page.evaluate(async () => {
      const frame = document.createElement('iframe');
      document.body.append(frame);
      const zone = frame.contentWindow.Intl.DateTimeFormat().resolvedOptions().timeZone;
      const worker = new Worker(URL.createObjectURL(new Blob(['postMessage(Intl.DateTimeFormat().resolvedOptions().timeZone)'])));
      const workerZone = await new Promise(ok => { worker.onmessage = e => ok(e.data); });
      worker.terminate();
      return [zone, workerZone === zone];
    });
    assert.equal(blank, 'Europe/Berlin');
    assert.equal(workerMatches, true);
    await context.grantPermissions(['geolocation']);
    await peer.goto(url('noise'));
    const points = await peer.evaluate(() => Promise.all([window.locate(), window.locate()]));
    assert.deepEqual(points[0], points[1]);
    assert.notDeepEqual(points[0], [12, 34]);
    await call('resetCache');
    assert.notDeepEqual(await peer.evaluate(() => window.locate()), points[0]);
    const bypass = await call('save', { ...saved, lists: { only: {}, except: { 'one.localhost': { enabled: true, native: true } } } });
    await page.reload();
    assert.deepEqual(await page.evaluate(() => window.locate()), [12, 34]);
    assert.notEqual(await page.evaluate(() => window.first[3]), berlin[3]);
    await peer.goto(url('www.one'));
    assert.deepEqual(await peer.evaluate(() => window.locate()), [12, 34]);
    assert.notEqual(await peer.evaluate(() => window.first[3]), berlin[3]);
    const included = await call('save', { ...bypass, mode: 'only', lists: {
      only: { 'one.localhost': true }, except: bypass.lists.except,
    } });
    await peer.reload();
    assert.deepEqual(await peer.evaluate(() => window.first), berlin);
    assert.deepEqual(await peer.evaluate(() => window.locate()), [1, 2]);
    await peer.goto(url('two.one'));
    assert.deepEqual(await peer.evaluate(() => window.locate()), [12, 34]);
    const explicit = await call('save', { ...included, rules: {
      ...included.rules, 'www.one.localhost': { enabled: true, profileId: 'b' },
    } });
    await peer.goto(url('www.one'));
    assert.deepEqual(await peer.evaluate(() => window.first), tokyo);
    assert.deepEqual(await peer.evaluate(() => window.locate()), [3, 4]);
    await call('save', { ...saved, revision: explicit.revision });
  }
});
