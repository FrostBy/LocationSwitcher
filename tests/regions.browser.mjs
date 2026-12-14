import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';

async function openSettings(t) {
  const path = resolve('.output/chrome-mv3');
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true,
    args: ['--disable-extensions-except=' + path, '--load-extension=' + path],
  });
  t.after(() => context.close());
  context.setDefaultTimeout(5000);
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const page = await context.newPage();
  await page.goto(new URL('/options.html', worker.url()).href);
  await page.evaluate(() => chrome.storage.local.set({ uiLanguage: 'en' }));
  await page.getByRole('button', { name: 'Edit Low' }).waitFor();
  return page;
}

test('search by name and code, retain order and clear regional preferences', async t => {
  const page = await openSettings(t);
  const edit = page.getByRole('button', { name: 'Edit Low' });
  await edit.click();
  async function pick(name, query, value) {
    const field = page.getByRole('combobox', { name, exact: true });
    await field.fill(query);
    const option = page.getByRole('option').filter({ hasText: value }).first();
    await option.click();
  }
  await pick('Languages', 'Polish', 'pl-PL');
  await pick('Languages', 'en-US', 'en-US');
  await pick('Regional format', 'de-DE', 'de-DE');
  const zone = page.getByRole('combobox', { name: 'Time zone', exact: true });
  await zone.fill('warsaw');
  await page.getByRole('option', { name: /Warsaw.*Europe\/Warsaw/ }).waitFor();
  await zone.press('Enter');
  const save = page.getByRole('button', { name: 'Save profile' });
  await save.click();
  await edit.waitFor();
  const low = () => page.evaluate(async () =>
    (await chrome.storage.local.get('config')).config.profiles.find(p => p.id === 'low'));
  const p = await low();
  assert.deepEqual(p.languages, ['pl-PL', 'en-US']);
  assert.equal(p.locale, 'de-DE');
  assert.equal(p.timeZone, 'Europe/Warsaw');
  await page.reload();
  await edit.click();
  await page.evaluate(() => chrome.storage.local.set({ uiLanguage: 'ru' }));
  const removeZone = page.getByRole('button', { name: 'Убрать Europe/Warsaw' });
  assert.match(await removeZone.innerText(), /Варшава/);
  await removeZone.click();
  await pick('Часовой пояс', 'Варшава', 'Europe/Warsaw');
  await removeZone.click();
  await pick('Часовой пояс', 'Europe/Warsaw', 'Варшава');
  await page.evaluate(() => chrome.storage.local.set({ uiLanguage: 'en' }));
  assert.match(await page.getByRole('button', { name: 'Remove Europe/Warsaw' }).innerText(), /Warsaw/);
  await save.click();
  await edit.waitFor();
  assert.equal((await low()).timeZone, 'Europe/Warsaw');
  await edit.click();
  for (const id of ['pl-PL', 'en-US', 'de-DE', 'Europe/Warsaw']) {
    await page.getByRole('button', { name: 'Remove ' + id, exact: true }).click();
  }
  await save.click();
  await edit.waitFor();
  const cleared = await low();
  assert.equal(cleared.languages, undefined);
  assert.equal(cleared.locale, undefined);
  assert.equal(cleared.timeZone, undefined);
});

test('validate inactive presets, preserve drafts and repair oversized legacy settings', async t => {
  const page = await openSettings(t);
  const languages = 'en fr de it pl ru pt sv cs sk da fi no tr ja ko zh es'.split(' ');
  const boundary = languages.slice(0, -1);
  const setLanguages = list => page.evaluate(async list => {
    const { config } = await chrome.storage.local.get('config');
    config.profiles.find(p => p.id === 'low').languages = list;
    return chrome.runtime.sendMessage({ action: 'save', config });
  }, list);
  assert.match((await setLanguages(languages)).error, /at most 16 times/);
  assert.equal((await setLanguages(boundary)).error, undefined);
  await page.reload();
  const edit = page.getByRole('button', { name: 'Edit Low' });
  await edit.click();
  const field = page.getByRole('combobox', { name: 'Languages' });
  await field.fill('es');
  await field.press('Enter');
  const save = page.getByRole('button', { name: 'Save profile' });
  await save.click();
  await page.getByRole('alert').filter({ hasText: 'at most 16 times' }).waitFor();
  assert.equal(await page.locator('input[name=languages]').inputValue(), languages.join(', '));
  const saved = () => page.evaluate(async () =>
    (await chrome.storage.local.get('config')).config.profiles.find(p => p.id === 'low').languages);
  assert.deepEqual(await saved(), boundary);
  await page.evaluate(() => chrome.storage.local.set({ uiLanguage: 'ru' }));
  await page.getByRole('alert').filter({ hasText: 'не более 16 раз' }).waitFor();
  await page.evaluate(async languages => {
    const { config } = await chrome.storage.local.get('config');
    config.profiles.find(p => p.id === 'low').languages = languages;
    await chrome.storage.local.set({ config, uiLanguage: 'en' });
  }, languages);
  await page.reload();
  await edit.click();
  await page.getByRole('button', { name: 'Remove es', exact: true }).click();
  await save.click();
  await edit.waitFor();
  assert.deepEqual(await saved(), boundary);
  const result = await page.evaluate(async () => {
    const { config } = await chrome.storage.local.get('config');
    config.defaultId = 'low';
    return chrome.runtime.sendMessage({ action: 'save', config });
  });
  assert.equal(result.error, undefined);
  const site = await page.context().newPage();
  await site.route('https://preset.test/', route => route.fulfill({
    contentType: 'text/html', body: '<script>window.first = [...navigator.languages]</script>',
  }));
  await site.goto('https://preset.test/');
  assert.deepEqual(await site.evaluate(() => window.first), boundary);
});
