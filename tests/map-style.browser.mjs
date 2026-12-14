import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';

const missing = ['gate', 'lift_gate', 'office', 'bicycle_parking', 'recycling', 'brownfield', 'circle-11'];
const shields = ['highway-shield-non-us', 'highway-shield-us-interstate', 'road_shield_us'];

function point(lng, lat, properties) {
  return { type: 'Feature', properties, geometry: { type: 'Point', coordinates: [lng, lat] } };
}

test('Liberty renders missing symbols and skips invalid road lengths without warnings', async t => {
  const path = resolve('.output/chrome-mv3');
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true,
    args: ['--disable-extensions-except=' + path, '--load-extension=' + path, '--enable-unsafe-swiftshader'],
  });
  t.after(() => context.close());
  context.setDefaultTimeout(6000);
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  await worker.evaluate(() => chrome.storage.local.set({ uiLanguage: 'en' }));
  const page = await context.newPage();
  const warnings = [];
  page.on('console', message => {
    if (/could not be loaded|Expected value to be of type number/.test(message.text())) warnings.push(message.text());
  });
  const sprite = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 16;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#00ff00';
    ctx.fillRect(0, 0, 16, 16);
    return canvas.toDataURL().split(',')[1];
  });
  const features = missing.map((icon, i) => point((i - 3) * 20, 20, { icon }));
  for (const [i, network] of shields.entries()) {
    for (const [j, ref_length] of [6, 7, null, undefined, '3'].entries()) {
      features.push(point((i - 1) * 58 + 10 * j, -20, { network, ref_length }));
    }
  }
  await page.route('https://tiles.openfreemap.org/**', route => {
    const url = route.request().url();
    if (url.endsWith('.png')) return route.fulfill({ contentType: 'image/png', body: Buffer.from(sprite, 'base64') });
    if (url.endsWith('.json')) return route.fulfill({ json: {
      shield: { width: 16, height: 16, x: 0, y: 0, pixelRatio: 1 },
    } });
    return route.fulfill({ json: {
      version: 8, sprite: 'https://tiles.openfreemap.org/sprites/test',
      sources: { fixture: { type: 'geojson', data: { type: 'FeatureCollection', features } } },
      layers: [
        { id: 'bg', type: 'background', paint: { 'background-color': '#ffffff' } },
        { id: 'poi', type: 'symbol', source: 'fixture', filter: ['has', 'icon'],
          layout: { 'icon-image': ['get', 'icon'], 'icon-allow-overlap': true } },
        ...shields.map(id => ({
          id, type: 'symbol', source: 'fixture',
          filter: ['all', ['<=', ['get', 'ref_length'], 6], ['==', ['get', 'network'], id]],
          layout: { 'icon-image': 'shield', 'icon-allow-overlap': true },
        })),
      ],
    } });
  });
  await page.goto(new URL('/options.html', worker.url()).href);
  await page.getByRole('button', { name: 'New profile' }).click();
  await page.getByRole('button', { name: 'Open map' }).click();
  const canvas = page.locator('.maplibregl-canvas');
  await canvas.waitFor();
  await canvas.evaluate(el => el.scrollIntoView({ block: 'center' }));
  // Sample the rendered frame: a silent but invisible placeholder is still a failure.
  let counts;
  for (let attempt = 0; attempt < 12; attempt++) {
    const png = await canvas.screenshot();
    counts = await page.evaluate(async data => {
      const bitmap = await createImageBitmap(new Blob([Uint8Array.fromBase64(data)], { type: 'image/png' }));
      const { width, height } = bitmap;
      const ctx = new OffscreenCanvas(width, height).getContext('2d');
      ctx.drawImage(bitmap, 0, 0);
      const pixels = ctx.getImageData(0, 0, width, height).data;
      const markers = new Set(), roads = new Set();
      for (let i = 0; i < pixels.length; i += 4) {
        const x = (i / 4) % width;
        if (pixels[i] === 70 && pixels[i + 1] === 93 && pixels[i + 2] === 114) markers.add(x);
        if (pixels[i] === 0 && pixels[i + 1] === 255 && pixels[i + 2] === 0) roads.add(x);
      }
      const runs = columns => [...columns].filter(x => !columns.has(x - 1)).length;
      return [runs(markers), runs(roads)];
    }, png.toString('base64'));
    if (warnings.length || counts[0] === missing.length && counts[1] >= shields.length) break;
    await page.waitForTimeout(150);
  }
  assert.deepEqual(warnings, []);
  assert.equal(await page.getByRole('alert').count(), 0);
  assert.deepEqual(counts, [missing.length, shields.length]);
});
