import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';

test('one Sites tree keeps independent lists, shared profiles and exact exceptions', { timeout: 30000 }, async t => {
  const extension = resolve('.output/chrome-mv3');
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true,
    args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension],
  });
  t.after(() => context.close());
  context.setDefaultTimeout(5000);
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  await worker.evaluate(() => chrome.storage.local.set({ uiLanguage: 'en' }));
  const page = await context.newPage();
  await page.goto(new URL('/options.html', worker.url()).href);
  const button = name => page.getByRole('button', { name, exact: true });
  const field = name => page.getByLabel(name, { exact: true });
  const state = () => page.evaluate(async () => (await chrome.runtime.sendMessage({ action: 'load' })).value);
  async function save(action) {
    await page.evaluate(() => {
      window.nextSave = new Promise((resolve, reject) => {
        function changed({ config }) {
          if (!config) return;
          clearTimeout(timeout);
          chrome.storage.local.onChanged.removeListener(changed);
          resolve(config.newValue);
        }
        const timeout = setTimeout(() => reject(Error('No settings write')), 5000);
        chrome.storage.local.onChanged.addListener(changed);
      });
    });
    await action();
    const written = await page.evaluate(() => window.nextSave);
    assert.deepEqual(await state(), written);
    return written;
  }
  const search = field('Search stored keys');
  const mode = field('Site mode');
  async function add(keys, { both = false, profile, parent } = {}) {
    await button(parent ? 'Add subdomain' : 'Add site').click();
    const modal = page.locator('dialog.site-dialog');
    await modal.waitFor();
    assert.equal(await field('Site keys').evaluate(el => el === document.activeElement), true);
    if (parent) await modal.getByText('.' + parent, { exact: true }).waitFor();
    if (both) await field('Add both host and subdomains').check();
    if (profile) await field('Assign profile').selectOption(profile);
    await field('Site keys').fill(keys);
    const result = await save(() => button('Add').click());
    await modal.waitFor({ state: 'detached' });
    return result;
  }
  async function remove(key) {
    await button('Actions for ' + key).click();
    return save(() => button('Remove from list ' + key).click());
  }
  await button('Sites').click();
  assert.equal(await button('Coverage').count(), 0);
  assert.match(await page.locator('.mode strong').innerText(), /Real/);
  assert.equal(await field('Site keys').count(), 0);
  await button('Add site').click();
  assert.equal(await field('Assign profile').locator('optgroup').count(), 1);
  await button('Cancel').click();
  const pasted = await add('https://www.anthropic.com/');
  assert.deepEqual(pasted.lists.except, { 'anthropic.com': { enabled: true, native: true } });
  await search.fill('https://WWW.anthropic.com:8443/path?q=one,two#fragment');
  await field('Enable exception anthropic.com').waitFor();
  await page.locator('.lookup').getByText('Bypassed').waitFor();
  await remove('anthropic.com');
  await search.clear();
  const excluded = await add('demo.test', { both: true });
  assert.deepEqual(excluded.lists.except, { 'demo.test': { enabled: true, native: true }, '*.demo.test': { enabled: true, native: true } });
  assert.ok(await field('Enable exception demo.test').isChecked());
  await save(() => field('Enable exception demo.test').uncheck());
  await button('demo.test').click();
  assert.ok(await field('Enable exception *.demo.test').isChecked());
  assert.equal(await field('Enable exception demo.test').isChecked(), false);
  await save(() => field('Profile for demo.test').selectOption('medium'));
  assert.ok(await field('Enable exception demo.test').isChecked());
  await button('Add subdomain').click();
  await field('Site keys').fill('ignored');
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.equal((await state()).lists.except['ignored.demo.test'], undefined);
  await button('Add subdomain').click();
  await field('Site keys').fill('https://outside.test/');
  await button('Add').click();
  await page.getByRole('dialog').getByRole('alert').waitFor();
  await button('Cancel').click();
  const sub = await add('maps https://docs.demo.test:443/page?q=one,two#fragment', { parent: 'demo.test' });
  assert.equal(sub.lists.except['maps.demo.test'].enabled, true);
  assert.equal(sub.lists.except['docs.demo.test'].enabled, true);
  assert.equal(Object.keys(sub.lists.except).length, 4);
  await field('Enable exception maps.demo.test').waitFor();
  await button('Back').click();
  await save(() => mode.selectOption('only'));
  await page.getByText('This list is empty.').waitFor();
  const included = await add('demo.test');
  assert.deepEqual(included.lists.only, { 'demo.test': true });
  assert.equal(included.rules['demo.test'].profileId, 'medium');
  await add('*.demo.test, api.maps.demo.test', { profile: 'medium' });
  assert.equal(await button('demo.test').locator('.badge').count(), 1);
  await button('demo.test').click();
  await button('maps.demo.test').click();
  await button('Actions for api.maps.demo.test').click();
  await button('Pause assignment').waitFor();
  await page.keyboard.press('Escape');
  await button('Pause assignment').waitFor({ state: 'hidden' });
  await button('Actions for api.maps.demo.test').click();
  await save(() => button('Pause assignment').click());
  await button('Actions for api.maps.demo.test').click();
  await save(() => button('Resume assignment').click());
  await save(() => field('Include api.maps.demo.test').uncheck());
  await search.fill('api.maps.demo.test');
  await page.locator('.lookup').getByText('Bypassed').waitFor();
  await page.reload();
  await button('Sites').click();
  assert.equal(await mode.inputValue(), 'only');
  await search.fill('*.demo.test');
  assert.equal(await page.locator('.rule').count(), 2);
  assert.equal(await page.locator('.lookup').count(), 0);
  await search.fill('api.maps.demo.test');
  assert.equal(await field('Include api.maps.demo.test').isChecked(), false);
  assert.equal(await field('Profile for api.maps.demo.test').inputValue(), 'medium');
  const child = await remove('api.maps.demo.test');
  assert.equal(child.lists.only['api.maps.demo.test'], undefined);
  assert.equal(child.rules['api.maps.demo.test'].profileId, 'medium');
  await page.locator('.rule').waitFor({ state: 'detached' });
  await page.locator('.lookup').getByText(/Covered .*\*\.demo\.test/).waitFor();
  await page.locator('.lookup strong').filter({ hasText: 'Medium' }).waitFor();
  await search.fill('demo.test');
  const removed = await remove('demo.test');
  assert.equal(Object.hasOwn(removed.lists.only, 'demo.test'), false);
  assert.equal(removed.lists.except['demo.test'].enabled, true);
  assert.equal(removed.rules['demo.test'].profileId, 'medium');
  await save(() => mode.selectOption('except'));
  await search.fill('demo.test');
  const last = await remove('demo.test');
  assert.equal(last.lists.except['demo.test'], undefined);
  assert.equal(last.rules['demo.test'].profileId, 'medium');
  await page.locator('.rule').waitFor({ state: 'detached' });
  await page.reload();
  await button('Sites').click();
  await search.fill('demo.test');
  await page.locator('.rule').waitFor({ state: 'detached' });
  await page.locator('.lookup strong').filter({ hasText: 'Real' }).waitFor();
  await button('Profiles').click();
  await button('Sites for Medium').click();
  assert.equal(await field('Profile for demo.test').inputValue(), 'medium');
  const inherited = await save(() => field('Profile for demo.test').selectOption(''));
  assert.equal(inherited.rules['demo.test'], undefined);
  assert.deepEqual(inherited.lists, last.lists);
  assert.deepEqual(inherited.rules['*.demo.test'], last.rules['*.demo.test']);
  await page.locator('nav').getByRole('button', { name: 'Profiles' }).click();
  await button('Sites for High').click();
  const assigned = await add('api.demo.test');
  assert.equal(assigned.lists.except['api.demo.test'].enabled, true);
  assert.equal(assigned.rules['api.demo.test'].profileId, 'high');

  const site = await context.newPage();
  await site.route('https://mail.demo.test/**', route => route.fulfill({ contentType: 'text/html', body: 'Test' }));
  await site.goto('https://mail.demo.test/');
  const popup = await context.newPage();
  await site.bringToFront();
  await popup.goto(new URL('/popup.html', worker.url()).href);
  const toggle = popup.getByRole('checkbox');
  assert.ok(await toggle.isChecked());
  const exception = await save(() => toggle.uncheck());
  assert.equal(exception.lists.except['mail.demo.test'].enabled, false);
  assert.equal(exception.lists.except['*.demo.test'].enabled, true);
  await popup.locator('.effective strong').filter({ hasText: 'Default profile' }).waitFor();
  const inheritedList = await save(() => popup.getByRole('button', { name: 'Use list rules' }).click());
  assert.equal(inheritedList.lists.except['mail.demo.test'], undefined);
  await popup.getByRole('button', { name: 'Use list rules' }).waitFor({ state: 'detached' });
  await popup.locator('.effective strong').filter({ hasText: 'Exception on' }).waitFor();
  const select = popup.getByLabel('Profile for this host');
  assert.equal(await select.inputValue(), '');
  assert.equal(await toggle.isChecked(), true);
  const applied = await save(() => select.selectOption('real'));
  assert.equal(applied.lists.except['mail.demo.test'].enabled, true);
  assert.equal(applied.rules['mail.demo.test'].profileId, 'real');
  const popupRemoval = await save(() => popup.getByRole('button', { name: 'Use list rules' }).click());
  assert.equal(popupRemoval.lists.except['mail.demo.test'], undefined);
  assert.equal(popupRemoval.rules['mail.demo.test'].profileId, 'real');
  await popup.locator('.effective strong').filter({ hasText: 'Exception on' }).waitFor();
  const reset = await save(() => select.selectOption(''));
  assert.deepEqual(reset.lists.except['mail.demo.test'], { enabled: true, native: true });
  assert.equal(reset.rules['mail.demo.test'].profileId, 'real');
  assert.equal(reset.rules['*.demo.test'].profileId, 'medium');

  await site.route('https://www.api.demo.test/**', route => route.fulfill({ contentType: 'text/html', body: 'Test' }));
  await site.goto('https://www.api.demo.test/');
  await site.bringToFront();
  await popup.reload();
  await popup.locator('option:checked').filter({ hasText: 'High' }).waitFor({ state: 'attached' });
  await popup.locator('.site-reason').getByText('api.demo.test', { exact: true }).waitFor();
  assert.equal(await toggle.isChecked(), true);
  const paused = await save(() => toggle.uncheck());
  assert.equal(paused.lists.except['www.api.demo.test'].enabled, false);
  await popup.locator('.effective strong').filter({ hasText: 'Default profile' }).waitFor();
  const resumed = await save(() => toggle.check());
  assert.equal(resumed.lists.except['www.api.demo.test'], undefined);
  await popup.locator('.site-reason').getByText('High', { exact: true }).waitFor();
  const override = await save(() => select.selectOption('low'));
  assert.equal(override.rules['www.api.demo.test'].profileId, 'low');
  assert.equal(override.rules['api.demo.test'].profileId, 'high');
});

