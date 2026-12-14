import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { accuracyRadius } from '../src/noise.ts';

test('approximate profile previews are local drafts with explicit one-shot location', { timeout: 30000 }, async t => {
  const extension = resolve('.output/chrome-mv3');
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true, locale: 'en-US',
    args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension,
      '--enable-unsafe-swiftshader', '--lang=en-US'],
  });
  t.after(() => context.close());
  context.setDefaultTimeout(5000);
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const page = await context.newPage();
  const requests = [];
  await page.route(/^https?:/, route => {
    requests.push(route.request().url());
    return route.fulfill({ json: {
      version: 8, sources: {},
      layers: [{ id: 'base', type: 'background', paint: { 'background-color': '#f5f4ed' } }],
    } });
  });
  await page.goto(new URL('/options.html', worker.url()).href);
  const button = name => page.getByRole('button', { name, exact: true });
  const config = () => page.evaluate(async () => (await chrome.storage.local.get('config')).config);
  const cache = () => page.evaluate(async () =>
    (await chrome.storage.session.getKeys()).filter(key => key.startsWith('noise:')));
  const radius = page.getByLabel('Radius (m)', { exact: true });
  await page.evaluate(async () => {
    window.readings = 0;
    Object.defineProperty(navigator, 'geolocation', { value: {
      getCurrentPosition(success, failure) {
        window.readings++;
        if (window.readings === 1) failure({ code: 1 });
        else success({ coords: { latitude: 34.654321, longitude: 12.987654 } });
      },
    } });
    await chrome.storage.local.set({ uiLanguage: 'en' });
  });
  await button('Edit Real').waitFor();
  await page.evaluate(async () => {
    const { config } = await chrome.storage.local.get('config');
    config.profiles.push({ id: 'fixture', kind: 'fixed', name: 'Fixture', latitude: 0, longitude: 0 });
    config.rules['fixture.test'] = { profileId: 'fixture', enabled: true };
    const result = await chrome.runtime.sendMessage({ action: 'save', config });
    if (result.error) throw new Error(result.error);
  });
  await button('Edit Fixture').waitFor();
  assert.equal(await button('Privacy levels').count(), 0);
  for (const name of ['Edit Real', 'Edit Fixture', 'New profile']) {
    await button(name).click();
    assert.equal(await radius.count(), 0);
    await button('Cancel').click();
  }
  for (const [name, meters] of [['Medium', '500'], ['High', '2000']]) {
    await button('Edit ' + name).click();
    assert.equal(await radius.inputValue(), meters);
    await button('Cancel').click();
  }
  const before = await config();
  await page.evaluate(() => chrome.storage.session.set({ 'noise:low:test': {}, 'noise:medium:test': {}, 'noise:high:test': {} }));
  await button('Edit Low').click();
  assert.equal(await radius.inputValue(), '200');
  assert.equal(requests.length, 0);
  await button('Show preview').click();
  const marker = page.locator('.maplibregl-marker');
  await marker.waitFor();
  await radius.fill('350');
  await page.getByLabel('Cache (minutes)').fill('0');
  const measurements = await page.locator('.level-legend strong').allTextContents();
  assert.deepEqual(measurements, ['350 m', (accuracyRadius(350) / 1000).toFixed(3) + ' km']);
  await page.locator('canvas').click({ position: { x: 100, y: 120 } });
  assert.equal(await page.evaluate(() => window.readings), 0);
  await button('My location').click();
  await page.getByRole('alert').filter({ hasText: 'Location unavailable' }).waitFor();
  await button('My location').click();
  await page.getByText('Showing your location in this preview only.').waitFor();
  assert.equal(await page.evaluate(() => window.readings), 2);
  await marker.scrollIntoViewIfNeeded();
  const pin = await marker.boundingBox();
  await page.mouse.move(pin.x + 12, pin.y + 12);
  await page.mouse.down();
  await page.mouse.move(pin.x + 80, pin.y + 50, { steps: 8 });
  await page.mouse.up();
  await page.getByText('Showing your location in this preview only.').waitFor({ state: 'detached' });
  assert.deepEqual(await config(), before);
  assert.equal((await cache()).length, 3);
  await button('My location').click();
  await page.getByText('Showing your location in this preview only.').waitFor();
  assert.equal(await page.evaluate(() => window.readings), 3);
  await button('Save profile').click();
  await button('Edit Low').waitFor();
  const saved = await config();
  const low = saved.profiles.find(p => p.id === 'low');
  assert.equal(low.radius, 350);
  assert.equal(low.minutes, 0);
  assert.equal(low.latitude, undefined);
  assert.equal(low.longitude, undefined);
  const stored = await page.evaluate(async () =>
    JSON.stringify(await Promise.all([chrome.storage.local.get(), chrome.storage.session.get()])));
  assert.doesNotMatch(stored, /34\.654321|12\.987654/);
  await page.evaluate(() => chrome.storage.session.set({ 'noise:low:test': {}, 'noise:medium:test': {}, 'noise:high:test': {} }));
  assert.equal(await button('Reset cache').count(), 1);
  await button('Reset cache').click();
  await page.getByText('Cached positions cleared for all three levels.').waitFor();
  assert.deepEqual(await cache(), []);
  assert.deepEqual(await config(), saved);
  assert.deepEqual(requests, ['https://tiles.openfreemap.org/styles/liberty']);
});

test('Real previews one synthetic device position without storing it', async t => {
  const extension = resolve('.output/chrome-mv3');
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true,
    geolocation: { latitude: 11.123456, longitude: 22.654321, accuracy: 42 },
    args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension,
      '--enable-unsafe-swiftshader'],
  });
  t.after(() => context.close());
  context.setDefaultTimeout(6000);
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  await worker.evaluate(() => chrome.storage.local.set({ uiLanguage: 'en' }));
  const page = await context.newPage();
  const requests = [];
  await page.route(/^https?:/, route => {
    requests.push(route.request().url());
    return route.fulfill({ json: {
      version: 8, sources: {}, layers: [{ id: 'bg', type: 'background' }],
    } });
  });
  await page.goto(new URL('/options.html', worker.url()).href);
  const button = name => page.getByRole('button', { name, exact: true });
  await button('Edit Real').click();
  assert.deepEqual(requests, []);
  await button('Show my location').click();
  await page.getByText('Reported accuracy 42 m').waitFor();
  const marker = page.locator('.maplibregl-marker');
  await marker.waitFor();
  assert.deepEqual(requests, ['https://tiles.openfreemap.org/styles/liberty']);
  await button('Hide preview').click();
  await marker.waitFor({ state: 'detached' });
  await button('Show my location').click();
  await marker.waitFor();
  await button('Save profile').click();
  await button('Edit Real').click();
  assert.equal(await marker.count(), 0);
  const stored = await page.evaluate(async () =>
    JSON.stringify(await Promise.all([chrome.storage.local.get(), chrome.storage.session.get()])));
  assert.doesNotMatch(stored, /11\.123456|22\.654321/);
});
