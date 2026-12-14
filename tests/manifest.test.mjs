import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

test('production bundles both pages and only the reviewed MV3 permissions', async () => {
  const root = new URL('../.output/chrome-mv3/', import.meta.url);
  const manifest = JSON.parse(await readFile(new URL('manifest.json', root), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.action.default_popup, 'popup.html');
  assert.match(await readFile(new URL('popup.html', root), 'utf8'), /__MSG_extensionActionTitle__/);
  assert.equal(manifest.action.default_title, '__MSG_extensionActionTitle__');
  assert.equal(manifest.default_locale, 'en');
  assert.equal(manifest.name, '__MSG_extensionName__');
  assert.equal(manifest.description, '__MSG_extensionDescription__');
  for (const locale of ['ru', 'en']) {
    const messages = JSON.parse(await readFile(new URL(`_locales/${locale}/messages.json`, root)));
    for (const key of ['extensionName', 'extensionDescription', 'extensionActionTitle']) assert.ok(messages[key].message);
  }
  for (const size of [16, 24, 32, 48, 128]) {
    const png = await readFile(new URL(manifest.icons[size], root));
    assert.equal(png.readUInt32BE(16), size);
    assert.equal(png.readUInt32BE(20), size);
    if (size <= 32) assert.equal(manifest.action.default_icon[size], manifest.icons[size]);
  }
  assert.equal(manifest.chrome_url_overrides, undefined);
  assert.deepEqual(manifest.options_ui, { page: 'options.html', open_in_tab: true });
  assert.match(await readFile(new URL('options.html', root), 'utf8'), /Location Switcher/);
  assert.deepEqual(manifest.permissions.sort(), ['declarativeNetRequestWithHostAccess', 'geolocation', 'proxy', 'scripting', 'storage']);
  assert.deepEqual(manifest.optional_permissions.sort(), ['webRequest', 'webRequestAuthProvider']);
  assert.deepEqual(manifest.host_permissions, ['http://*/*', 'https://*/*']);
  assert.deepEqual(manifest.optional_host_permissions ?? [], []);
  assert.deepEqual(manifest.content_scripts.map(s => s.world ?? 'ISOLATED').sort(), ['ISOLATED', 'MAIN']);
  for (const script of manifest.content_scripts) {
    assert.equal(script.run_at, 'document_start');
    assert.equal(script.all_frames, true);
    assert.equal(script.match_origin_as_fallback, true);
    assert.deepEqual(script.matches, manifest.host_permissions);
  }
});
