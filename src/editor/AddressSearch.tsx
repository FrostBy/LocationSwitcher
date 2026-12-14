import { useState } from 'preact/hooks';
import { MapIcon, Search } from 'lucide-preact';
import { type Point, validPoint } from './point';
import { t } from '../i18n';

interface Place extends Point {
  label: string;
  country?: string;
}

interface Feature {
  geometry: { coordinates: [number, number] };
  properties: Record<string, unknown>;
}

function readPlace({ geometry, properties }: Feature): Place {
  const [lng, lat] = geometry.coordinates;
  const { name, housenumber, street, city, state, country, countrycode } = properties;
  const parts = [name, housenumber, street, city, state, country]
    .filter(part => typeof part === 'string' && part.trim());
  return {
    lat, lng, label: [...new Set(parts)].join(', '),
    country: typeof countrycode === 'string' && /^[a-z]{2}$/i.test(countrycode)
      ? countrycode.toUpperCase() : undefined,
  };
}

export function AddressSearch({ onPick, mapOpen, onToggleMap }: {
  onPick: (place: Place) => void;
  mapOpen: boolean;
  onToggleMap: () => void;
}) {
  const [query, setQuery] = useState('');
  const [places, setPlaces] = useState<Place[]>([]);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<'empty' | 'failed' | ''>('');

  async function search() {
    if (pending || !query.trim()) return;
    setPending(true);
    setPlaces([]);
    setMessage('');
    try {
      const params = new URLSearchParams({ q: query.trim(), limit: '5' });
      const response = await fetch('https://photon.komoot.io/api/?' + params, {
        credentials: 'omit', signal: AbortSignal.timeout(10000), redirect: 'error',
      });
      if (!response.ok) throw new Error();
      const data: { features: Feature[] } = await response.json();
      const matches = data.features.slice(0, 5).map(readPlace)
        .filter(place => validPoint(place) && place.label);
      setPlaces(matches);
      if (!matches.length) setMessage('empty');
    } catch {
      setMessage('failed');
    } finally {
      setPending(false);
    }
  }

  return <>
    <div class="address-search">
      <input type="search" aria-label={t('Address', 'Адрес')} aria-describedby="provider-notice"
        placeholder={t('City or address', 'Город или адрес')} value={query}
        disabled={pending} onInput={event => {
          setQuery(event.currentTarget.value);
          setPlaces([]);
          setMessage('');
        }} onKeyDown={event => {
          if (event.key === 'Enter' && !event.isComposing) {
            event.preventDefault();
            void search();
          }
        }} />
      <button type="button" disabled={pending || !query.trim()} onClick={search} aria-describedby="provider-notice">
        <Search size={16} /> {pending ? t('Searching…', 'Поиск…') : t('Search', 'Найти')}
      </button>
      <button type="button" onClick={onToggleMap} aria-expanded={mapOpen} aria-describedby="provider-notice">
        <MapIcon size={16} /> {mapOpen ? t('Hide map', 'Скрыть карту') : t('Open map', 'Открыть карту')}
      </button>
    </div>
    {message && <div role="status">{message === 'empty'
      ? t('No matching places found.', 'Ничего не найдено.')
      : t('Search unavailable. You can still enter coordinates.', 'Поиск недоступен. Координаты можно ввести вручную.')}</div>}
    {places.length > 0 && <div class="place-results">
      {places.map(place => <button type="button" onClick={() => {
        onPick(place);
        setPlaces([]);
        setQuery('');
      }}>{place.label}</button>)}
    </div>}
  </>;
}
