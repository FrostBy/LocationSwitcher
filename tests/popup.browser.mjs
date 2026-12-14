import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';

test('Chrome sizes the real action popup on restricted and ordinary pages', { timeout: 30000 }, async t => {
  const path = resolve('.output/chrome-mv3');
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true,
    args: ['--disable-extensions-except=' + path, '--load-extension=' + path],
  });
  t.after(() => context.close());
  context.setDefaultTimeout(5000);
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const settings = context.pages()[0];
  await settings.goto(new URL('/options.html', worker.url()).href);
  const site = await context.newPage();
  await site.route('https://popup.test/**', route => route.fulfill({ contentType: 'text/html', body: 'Test' }));
  await site.goto('https://popup.test/');

  for (const uiLanguage of ['ru', 'en']) {
    await settings.evaluate(uiLanguage => chrome.storage.local.set({ uiLanguage }), uiLanguage);
    for (const tab of [settings, site]) {
      await tab.bringToFront();
      await worker.evaluate(() => chrome.action.openPopup());
      await settings.waitForFunction(({ lang, ordinary }) => {
        const view = chrome.extension.getViews({ type: 'popup' })[0];
        const doc = view?.document;
        return doc?.documentElement.lang === lang && view.innerWidth === 366 &&
          (ordinary ? doc.querySelector('.effective') !== null : doc.querySelector('#app > p') !== null);
      }, { lang: uiLanguage, ordinary: tab === site });
      const size = await settings.evaluate(() => {
        const view = chrome.extension.getViews({ type: 'popup' })[0];
        const doc = view.document;
        const result = {
          brand: doc.querySelector('.brand').offsetHeight,
          width: view.innerWidth, scroll: doc.documentElement.scrollWidth,
          content: doc.body.scrollHeight,
        };
        view.close();
        return result;
      });
      assert.equal(size.width, 366);
      assert.equal(size.scroll, size.width);
      assert.ok(size.brand <= 34, 'Brand should fit on a single line');
      assert.ok(size.content < 600, 'Collapsed popup should fit within the Chrome height limit');
      await settings.waitForFunction(() => !chrome.extension.getViews({ type: 'popup' }).length);
    }
  }
});

test('popup distinguishes wildcard membership, default assignment and live page readings', async t => {
  const path = resolve('.output/chrome-mv3');
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true,
    args: ['--disable-extensions-except=' + path, '--load-extension=' + path],
  });
  t.after(() => context.close());
  context.setDefaultTimeout(5000);
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const settings = context.pages()[0];
  await settings.goto(new URL('/options.html', worker.url()).href);
  await settings.evaluate(async () => {
    await chrome.storage.local.set({ uiLanguage: 'ru' });
    const { value: config } = await chrome.runtime.sendMessage({ action: 'load' });
    config.profiles.push({ kind: 'fixed', id: 'demo', name: 'Poland Home',
      latitude: 1, longitude: 2, languages: ['pl-PL', 'pl'], locale: 'pl-PL', timeZone: 'Europe/Warsaw' });
    config.defaultId = 'demo';
    config.mode = 'only';
    config.lists.only['*.example.test'] = true;
    const result = await chrome.runtime.sendMessage({ action: 'save', config });
    if (result.error) throw Error(result.error);
  });
  const page = await context.newPage();
  await page.route('https://mail.example.test/**', route => route.fulfill({
    contentType: 'text/html', body: '<script>navigator.geolocation.getCurrentPosition = () => window.requested = true</script>',
  }));
  await page.goto('https://mail.example.test/');
  const popup = await context.newPage();
  await page.bringToFront();
  await popup.goto(new URL('/popup.html', worker.url()).href);
  await popup.getByText('Правило списка · *.example.test').waitFor();
  assert.equal(await popup.locator('option:checked').innerText(), 'Poland Home · общий профиль');
  await popup.locator('summary').click();
  const rows = popup.locator('dd');
  await rows.filter({ hasText: 'Europe/Warsaw' }).waitFor();
  assert.deepEqual(await rows.allTextContents(), ['pl-PL, pl', 'pl-PL', 'Europe/Warsaw', '1, 2', 'Как в браузере']);
  await popup.getByRole('checkbox').uncheck();
  await popup.locator('.notice').waitFor();
  assert.equal(await rows.nth(3).innerText(), 'По разрешению браузера');
  assert.equal(await rows.nth(2).innerText(), 'Europe/Warsaw');
  assert.equal(await page.evaluate(() => window.requested), undefined);
  await page.close();
  await popup.locator('summary').click();
  await popup.locator('summary').click();
  await rows.first().filter({ hasText: 'Недоступно' }).waitFor();
});
