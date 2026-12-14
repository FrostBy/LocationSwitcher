import { useState } from 'preact/hooks';
import { lazy, Suspense } from 'preact/compat';
import tzLookup from '@photostructure/tz-lookup';
import { Globe, MapPin, Tag } from 'lucide-preact';
import type { Profile } from '../model';
import { localizeError, profileLabel, t } from '../i18n';
import { presetScripts, regionChanged } from '../presets';
import { validateProfile } from '../rules';
import { AddressSearch } from './AddressSearch';
import { LevelSettings } from './LevelSettings';
import { type Point, validPoint } from './point';
import { ProxyFields, readProxy } from './ProxyFields';
import { RegionField } from './RegionField';
import './editor.css';

const LocationMap = lazy(() => import('./LocationMap'));

interface Props {
  profile: Profile;
  onSave: (profile: Profile) => Promise<void>;
  onCancel: () => void;
}

export function ProfileEditor({ profile, onSave, onCancel }: Props) {
  const fixed = profile.kind === 'fixed';
  const approximate = ['low', 'medium', 'high'].includes(profile.kind);
  const [lat, setLat] = useState(String(profile.latitude ?? ''));
  const [lng, setLng] = useState(String(profile.longitude ?? ''));
  const [showMap, setShowMap] = useState(false);
  const [address, setAddress] = useState<{ label: string; country?: string } | undefined>(
    profile.address ? { label: profile.address } : undefined,
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const point = { lat: lat ? Number(lat) : NaN, lng: lng ? Number(lng) : NaN };
  const zone = validPoint(point) ? tzLookup(point.lat, point.lng) : undefined;
  const country = address?.country;
  const locale = country && new Intl.Locale('und-' + country).maximize().language + '-' + country;

  function pick(place: Point & { label?: string; country?: string }) {
    setLat(String(place.lat));
    setLng(String(place.lng));
    setAddress(place.label ? { label: place.label, country: place.country } : undefined);
  }

  async function save(form: HTMLFormElement) {
    if (saving) return;
    setError('');
    setSaving(true);
    try {
      const data = new FormData(form);
      const languages = String(data.get('languages')).trim();
      const proxy = readProxy(data, profile.proxy);
      const next = {
        ...profile, proxy,
        name: fixed ? String(data.get('name')).trim() : profile.name,
        ...(fixed ? { latitude: point.lat, longitude: point.lng, address: address?.label } : {}),
        ...(approximate ? { radius: Number(data.get('radius')), minutes: Number(data.get('minutes')) } : {}),
        languages: languages ? languages.split(',').map(tag => tag.trim()) : undefined,
        locale: String(data.get('locale')).trim() || undefined,
        timeZone: String(data.get('timeZone')).trim() || undefined,
        paranoid: data.has('paranoid'),
      };
      validateProfile(next);
      if (regionChanged(next, profile)) presetScripts(next);
      if (proxy) {
        const permissions: chrome.runtime.ManifestPermission[] = ['webRequest'];
        if (proxy.hasCredentials || proxy.username) permissions.push('webRequestAuthProvider');
        if (!await chrome.permissions.request({ permissions })) {
          throw new Error(t('Proxy permissions denied. The profile was not saved.',
            'Нет разрешений для работы с прокси. Профиль не сохранён.'));
        }
      }
      await onSave(next);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('Could not save this profile.', 'Не удалось сохранить профиль.'));
    } finally {
      setSaving(false);
    }
  }

  return <form class="profile-editor" autoComplete="off" onSubmit={event => {
    event.preventDefault();
    void save(event.currentTarget);
  }}>
    <label class="editor-section editor-name">
      <span><Tag size={18} /> {t('Profile name', 'Название профиля')}</span>
      {fixed ? <input required name="name" defaultValue={profile.name} />
        : <input readOnly name="name" value={profileLabel(profile)} />}
    </label>
    {!fixed && <LevelSettings profile={profile} />}
    {fixed && <section class="editor-section">
      <div>
        <h2><MapPin size={19} /> {t('Fixed location', 'Фиксированная точка')}</h2>
        <p class="warning">{t('Sites can read this point without a Chrome location prompt.',
          'Сайты могут получить эти координаты без запроса разрешения в Chrome.')}</p>
      </div>
      <div class="editor-controls">
        <AddressSearch onPick={pick} mapOpen={showMap} onToggleMap={() => setShowMap(!showMap)} />
        {address && <strong class="selected-address" role="status">{address.label}</strong>}
        <p id="provider-notice">{t('Photon by komoot receives your search. OpenFreeMap receives the area you view. Both see your IP.',
          'Photon от komoot получает поисковый запрос, OpenFreeMap - область просмотра карты. Оба сервиса видят ваш IP.')} © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">{t('OpenStreetMap contributors', 'участники OpenStreetMap')}</a>.</p>
        {showMap && <>
          <p>{t('Click the map or drag the marker to choose a point.', 'Нажмите на карту или перетащите метку, чтобы выбрать точку.')}</p>
          <Suspense fallback={<p>{t('Loading map…', 'Загрузка карты…')}</p>}>
            <LocationMap point={point} address={address?.label} onPick={pick} />
          </Suspense>
        </>}
        <div class="editor-fields">
          <label>{t('Latitude', 'Широта')}<input required type="number" step="any" min="-90" max="90" value={lat}
            onInput={event => { setLat(event.currentTarget.value); setAddress(undefined); }} /></label>
          <label>{t('Longitude', 'Долгота')}<input required type="number" step="any" min="-180" max="180" value={lng}
            onInput={event => { setLng(event.currentTarget.value); setAddress(undefined); }} /></label>
        </div>
      </div>
    </section>}
    <section class="editor-section">
      <div>
        <h2><Globe size={19} /> {t('Regional settings', 'Региональные настройки')}</h2>
        <p>{t('Search by name or code. The first language is primary. Empty fields use browser defaults.',
          'Ищите по названию или коду. Первый язык - основной. Пустые поля сохраняют настройки браузера.')}</p>
      </div>
      <div class="editor-controls">
        <div class="editor-fields editor-region">
          <RegionField title={t('Languages', 'Языки')} name="languages" initial={profile.languages?.join(', ')} suggestion={locale} />
          <RegionField title={t('Regional format', 'Региональный формат')} name="locale" initial={profile.locale} suggestion={locale} />
          <RegionField title={t('Time zone', 'Часовой пояс')} name="timeZone" initial={profile.timeZone} suggestion={zone} />
        </div>
        <label class="row">
          <input type="checkbox" name="paranoid" defaultChecked={profile.paranoid ?? false}
            aria-describedby="worker-warning" />
          {t('Paranoid mode', 'Параноидальный режим')}
        </label>
        <p id="worker-warning">{t(
          'Only dedicated workers from JavaScript blobs on this page are covered. Strict site policies may block them. HTTP(S), shared, service and nested workers keep browser defaults.',
          'Режим действует только на выделенные воркеры из JavaScript-блобов этой страницы. Политика сайта может заблокировать их запуск. Воркеры с HTTP(S)-адресами, общие, сервисные и вложенные воркеры сохраняют настройки браузера.')}</p>
      </div>
    </section>
    <ProxyFields saved={profile.proxy} />
    <div class="editor-actions row">
      {error && <span class="error" role="alert">{localizeError(error)}</span>}
      <button type="button" disabled={saving} onClick={onCancel}>{t('Cancel', 'Отмена')}</button>
      <button class="primary" type="submit" disabled={saving}>{saving ? t('Saving…', 'Сохранение…') : t('Save profile', 'Сохранить профиль')}</button>
    </div>
  </form>;
}