test('default profile and checked exceptions survive an upgrade and repeated saves', async t => {
  const extension = resolve('.output/chrome-mv3');
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true,
    args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension],
  });
  t.after(() => context.close());
  context.setDefaultTimeout(5000);
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const page = await context.newPage();
  await page.goto(new URL('/options.html', worker.url()).href);
  await page.evaluate(async () => {
    const { value: config } = await chrome.runtime.sendMessage({ action: 'load' });
    config.profiles.push(
      { kind: 'fixed', id: 'home', name: 'Poland Home', latitude: 1, longitude: 2 },
      { kind: 'fixed', id: 'berlin', name: 'Berlin', latitude: 3, longitude: 4 },
    );
    config.defaultId = 'home';
    config.rules = {
      'example.test': { profileId: 'berlin', enabled: true },
      'bypass.test': { profileId: 'berlin', enabled: true },
      'other.test': { profileId: 'berlin', enabled: true },
    };
    config.lists = { except: { 'example.test': false, 'bypass.test': true }, only: { 'other.test': true } };
    await chrome.storage.local.set({ config, uiLanguage: 'ru' });
  });
  await page.reload();
  const button = name => page.getByRole('button', { name, exact: true });
  await button('Сайты').click();
  await page.locator('.mode strong').filter({ hasText: 'Poland Home' }).waitFor();
  const search = page.getByRole('searchbox');
  async function check(host, expected) {
    await search.fill(host);
    await page.locator('.lookup strong').filter({ hasText: expected }).waitFor();
  }
  await check('other.test', 'Poland Home');
  await check('bypass.test', 'Настройки браузера');
  await check('example.test', 'Berlin');
  const toggle = page.getByRole('checkbox', { name: 'Включить исключение example.test' });
  assert.ok(await toggle.isChecked());
  await toggle.uncheck();
  await check('example.test', 'Poland Home');
  await page.reload();
  await button('Сайты').click();
  await check('example.test', 'Poland Home');
  assert.equal(await toggle.isChecked(), false);
  await toggle.check();
  await check('example.test', 'Berlin');
  await search.clear();
  await button('Добавить сайт').click();
  await page.getByLabel('Домены и маски').fill('video.test');
  await page.getByLabel('Назначить профиль').selectOption('real');
  await button('Добавить').click();
  await page.locator('dialog.site-dialog').waitFor({ state: 'detached' });
  await check('video.test', 'Реальное местоположение');
  assert.ok(await page.getByRole('checkbox', { name: 'Включить исключение video.test' }).isChecked());
  const { config } = await page.evaluate(() => chrome.storage.local.get('config'));
  assert.deepEqual(config.lists.only, { 'other.test': true });
  assert.equal(config.rules['bypass.test'].profileId, 'berlin');
  assert.deepEqual(config.lists.except['bypass.test'], { enabled: true, native: true });
});
