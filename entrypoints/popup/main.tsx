import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Globe, RotateCw, Settings2 } from 'lucide-preact';
import { tabStatus } from '../../src/client';
import { profileLabel, t } from '../../src/i18n';
import { normalizeKey, resolve } from '../../src/rules';
import {
  Brand, changeList, ProfileOptions, setAssignment, useConfig,
} from '../options/shared';
import { SiteDetails } from './SiteDetails';
import './style.css';

async function currentTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url || !tab.id || !/^https?:\/\//.test(tab.url)) return;
  const url = new URL(tab.url);
  if (url.hostname === 'chromewebstore.google.com' ||
      (url.hostname === 'chrome.google.com' && url.pathname.startsWith('/webstore'))) return;
  const host = normalizeKey(url.hostname);
  if (host.startsWith('*.')) return;
  return { id: tab.id, host, revision: await tabStatus(tab.id) };
}

function Popup() {
  const { config, error, proxy, save, run, unavailable } = useConfig();
  document.title = t('Location Switcher', 'Location Switcher - Текущий сайт');
  const [site, setSite] = useState<Awaited<ReturnType<typeof currentTab>> | null>(null);
  useEffect(() => { currentTab().then(setSite).catch(() => setSite(undefined)); }, []);
  const host = site?.host;
  const rule = config && host ? config.rules[host] : undefined;
  const result = config && host ? resolve(config, host) : undefined;
  const inherited = config && host && rule?.enabled
    ? resolve({ ...config, rules: { ...config.rules, [host]: { ...rule, enabled: false } } }, host)
    : result;
  const source = result?.listKey;
  const reason = source === host ? t('Site override', 'Правило этого сайта')
    : source ? t('List rule', 'Правило списка') + ' · ' + source
    : config?.mode === 'only' ? t('Outside the selected list', 'Сайта нет в списке')
    : t('All sites except exclusions', 'Для всех сайтов, кроме исключений');
  return (
    <>
      <header class="row"><Brand />
        <button title={t('Settings', 'Настройки')} aria-label={t('Settings', 'Настройки')} class="icon"
          onClick={() => run(() => chrome.runtime.openOptionsPage())}><Settings2 size={19} /></button>
      </header>
      {error && <p class="error" role="alert">{error}</p>}
      {proxy && <p class="error" role="status">{proxy}</p>}
      {unavailable ? <>
        <p role="alert">{t('Settings are missing or unreadable. Location requests are blocked.',
          'Настройки отсутствуют или не читаются. Запросы геолокации заблокированы.')}</p>
        <button onClick={() => run(() => chrome.runtime.openOptionsPage())}>{t('Open settings for recovery', 'Открыть настройки для восстановления')}</button>
      </> : site === undefined ? <p>{t('Coverage unavailable. Chrome restricts access to this page.', 'Расширение недоступно. Chrome ограничивает доступ к этой странице.')}</p>
        : !config || !host || !result || !inherited ? !error && <p>{t('Loading site…', 'Загрузка сайта…')}</p> : <>
          <section class="effective">
            <div class="row">
              <h1><Globe size={17} />{host}</h1>
              <input class="power" type="checkbox" checked={result.covered}
                aria-label={t('Apply profile on this site', 'Применять профиль на этом сайте')}
                onChange={event => {
                  const checked = event.currentTarget.checked;
                  run(() => save(changeList(config, [host], config.mode === 'only' ? checked : !checked)));
                }} />
            </div>
            <div class="site-reason">
              <strong class={result.covered ? 'active' : ''}>
                {result.covered ? t('On', 'Включено') : t('Off', 'Выключено')}
              </strong>
              <span>{reason}</span>
            </div>
            {source === host &&
              <button class="plain inherit" onClick={() => run(() => save(changeList(config, [host])))}>
                {t('Use list rules', 'Вернуть правила списка')}
              </button>}
          </section>
          <label>{t('Profile for this host', 'Профиль для этого сайта')}
            <select aria-label={t('Profile for this host', 'Профиль для этого сайта')} value={rule ? rule.profileId : ''} onChange={event => {
              const select = event.currentTarget;
              const id = select.value;
              select.value = rule ? rule.profileId : '';
              run(async () => { await setAssignment(config, save, [host], id); });
            }}>
              <option value="">{profileLabel(inherited.profile)} · {inherited.rule
                ? t('from ', 'из правила ') + inherited.rule
                : t('default profile', 'общий профиль')}</option>
              <ProfileOptions config={config} />
            </select>
          </label>
          {!result.covered && <small>{t('This site uses browser settings. Selecting a profile turns it on.',
            'Сейчас действуют настройки браузера. Выбор профиля включит его для сайта.')}</small>}
          {rule && !rule.enabled && <button onClick={() => run(async () => {
            await setAssignment(config, save, [host], rule.profileId);
          })}>{t('Enable disabled assignment', 'Включить правило')}</button>}
          {site.revision === undefined || site.revision !== config.revision
            ? <p class="notice"><RotateCw size={16} />{site.revision === undefined
              ? t('Page status unknown. Reload to apply settings on supported pages.', 'Статус страницы неизвестен. Обновите её, чтобы применить настройки, если сайт поддерживается.')
              : t('Settings changed. Reload this page to apply them.', 'Настройки изменились. Обновите страницу, чтобы их применить.')}</p>
            : null}
          <SiteDetails tabId={site.id} host={host} profile={result.covered ? result.profile : undefined} />
        </>}
    </>
  );
}

render(<Popup />, document.getElementById('app')!);
