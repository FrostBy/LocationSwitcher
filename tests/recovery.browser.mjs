import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { chromium } from 'playwright';

test('configuration loss blocks permitted sites until explicit recovery', { timeout: 45000 }, async t => {
  const path = resolve('.output/chrome-mv3');
  const dir = await mkdtemp(join(tmpdir(), 'location-update-'));
  const launch = () => chromium.launchPersistentContext(dir, {
    channel: 'chromium', headless: true, geolocation: { latitude: 12, longitude: 34 },
    args: ['--disable-extensions-except=' + path, '--load-extension=' + path],
  });
  let context, settings, site;
  t.after(async () => {
    await context?.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  // Loading the same build again simulates the update path, unlike the cold-start test.
  const reloadExtension = async () => {
    await context?.close();
    context = await launch();
    context.setDefaultTimeout(6000);
    await context.grantPermissions(['geolocation']);
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    settings = await context.newPage();
    await settings.goto(new URL('/options.html', worker.url()).href);
    site = await context.newPage();
    await site.route('https://recovery.test/**', route => route.fulfill({ contentType: 'text/html', body: 'Test' }));
    await site.goto('https://recovery.test/');
  };
  await reloadExtension();
  await settings.evaluate(() => chrome.storage.local.set({ uiLanguage: 'en' }));
  const real = () => settings.getByRole('button', { name: 'Edit Real', exact: true }).waitFor();
  await real();
  const first = await settings.evaluate(async () => (await chrome.storage.local.get('config')).config);
  assert.equal(first.defaultId, 'real');
  first.profiles.push({ kind: 'fixed', id: 'target', name: 'Test', latitude: 1, longitude: 2 });
  first.defaultId = 'target';
  const save = await settings.evaluate(config => chrome.runtime.sendMessage({ action: 'save', config }), first);
  assert.equal(save.value.defaultId, 'target');
  await reloadExtension();
  await real();
  assert.equal(await settings.evaluate(async () => (await chrome.storage.local.get('config')).config.defaultId), 'target');
  const locate = () => site.evaluate(() => new Promise(ok => navigator.geolocation.getCurrentPosition(
    p => ok(p.coords.latitude), e => ok('error ' + e.code))));
  assert.equal(await locate(), 1);
  // A stale confirmation must never overwrite a recovered configuration.
  const refused = await settings.evaluate(() => chrome.runtime.sendMessage({ action: 'resetConfig' }));
  assert.match(refused.error, /changed elsewhere/);
  const reset = () => settings.getByRole('button', { name: 'Reset settings' });
  await settings.evaluate(() => chrome.storage.local.remove('config'));
  await reset().waitFor();
  assert.equal(await locate(), 'error 2');
  await reloadExtension();
  await reset().waitFor();
  assert.equal(await locate(), 'error 2');
  settings.once('dialog', dialog => dialog.dismiss());
  await reset().click();
  assert.equal(await locate(), 'error 2');
  await settings.evaluate(() => chrome.storage.local.set({ config: { invalid: true } }));
  assert.equal(await locate(), 'error 2');
  assert.deepEqual(await settings.evaluate(() => chrome.storage.local.get('config')), { config: { invalid: true } });
  settings.once('dialog', dialog => dialog.accept());
  await reset().click();
  await real();
  assert.equal(await locate(), 12);
  const state = await settings.evaluate(() => chrome.storage.local.get(['config', 'proxyVault', 'uiLanguage']));
  assert.deepEqual(state.proxyVault, {});
  assert.equal(state.config.defaultId, 'real');
  assert.equal(state.uiLanguage, 'en');
});
