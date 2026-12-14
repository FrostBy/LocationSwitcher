import { useEffect, useState } from 'preact/hooks';
import { localizeError, profileLabel, t, useLanguage } from '../../src/i18n';
import { loadConfig, proxyStatus, saveConfig } from '../../src/client';
import type { Config, ProxyIssue } from '../../src/model';
import { assign, conflicts, resolve } from '../../src/rules';
import './shared.css';

export type Save = (next: Config) => Promise<void>;
export type Run = (action: () => Promise<void>) => void;

function proxyMessage(config: Config, issue: ProxyIssue) {
  if (issue.reason === 'control') {
    return localizeError('Proxy control lost. Check Chrome permissions and other proxy controllers.');
  }
  const profile = config.profiles.find(p => p.id === issue.profileId);
  if (!profile) return '';
  return profileLabel(profile) + (issue.reason === 'auth'
    ? t(' - re-enter proxy credentials.', ' - повторно введите данные для входа на прокси.')
    : t(' - proxy connection failed.', ' - не удалось подключиться к прокси.'));
}

export function workerNotice() {
  return t('Paranoid mode only covers dedicated workers created from JavaScript blobs on this page. URL, shared and service workers use browser defaults. Restricted frames may also use browser defaults.',
    'Параноидальный режим действует только на выделенные воркеры из JavaScript-блобов, созданных на странице. Воркеры из URL, общие и сервисные воркеры используют настройки браузера. Во фреймах с ограниченным доступом тоже могут действовать настройки браузера.');
}

export function useConfig() {
  const [preference, setPreference] = useLanguage();
  const [config, setConfig] = useState<Config>();
  const [error, setError] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  const [issue, setIssue] = useState<ProxyIssue | null>(null);
  const [statusError, setStatusError] = useState('');

  function run(action: () => Promise<void>) {
    setError('');
    action().catch(reason => setError(reason.message || String(reason)));
  }

  function update(next: Config) {
    setUnavailable(false);
    setConfig(current => (current?.revision ?? -1) > (next.revision ?? 0) ? current : next);
  }

  useEffect(() => {
    let statusRequest = 0;
    let configRequest = 0;
    async function refreshStatus() {
      const request = ++statusRequest;
      try {
        const status = await proxyStatus();
        if (request !== statusRequest) return;
        setIssue(status);
        setStatusError('');
      } catch (reason) {
        if (request !== statusRequest) return;
        setIssue(null);
        setStatusError(reason instanceof Error ? reason.message : String(reason));
      }
    }
    async function refresh() {
      const request = ++configRequest;
      try {
        const next = await loadConfig();
        if (request !== configRequest) return;
        update(next);
        void refreshStatus();
      } catch (reason) {
        if (request !== configRequest) return;
        const message = reason instanceof Error ? reason.message : String(reason);
        setConfig(undefined);
        if (message === 'Configuration unavailable.') setUnavailable(true);
        else setError(message);
      }
    }
    function changed(changes: Record<string, chrome.storage.StorageChange>, area: string) {
      if (area === 'local' && changes.config) void refresh();
      if (area === 'session' && changes.proxyError) void refreshStatus();
    }
    chrome.storage.onChanged.addListener(changed);
    chrome.proxy.settings.onChange.addListener(refreshStatus);
    void refresh();
    return () => {
      chrome.storage.onChanged.removeListener(changed);
      chrome.proxy.settings.onChange.removeListener(refreshStatus);
    };
  }, []);

  async function save(next: Config) {
    update(await saveConfig(next));
    setError('');
  }

  return {
    config, save, run, preference, setPreference, unavailable,
    error: error && localizeError(error),
    proxy: config && (issue ? proxyMessage(config, issue) : statusError && localizeError(statusError)),
    clearError: () => setError(''),
  };
}

export function Brand() {
  return <div class="brand"><img src="/icons/32.png" alt="" width="32" height="32" />Location Switcher</div>;
}

export function profileName(config: Config, id: string) {
  return profileLabel(config.profiles.find(p => p.id === id)!);
}

export function ProfileOptions({ config }: { config: Config }) {
  const builtIn = config.profiles.filter(p => p.kind !== 'fixed');
  const custom = config.profiles.filter(p => p.kind === 'fixed');
  const options = (profiles: Config['profiles']) =>
    profiles.map(p => <option key={p.id} value={p.id}>{profileLabel(p)}</option>);
  return <>
    <optgroup label={t('Built-in profiles', 'Встроенные профили')}>{options(builtIn)}</optgroup>
    {custom.length > 0 && <optgroup label={t('My profiles', 'Мои профили')}>{options(custom)}</optgroup>}
  </>;
}

export async function setAssignment(config: Config, save: Save, keys: string[], id: string) {
  if (!id) {
    const rules = { ...config.rules };
    for (const key of keys) delete rules[key];
    await save({ ...config, rules });
    return true;
  }
  const moves = conflicts(config, keys, id).map(key =>
    `${key}: ${profileName(config, config.rules[key]!.profileId)} → ${profileName(config, id)}`);
  if (moves.length && !confirm(t('Transfer these assignments?', 'Перенести правила в другой профиль?') + '\n\n' + moves.join('\n'))) return false;
  await save(assign(config, keys, id, true));
  return true;
}

export function changeList(config: Config, keys: string[], enabled?: boolean, native = false): Config {
  const lists = { except: { ...config.lists.except }, only: { ...config.lists.only } };
  for (const key of keys) {
    if (enabled === undefined) delete lists[config.mode][key];
    else if (config.mode === 'only') lists.only[key] = enabled;
    else lists.except[key] = native ? { enabled, native: true } : { ...lists.except[key], enabled };
  }
  return { ...config, lists };
}

export function CoverageToggle({ config, pattern, save, run }: {
  config: Config; pattern: string; save: Save; run: Run;
}) {
  const label = config.mode === 'only' ? t('Include', 'Включить') : t('Enable exception', 'Включить исключение');
  const saved = config.mode === 'only' ? config.lists.only[pattern] : config.lists.except[pattern]?.enabled;
  const checked = saved ?? (!pattern.startsWith('*.') && resolve(config, pattern).active);
  return <label class="check" title={`${label} ${pattern}`}>
    <input type="checkbox" aria-label={`${label} ${pattern}`}
      checked={checked}
      onChange={event => run(() => save(changeList(config, [pattern], event.currentTarget.checked)))} />
    <span>{label}</span>
  </label>;
}

export function Effective({ config, host }: { config: Config; host: string }) {
  const { covered, listKey, profile, rule } = resolve(config, host);
  const source = rule === host ? t('This host', 'Для этого сайта') : rule || t('Default', 'По умолчанию');
  return <div class="effective">
    <strong>{covered ? profileLabel(profile) : t('Native browser settings', 'Настройки браузера')}</strong>
    <span>{covered ? t('Covered', 'Профиль действует') : t('Bypassed', 'Без подмены')}
      {listKey && listKey !== host && ` · ${listKey}`}</span>
    <span>{covered ? source : config.mode === 'only' ? t('Saved', 'Сохранён') + ' · ' + profileLabel(profile) : ''}
      {!covered && rule && rule !== host && ` (${rule})`}</span>
  </div>;
}
