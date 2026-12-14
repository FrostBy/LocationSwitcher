import { useEffect, useRef, useState } from 'preact/hooks';
import { type GeoJSONSource, LngLatBounds, Map, Marker, NavigationControl, setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { type Point, validPoint } from './point';
import { language, t } from '../i18n';
import { accuracyRadius, destination } from '../noise';

setWorkerUrl(workerUrl);

const roadShields = new Set(['highway-shield-non-us', 'highway-shield-us-interstate', 'road_shield_us']);

function installMissingMarker(map: Map) {
  const canvas = new OffscreenCanvas(24, 24);
  const ctx = canvas.getContext('2d')!;
  ctx.arc(12, 12, 8, 0, 2 * Math.PI);
  ctx.fillStyle = '#465d72';
  ctx.fill();
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 3;
  ctx.stroke();
  const marker = ctx.getImageData(0, 0, 24, 24);
  map.setMissingStyleImageResolver(id => {
    if (!map.hasImage(id)) map.addImage(id, marker, { pixelRatio: 2 });
  });
}

function addHouseNumbers(map: Map) {
  const style = map.getStyle();
  if (!style.sources.openmaptiles) return;
  map.addLayer({
    id: 'location-house-numbers',
    type: 'symbol',
    source: 'openmaptiles',
    'source-layer': 'housenumber',
    minzoom: 16,
    layout: {
      'text-field': ['get', 'housenumber'],
      'text-font': ['Noto Sans Bold'],
      'text-size': 14,
      'text-offset': [0, 0.65],
    },
    paint: {
      'text-color': '#18233e',
      'text-halo-color': '#ffffff',
      'text-halo-width': 2,
    },
  });
}

function previewCircles(map: Map, point: Point, radius: number, device: boolean) {
  const bounds = new LngLatBounds();
  const distances = device ? [radius] : [accuracyRadius(radius), radius];
  const features = radius ? distances.map((distance, index) => {
    const ring = Array.from({ length: 96 }, (_, i) => {
      const { latitude, longitude } = destination(point.lat, point.lng, distance, -2 * Math.PI * i / 96);
      // Keep polygons that cross the antimeridian in the same world as their marker.
      const lng = longitude + 360 * Math.round((point.lng - longitude) / 360);
      bounds.extend([lng, latitude]);
      return [lng, latitude];
    });
    ring.push(ring[0]!);
    return {
      type: 'Feature' as const,
      properties: { color: index ? '#d51c36' : '#1263d8' },
      geometry: { type: 'Polygon' as const, coordinates: [ring] },
    };
  }) : [];
  const data = { type: 'FeatureCollection' as const, features };
  const source = map.getSource<GeoJSONSource>('privacy-radii');
  if (source) {
    void source.setData(data);
  } else {
    map.addSource('privacy-radii', { type: 'geojson', data });
    map.addLayer({
      id: 'privacy-fill', type: 'fill', source: 'privacy-radii',
      paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.15 },
    });
    map.addLayer({
      id: 'privacy-outline', type: 'line', source: 'privacy-radii',
      paint: { 'line-color': ['get', 'color'], 'line-width': 2.5 },
    });
  }
  if (radius) map.fitBounds(bounds, { padding: 38, duration: 0 });
}

export default function LocationMap({ point, address, radius, onPick }: {
  point: Point;
  address?: string;
  radius?: number;
  onPick?: (point: Point) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const view = useRef<{ map: Map; marker: Marker; ready: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  const lang = language();

  useEffect(() => {
    let map: Map | undefined;
    try {
      if (radius !== undefined) container.current?.scrollIntoView({ block: 'center' });
      map = new Map({
        container: container.current!,
        style: 'https://tiles.openfreemap.org/styles/liberty',
        transformStyle: (_, style) => {
          for (const layer of style.layers) {
            if (layer.type !== 'symbol' || !roadShields.has(layer.id)) continue;
            const filter = layer.filter;
            if (!Array.isArray(filter) || filter[0] !== 'all') continue;
            // Liberty compares ref_length with a number even on roads without a reference.
            const comparison = filter[1];
            if (Array.isArray(comparison) && comparison[0] === '<=' && Array.isArray(comparison[1]) &&
                comparison[1][0] === 'get' && comparison[1][1] === 'ref_length') {
              filter.splice(1, 0, ['==', ['typeof', ['get', 'ref_length']], 'number']);
            }
          }
          return style;
        },
        locale: {
          'Map.Title': t('Map', 'Карта'),
          'Marker.Title': t('Map marker', 'Метка на карте'),
          'NavigationControl.ZoomIn': t('Zoom in', 'Приблизить'),
          'NavigationControl.ZoomOut': t('Zoom out', 'Отдалить'),
          'AttributionControl.ToggleAttribution': t('Toggle attribution', 'Показать или скрыть источники карты'),
          'AttributionControl.MapFeedback': t('Map feedback', 'Отзыв о карте'),
        },
        center: validPoint(point) ? point : [0, 0],
        zoom: radius !== undefined ? 12 : validPoint(point) ? 18 : 1,
        attributionControl: { compact: false },
      });
      installMissingMarker(map);
      map.on('error', () => setFailed(true));
      map.once('load', event => {
        if (view.current) view.current.ready = true;
        addHouseNumbers(event.target);
      });
      map.addControl(new NavigationControl({ showCompass: false }));
      const marker = new Marker({ draggable: !!onPick, color: '#ae1648', anchor: 'bottom', offset: [0, 0] });
      if (onPick) {
        map.on('click', event => onPick(event.lngLat.wrap()));
        marker.on('dragend', () => onPick(marker.getLngLat().wrap()));
      }
      view.current = { map, marker, ready: false };
    } catch {
      setFailed(true);
    }
    return () => {
      view.current = null;
      map?.remove();
    };
  }, [lang]);

  useEffect(() => {
    if (!view.current) return;
    const { map, marker } = view.current;
    if (!validPoint(point)) {
      marker.remove();
      return;
    }
    marker.setLngLat(point).addTo(map);
    if (radius !== undefined) {
      const update = () => previewCircles(map, point, radius, !onPick);
      if (view.current.ready) update();
      else map.once('load', update);
      return () => { map.off('load', update); };
    }
    map.jumpTo({ center: point, zoom: address ? Math.max(map.getZoom(), 18) : map.getZoom() });
  }, [point.lat, point.lng, address, radius, lang]);

  return <>
    <div class="location-map" ref={container} />
    {failed && <div role="alert">{!onPick ? t('Map unavailable or incomplete.', 'Карта недоступна или загрузилась не полностью.') : radius !== undefined
      ? t('Map unavailable or incomplete. You can still edit the level.', 'Карта недоступна или загрузилась не полностью. Уровень можно изменить вручную.')
      : t('Map unavailable or incomplete. You can still enter coordinates.',
        'Карта недоступна или загрузилась не полностью. Координаты можно ввести вручную.')}</div>}
  </>;
}
