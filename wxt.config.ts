import preact from '@preact/preset-vite';
import { defineConfig } from 'wxt';
import { presetFiles } from './src/presets';

export default defineConfig({
  manifestVersion: 3,
  manifest: {
    name: '__MSG_extensionName__',
    description: '__MSG_extensionDescription__',
    default_locale: 'en',
    action: {
      default_title: '__MSG_extensionActionTitle__',
      default_icon: { 16: 'icons/16.png', 24: 'icons/24.png', 32: 'icons/32.png' },
    },
    minimum_chrome_version: '130',
    permissions: ['storage', 'scripting', 'declarativeNetRequestWithHostAccess', 'proxy', 'geolocation'],
    optional_permissions: ['webRequest', 'webRequestAuthProvider'],
    host_permissions: ['http://*/*', 'https://*/*'],
  },
  hooks: {
    'build:publicAssets': (_, files) => { files.push(...presetFiles()); },
  },
  vite: () => ({ plugins: [preact()] }),
});
