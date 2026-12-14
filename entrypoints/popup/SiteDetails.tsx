import { useState } from 'preact/hooks';
import { profileLabel, t } from '../../src/i18n';
import type { Profile } from '../../src/model';

async function readPage(tabId: number, host: string) {
  const [frame] = await chrome.scripting.executeScript({
    target: { tabId, frameIds: [0] },
    world: 'MAIN',
    func: () => ({
      host: location.hostname,
      languages: navigator.languages.join(', '),
      locale: Intl.NumberFormat().resolvedOptions().locale,
      zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }),
  });
  const result = frame?.result;
  if (!result || typeof result.host !== 'string' || result.host.replace(/\.$/, '') !== host) return;
  return result;
}

function position(profile?: Profile) {
  if (!profile || profile.kind === 'real') return t('Browser permission', 'По разрешению браузера');
  if (profile.kind === 'fixed') return `${profile.latitude}, ${profile.longitude}`;
  return profileLabel(profile) + ' · ' + profile.radius + t(' m', ' м');
}

export function SiteDetails({ tabId, host, profile }: { tabId: number; host: string; profile?: Profile }) {
  const [page, setPage] = useState<Awaited<ReturnType<typeof readPage>> | null>(null);
  const proxy = profile?.proxy;
  const reading = (value: unknown) => page === null ? '…' : typeof value === 'string' && value
    ? value.slice(0, 160) : t('Unavailable', 'Недоступно');

  return <details onToggle={event => {
    if (!event.currentTarget.open) return;
    setPage(null);
    void readPage(tabId, host).then(setPage, () => setPage(undefined));
  }}>
    <summary>{t('What the site sees', 'Что видит сайт?')}</summary>
    <dl>
      <dt>{t('Languages', 'Языки')}</dt><dd>{reading(page?.languages)}</dd>
      <dt>{t('Regional format', 'Формат')}</dt><dd>{reading(page?.locale)}</dd>
      <dt>{t('Time zone', 'Часовой пояс')}</dt><dd>{reading(page?.zone)}</dd>
    </dl>
    <h2>{t('Configured for this site', 'По настройкам сайта')}</h2>
    <dl>
      <dt>{t('Location', 'Координаты')}</dt><dd>{position(profile)}</dd>
      <dt>{t('Proxy', 'Прокси')}</dt>
      <dd>{proxy ? `${proxy.scheme.toUpperCase()} · ${proxy.host}:${proxy.port}` : t('Browser settings', 'Как в браузере')}</dd>
    </dl>
  </details>;
}
