import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';

test('bundled settings and popup share an interface language independent of site profiles', { timeout: 30000 }, async t => {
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
  const preference = settings.locator('.language select');
  const waitForPreference = value => settings.waitForFunction(
    next => document.querySelector('.language select')?.value === next, value);
  const auto = await settings.evaluate(() => chrome.i18n.getUILanguage().split(/[-_]/)[0].toLowerCase() === 'ru' ? 'ru' : 'en');
  const heading = lang => settings.getByRole('heading', { name: lang === 'ru' ? 'Профили' : 'Profiles', exact: true });
  await heading(auto).waitFor();
  assert.equal(await preference.inputValue(), 'auto');
  const saved = await settings.evaluate(async () => {
    const { value: config } = await chrome.runtime.sendMessage({ action: 'load' });
    config.profiles.push({
      kind: 'fixed', id: 'custom', name: 'Test Точка', latitude: 1, longitude: 2,
      languages: ['de-DE'], locale: 'de-DE', address: 'Example Road 42',
    });
    config.rules['demo.test'] = { profileId: 'custom', enabled: true };
    config.lists.except['demo.test'] = { enabled: true };
    const response = await chrome.runtime.sendMessage({ action: 'save', config });
    if (response.error) throw new Error(response.error);
    return response.value;
  });
  await preference.selectOption('en');
  await waitForPreference('en');
  assert.equal(await settings.getByLabel('Default profile').locator('optgroup[label="My profiles"] option').innerText(), 'Test Точка');
  await settings.getByRole('button', { name: 'Edit Test Точка' }).click();
  await settings.getByLabel('Profile name').fill('Draft');
  await preference.selectOption('ru');
  assert.equal(await settings.getByLabel('Название профиля').inputValue(), 'Draft');
  await settings.reload();
  await waitForPreference('ru');
  await heading('ru').waitFor();
  await settings.getByRole('button', { name: 'Изменить Реальное местоположение' }).waitFor();
  await settings.getByText('Example Road 42').waitFor();
  const site = await context.newPage();
  await site.route('https://demo.test/**', route => route.fulfill({ contentType: 'text/html', body: '<p>Test</p>' }));
  await site.goto('https://demo.test/');
  const popup = await context.newPage();
  await site.bringToFront();
  await popup.goto(new URL('/popup.html', worker.url()).href);
  await popup.getByRole('combobox', { name: 'Профиль для этого сайта' }).waitFor();
  assert.equal(await popup.locator('option:checked').textContent(), 'Test Точка');
  await preference.selectOption('en');
  await heading('en').waitFor();
  await popup.getByRole('combobox', { name: 'Profile for this host' }).waitFor();
  assert.equal(await popup.locator('option:checked').textContent(), 'Test Точка');
  await preference.selectOption('auto');
  await waitForPreference('auto');
  await heading(auto).waitFor();
  assert.deepEqual(await settings.evaluate(async () => (await chrome.storage.local.get('config')).config), saved);

  await preference.selectOption('en');
  await waitForPreference('en');
  assert.equal(await popup.locator('optgroup[label="My profiles"] option').innerText(), 'Test Точка');
  await settings.getByRole('button', { name: 'Sites', exact: true }).click();
  await settings.getByRole('button', { name: 'Add site', exact: true }).click();
  const action = settings.getByLabel('Assign profile');
  assert.equal(await action.locator('optgroup[label="My profiles"] option').innerText(), 'Test Точка');
  await settings.getByLabel('Site keys').fill('www.demo.test');
  await action.selectOption('high');
  await settings.getByRole('button', { name: 'Add', exact: true }).click();
  await settings.getByRole('dialog').waitFor({ state: 'hidden' });
  await settings.getByLabel('Search stored keys').fill('https://www.demo.test/');
  await settings.locator('.lookup strong').filter({ hasText: 'High' }).waitFor();
  const row = settings.getByLabel('Profile for www.demo.test');
  assert.equal(await row.locator('optgroup[label="My profiles"] option').innerText(), 'Test Точка');
  await settings.getByRole('button', { name: 'Profiles', exact: true }).click();

  // Inject only the session event. Both views read status through the production worker.
  await settings.evaluate(async () => {
    const { config } = await chrome.storage.local.get('config');
    config.profiles.find(p => p.id === 'custom').name = 'High';
    const result = await chrome.runtime.sendMessage({ action: 'save', config });
    if (result.error) throw new Error(result.error);
  });
  const report = issue => settings.evaluate(proxyError => proxyError
    ? chrome.storage.session.set({ proxyError }) : chrome.storage.session.remove('proxyError'), issue);
  async function checkStatus(text) {
    for (const view of [settings, popup]) {
      const status = view.getByRole('status');
      if (text) await status.filter({ hasText: text }).waitFor();
      else await status.waitFor({ state: 'hidden' });
    }
  }
  await preference.selectOption('ru');
  await waitForPreference('ru');
  await report({ profileId: 'custom', reason: 'auth' });
  await checkStatus('High - повторно введите данные для входа на прокси.');
  await settings.getByLabel('Профиль по умолчанию').selectOption('medium');
  await settings.waitForFunction(async () => (await chrome.storage.local.get('config')).config.defaultId === 'medium');
  await checkStatus('High - повторно введите данные для входа на прокси.');
  await preference.selectOption('en');
  await checkStatus('High - re-enter proxy credentials.');
  await report({ profileId: 'high', reason: 'connection' });
  await checkStatus('High - proxy connection failed.');
  await preference.selectOption('ru');
  await checkStatus('Высокий - не удалось подключиться к прокси.');
  await report({ reason: 'control' });
  await checkStatus('Расширение потеряло управление прокси.');
  await report(null);
  await checkStatus(null);

  await settings.evaluate(() => chrome.storage.local.remove('config'));
  const reset = settings.getByRole('button', { name: 'Сбросить настройки' });
  await reset.waitFor();
  await popup.getByRole('button', { name: 'Открыть настройки для восстановления' }).waitFor();
  assert.equal(await popup.getByRole('combobox').count(), 0);
  settings.once('dialog', dialog => dialog.dismiss());
  await reset.click();
  assert.equal(await settings.evaluate(async () => (await chrome.storage.local.get('config')).config), undefined);
  settings.once('dialog', dialog => dialog.accept());
  await reset.click();
  await popup.getByRole('combobox', { name: 'Профиль для этого сайта' }).waitFor();
  assert.equal(await settings.getByLabel('Профиль по умолчанию').inputValue(), 'real');
});
