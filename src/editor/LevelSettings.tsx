import { useState } from 'preact/hooks';
import { lazy, Suspense } from 'preact/compat';
import { Crosshair, MapIcon, Radar } from 'lucide-preact';
import { language, t } from '../i18n';
import type { Profile } from '../model';
import { accuracyRadius } from '../noise';
import type { Point } from './point';
import './levels.css';

const LocationMap = lazy(() => import('./LocationMap'));

function distance(meters: number) {
  const km = meters >= 1000;
  return new Intl.NumberFormat(language(), {
    style: 'unit', unit: km ? 'kilometer' : 'meter', maximumSignificantDigits: 4,
  }).format(km ? meters / 1000 : meters);
}

function LevelPreview({ radius }: { radius?: number }) {
  const real = radius === undefined;
  // Start at the Palace of Culture and Science in Warsaw, never at the device.
  const [point, setPoint] = useState<(Point & { accuracy?: number }) | undefined>(
    real ? undefined : { lat: 52.2318, lng: 21.006 },
  );
  const [status, setStatus] = useState<'pending' | 'failed' | 'located'>();

  function locate() {
    setStatus('pending');
    try {
      navigator.geolocation.getCurrentPosition(({ coords }) => {
        setPoint({ lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy });
        setStatus('located');
      }, () => setStatus('failed'), { timeout: 10000 });
    } catch {
      setStatus('failed');
    }
  }

  return <>
    <div class="row wrap">
      {real && status === 'located' ? <button type="button" onClick={() => {
        setPoint(undefined);
        setStatus(undefined);
      }}><MapIcon size={16} />{t('Hide preview', 'Скрыть карту')}</button> :
        <button type="button" disabled={status === 'pending'} aria-describedby="preview-notice" onClick={locate}>
          <Crosshair size={16} />{status === 'pending' ? t('Locating…', 'Поиск…')
            : real ? t('Show my location', 'Показать моё местоположение') : t('My location', 'Моё местоположение')}
        </button>}
      {!real && <p>{t('Click the map or drag the marker.', 'Нажмите на карту или перетащите метку.')}</p>}
    </div>
    {status === 'failed' && <p class="warning" role="alert">{real ? t('Location unavailable.', 'Местоположение недоступно.') : t(
      'Location unavailable. You can still move the example point.',
      'Местоположение недоступно. Вы можете перемещать метку вручную.')}</p>}
    {status === 'located' && <p role="status">{real && point?.accuracy !== undefined
      ? t('Reported accuracy', 'Точность по данным браузера') + ' ' + distance(point.accuracy)
      : t('Showing your location in this preview only.',
      'Ваше местоположение показано только на этой карте.')}</p>}
    {point && <Suspense fallback={<p>{t('Loading map…', 'Загрузка карты…')}</p>}>
      <LocationMap point={point} radius={radius ?? point.accuracy ?? 0} onPick={real ? undefined : next => {
        setPoint(next);
        setStatus(current => current === 'pending' ? current : undefined);
      }} />
    </Suspense>}
  </>;
}

export function LevelSettings({ profile }: { profile: Profile }) {
  const [draft, setDraft] = useState(String(profile.radius));
  const [open, setOpen] = useState(false);
  const radius = Number(draft);
  const accuracy = accuracyRadius(radius);
  const valid = radius > 0 && Number.isFinite(accuracy);

  if (profile.kind === 'real') return <section class="editor-section">
    <div><h2><Crosshair size={19}/>{t('Device location', 'Местоположение устройства')}</h2></div>
    <div class="editor-controls">
      <p id="preview-notice">{t('One reading, used only for this preview. OpenFreeMap sees your IP and the area you view.',
        'Координаты запрашиваются один раз и не сохраняются. OpenFreeMap видит ваш IP и область просмотра.')}</p>
      <LevelPreview />
    </div>
  </section>;

  return <section class="editor-section">
    <div>
      <h2><Radar size={19} />{t('Location privacy', 'Защита координат')}</h2>
      <p>{t('Sites need location permission. The radius controls random displacement, not a maximum distance. Set the cache to 0 to disable reuse.',
        'Сайту нужен доступ к геолокации. Радиус задаёт силу смещения. Точка может оказаться дальше. Чтобы отключить кеш, укажите 0 минут.')}</p>
    </div>
    <div class="editor-controls">
      <div class="editor-fields">
        <label>{t('Radius (m)', 'Радиус (м)')}
          <input type="number" step="any" min="0" required name="radius" value={draft}
            onInput={event => setDraft(event.currentTarget.value)} />
        </label>
        <label>{t('Cache (minutes)', 'Кеш (минуты)')}
          <input type="number" step="any" min="0" required name="minutes" defaultValue={profile.minutes} />
        </label>
      </div>
      {valid ? <div class="level-legend" aria-live="polite">
        <span>{t('Protection radius', 'Радиус защиты')} <strong>{distance(radius)}</strong></span>
        <span>{t('95% of shifts within', '95% смещений в пределах')} <strong>{distance(accuracy)}</strong></span>
      </div> : <p class="warning" role="alert">{t('Enter a positive radius.', 'Укажите радиус больше нуля.')}</p>}
      <button type="button" class="level-toggle" aria-expanded={open} aria-describedby="preview-notice"
        onClick={() => setOpen(!open)}>
        <MapIcon size={16} />{open ? t('Hide preview', 'Скрыть карту') : t('Show preview', 'Показать на карте')}
      </button>
      <p id="preview-notice">{t('OpenFreeMap sees your IP and the area you view. My location uses one reading for this preview only.',
        'OpenFreeMap видит ваш IP и область просмотра. Кнопка «Моё местоположение» запрашивает координаты один раз, только для этой карты.')}</p>
      {open && <LevelPreview radius={valid ? radius : 0} />}
    </div>
  </section>;
}
