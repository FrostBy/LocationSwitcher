import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';

const simulated = { latitude: 12, longitude: 34, accuracy: 7 };
const fixed = { latitude: 1, longitude: 2 };

function locate(page, watch, options) {
  return page.evaluate(({ watch, options }) => new Promise(resolve => {
    let handle;
    function done(value) {
      if (watch) navigator.geolocation.clearWatch(handle);
      resolve(value);
    }
    const success = p => done({
      positionMethod: typeof p.toJSON,
      coordinateMethod: typeof p.coords.toJSON,
      coords: p.coords.toJSON?.(),
      position: p.toJSON?.(),
      json: JSON.parse(JSON.stringify(p)),
    });
    const error = e => done({ error: e.code });
    if (watch) handle = navigator.geolocation.watchPosition(success, error, options);
    else navigator.geolocation.getCurrentPosition(success, error, options);
  }), { watch, options });
}

test('geolocation options and serialization match Chromium without exposing protected values', { timeout: 45000 }, async t => {
  const server = createServer((_, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(`<!doctype html><script>
      window.methods = ['getCurrentPosition', 'watchPosition', 'clearWatch']
        .map(name => Function.prototype.toString.call(Geolocation.prototype[name]));
    </script>`);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const url = host => 'http://' + host + '.localhost:' + server.address().port;
  const options = { timeout: Infinity, maximumAge: Infinity, enableHighAccuracy: true };
  const launch = args => chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true, geolocation: simulated, permissions: ['geolocation'], args,
  });
  const control = await launch([]);
  const native = control.pages()[0];
  const baselines = [];
  let nativeMethods;
  try {
    await native.goto(url('real'));
    nativeMethods = await native.evaluate(() => window.methods);
    for (const watch of [false, true]) {
      const sample = await locate(native, watch, options);
      assert.equal(sample.error, undefined);
      assert.equal(sample.json.coords.latitude, simulated.latitude);
      baselines.push(sample);
    }
  } finally {
    await control.close();
  }
  const extension = resolve('.output/chrome-mv3');
  const context = await launch(['--disable-extensions-except=' + extension, '--load-extension=' + extension]);
  t.after(() => context.close());
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const settings = context.pages()[0];
  await settings.goto(new URL('/options.html', worker.url()).href);
  await settings.evaluate(async point => {
    const { value: config } = await chrome.runtime.sendMessage({ action: 'load' });
    config.profiles.push({ ...point, id: 'point', kind: 'fixed', name: 'Point' });
    config.profiles.find(p => p.kind === 'real').timeZone = 'Asia/Tokyo';
    config.rules = {
      'fixed.localhost': { enabled: true, profileId: 'point' },
      'bypass.localhost': { enabled: true, profileId: 'point' },
      'noise.localhost': { enabled: true, profileId: 'low' },
    };
    config.lists.except = {
      'bypass.localhost': { enabled: true, native: true },
      'fixed.localhost': { enabled: true },
      'noise.localhost': { enabled: true },
    };
    const result = await chrome.runtime.sendMessage({ action: 'save', config });
    if (result.error) throw Error(result.error);
  }, fixed);

  const page = await context.newPage();
  for (const host of ['real', 'bypass', 'fixed', 'noise']) {
    await page.goto(url(host));
    const methods = await page.evaluate(() => window.methods);
    if (host === 'real' || host === 'bypass') assert.deepEqual(methods, nativeMethods, host);
    else assert.notDeepEqual(methods, nativeMethods, host);
    if (host === 'real') assert.equal(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone), 'Asia/Tokyo');
    for (const watch of [false, true]) {
      const baseline = baselines[Number(watch)];
      const sample = await locate(page, watch, options);
      assert.equal(sample.error, undefined, host);
      assert.equal(sample.positionMethod, baseline.positionMethod);
      assert.equal(sample.coordinateMethod, baseline.coordinateMethod);
      if (baseline.position) assert.deepEqual(sample.position, sample.json);
      if (baseline.coords) assert.deepEqual(sample.coords, sample.json.coords);
      const { coords, timestamp } = sample.json;
      assert.ok(timestamp > 0);
      if (host === 'real' || host === 'bypass') {
        assert.deepEqual(coords, baseline.json.coords);
      } else {
        const { latitude, longitude, accuracy, ...metadata } = coords;
        assert.deepEqual(metadata, { altitude: null, altitudeAccuracy: null, heading: null, speed: null });
        assert.notEqual(accuracy, simulated.accuracy);
        if (host === 'fixed') assert.deepEqual({ latitude, longitude }, fixed);
        else assert.notDeepEqual([latitude, longitude], [simulated.latitude, simulated.longitude]);
      }
    }
  }
  await page.goto(url('fixed'));
  const child = page.waitForEvent('framenavigated', frame => frame.url().startsWith(url('bypass')));
  await page.evaluate(src => {
    const frame = document.createElement('iframe');
    frame.src = src;
    document.body.append(frame);
  }, url('bypass'));
  const bypass = await child;
  await bypass.waitForLoadState();
  assert.deepEqual(await bypass.evaluate(() => window.methods), nativeMethods);
  const sent = await page.evaluate(() => {
    const calls = [];
    window.addEventListener('location-switcher:query', e => {
      const { cancel, options } = JSON.parse(e.detail);
      if (!cancel) calls.push(options);
    });
    for (const o of [{}, { timeout: 0, maximumAge: 0 }, { timeout: Infinity, maximumAge: Infinity },
      { timeout: -Infinity, maximumAge: NaN }, { timeout: 2.5, maximumAge: 3.5 }]) {
      navigator.geolocation.getCurrentPosition(() => {}, null, o);
      navigator.geolocation.clearWatch(navigator.geolocation.watchPosition(() => {}, null, o));
    }
    return calls;
  });
  assert.deepEqual(sent, [{}, { timeout: 0, maximumAge: 0 }, { timeout: 0xffffffff, maximumAge: 0xffffffff },
    { timeout: 0, maximumAge: 0 }, { timeout: 2, maximumAge: 4 }].flatMap(o => Array(2).fill({ enableHighAccuracy: false, ...o })));

  await context.grantPermissions([], { origin: url('noise') });
  await page.goto(url('noise'));
  for (const watch of [false, true]) assert.deepEqual(await locate(page, watch, options), { error: 1 });

  await context.grantPermissions(['geolocation'], { origin: url('noise') });
  await page.goto(url('noise'));
  await page.evaluate(() => {
    window.updates = [];
    window.handle = navigator.geolocation.watchPosition(
      p => window.updates.push(p.coords.latitude),
      e => window.updates.push('error ' + e.code));
  });
  await page.waitForFunction(() => window.updates.length > 0);
  assert.equal(await page.evaluate(() => typeof window.updates[0]), 'number');
  assert.notEqual(await page.evaluate(() => window.updates[0]), simulated.latitude);
  await settings.evaluate(() => chrome.storage.local.remove('config'));
  await context.setGeolocation({ ...simulated, latitude: 56 });
  await page.waitForFunction(() => window.updates.length > 1);
  const updates = await page.evaluate(() => {
    navigator.geolocation.clearWatch(window.handle);
    return window.updates.slice(1);
  });
  assert.ok(updates.length > 0 && updates.every(value => value === 'error 2'), JSON.stringify(updates));
});
