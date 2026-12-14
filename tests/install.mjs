import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

export async function installOnce(context) {
  const ui = context.pages()[0];
  await ui.goto('chrome://extensions/');
  await ui.locator('#devMode').click();
  const session = await context.browser().newBrowserCDPSession();
  await ui.locator('#loadUnpacked').click();
  // Windows can host the picker in a separate Chromium utility process.
  await ui.waitForTimeout(1000);
  const { processInfo } = await session.send('SystemInfo.getProcessInfo');
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-File',
    resolve('tests/select-extension.ps1'), processInfo.map(p => p.id).join(',')], {
    windowsHide: true, stdio: 'inherit', timeout: 16000,
  });
  await ui.locator('extensions-item').filter({ hasText: 'Location Switcher' }).waitFor();
}
