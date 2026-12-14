import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';

test('fixed profiles remember searched addresses until their point changes', { timeout: 30000 }, async t => {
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
  page.on('pageerror', error => t.diagnostic(error.message));
  const requests = [];
  const address = '17, Example Street, Test City';
  await page.route(/^https?:/, route => {
    const url = new URL(route.request().url());
    requests.push(url.href);
    if (url.href === 'https://tiles.openfreemap.org/styles/liberty') {
      return route.fulfill({ json: {
        version: 8, sources: {},
        layers: [{ id: 'base', type: 'background', paint: { 'background-color': '#f5f4ed' } }],
      } });
    }
    if (url.origin === 'https://photon.komoot.io' && url.pathname === '/api/') {
      if (url.searchParams.get('q') !== 'Example Street') return route.fulfill({ status: 503 });
      return route.fulfill({ json: { features: [{
        geometry: { coordinates: [13.4, 52.5] },
        properties: { housenumber: '17', street: 'Example Street', city: 'Test City', countrycode: 'DE' },
      }] } });
    }
    return route.abort();
  });
  await page.goto(new URL('/options.html', worker.url()).href);
  const button = name => page.getByRole('button', { name, exact: true });
  const field = name => page.getByLabel(name, { exact: true });
  const label = page.getByText(address, { exact: true });
  await button('New profile').click();
  assert.match(await page.locator('#worker-warning').innerText(), /JavaScript blobs.*HTTP\(S\)/);
  await page.getByRole('textbox', { name: 'Profile name' }).fill('Test point');
  await field('Latitude').fill('91');
  await field('Longitude').fill('0');
  await button('Save profile').click();
  assert.equal(await field('Latitude').evaluate(input => input.validity.rangeOverflow), true);
  await field('Address').fill('Offline');
  assert.deepEqual(requests, []);
  await button('Search').click();
  await page.getByText('Search unavailable.', { exact: false }).waitFor();
  await field('Latitude').fill('');
  await button('Open map').click();
  await button('Zoom in').waitFor();
  await field('Address').fill('Example Street');
  await button('Search').click();
  await button(address).click();
  await label.waitFor();
  const marker = page.locator('.maplibregl-marker');
  await marker.waitFor();
  assert.equal(await field('Latitude').inputValue(), '52.5');
  assert.equal(await field('Longitude').inputValue(), '13.4');
  const languages = page.getByRole('combobox', { name: 'Languages' });
  await languages.fill('fr-FR');
  await page.getByRole('option', { name: /fr-FR/ }).click();
  await button('Save profile').click();
  const edit = button('Edit Test point');
  await edit.waitFor();
  await label.waitFor();
  await page.reload();
  await edit.click();
  await label.waitFor();
  await button('Remove fr-FR').waitFor();
  await field('Longitude').fill('0');
  assert.equal(await label.count(), 0);
  await button('Cancel').click();
  await edit.click();
  await label.waitFor();
  await button('Open map').click();
  await marker.scrollIntoViewIfNeeded();
  const pin = await marker.boundingBox();
  await page.mouse.move(pin.x + pin.width / 2, pin.y + pin.height / 2);
  await page.mouse.down();
  await page.mouse.move(pin.x + pin.width / 2 + 100, pin.y + pin.height / 2, { steps: 10 });
  await page.mouse.up();
  await label.waitFor({ state: 'detached' });
  const delta = Number(await field('Longitude').inputValue()) - 13.4;
  assert.ok(delta > 0 && delta < 0.0003, 'a 100 px drag should move the pin at building scale');
  await field('Latitude').fill('0');
  await field('Longitude').fill('0');
  await button('Save profile').click();
  await edit.waitFor();
  await page.reload();
  await edit.click();
  assert.equal(await field('Latitude').inputValue(), '0');
  assert.equal(await field('Longitude').inputValue(), '0');
  assert.equal(await label.count(), 0);
  assert.equal(requests.filter(url => url.includes('photon.komoot.io')).length, 2);
  assert.ok(requests.every(url => url.startsWith('https://photon.komoot.io/api/?') ||
    url === 'https://tiles.openfreemap.org/styles/liberty'));
});
