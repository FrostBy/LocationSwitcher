import type { Profile } from './model.ts';

const radians = Math.PI / 180;

// 95th percentile of the added displacement, excluding sensor uncertainty.
export function accuracyRadius(radius: number) {
  return 4.743864518 * (radius / Math.log(3));
}

export function perturb(latitude: number, longitude: number, radius: number) {
  if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
      !Number.isFinite(longitude) || Math.abs(longitude) > 180 ||
      !Number.isFinite(radius) || radius <= 0) throw new RangeError('Invalid noise parameters.');

  const random = crypto.getRandomValues(new Uint32Array(3));
  const uniform = (i: number) => (random[i]! + 0.5) / 2 ** 32;
  // Planar Laplace with epsilon = ln(3) / radius. Distance is Gamma(2, 1/epsilon).
  const scale = radius / Math.log(3);
  const distance = -Math.log(uniform(0) * uniform(1)) * scale;
  const bearing = 2 * Math.PI * uniform(2);
  const accuracy = accuracyRadius(radius);
  if (!Number.isFinite(accuracy)) throw new RangeError('Invalid displacement.');
  const point = destination(latitude, longitude, distance, bearing);
  if (point.latitude === latitude && point.longitude === longitude) {
    throw new RangeError('Displacement below coordinate precision.');
  }
  return { ...point, accuracy };
}

export function destination(latitude: number, longitude: number, distance: number, bearing: number) {
  // Resolve the tangent-plane direction on a sphere, including at the poles.
  const arc = distance / 6_371_008.8;
  if (!Number.isFinite(arc)) throw new RangeError('Invalid displacement.');
  const north = Math.cos(bearing) * Math.sin(arc);
  const east = Math.sin(bearing) * Math.sin(arc);
  const up = Math.cos(arc);
  const sin = Math.sin(latitude * radians);
  const cos = Math.cos(latitude * radians);
  const x = cos * up - sin * north;
  const z = sin * up + cos * north;
  return {
    latitude: Math.atan2(z, Math.hypot(x, east)) / radians,
    longitude: (longitude + Math.atan2(east, x) / radians + 540) % 360 - 180,
  };
}

type Position = ReturnType<typeof perturb>;
type Entry = { radius: number; minutes: number; expires: number; position: Position };
const prefix = 'noise:';
const pending = new Map<string, Promise<Position>>();
let barrier = Promise.resolve();

// The worker calls this only after a successful native position request.
export async function cachedPosition(origin: string, profile: Profile, latitude: number, longitude: number) {
  const { kind, radius, minutes } = profile;
  if (!['low', 'medium', 'high'].includes(kind) || radius === undefined || !Number.isFinite(radius) ||
      radius <= 0 || minutes === undefined ||
      !Number.isFinite(minutes) || minutes < 0) throw new RangeError('Invalid protection level.');
  const key = prefix + kind + ':' + origin;
  const request = JSON.stringify([key, radius, minutes]);
  const active = pending.get(request);
  if (active) return active;

  const result = barrier.then(async () => {
    const storage = chrome.storage.session;
    const entry = (await storage.get(key))[key] as Entry | undefined;
    if (entry?.minutes === minutes && entry.radius === radius && entry.expires > Date.now()) {
      return entry.position;
    }
    const position = perturb(latitude, longitude, radius);
    if (minutes > 0) {
      await storage.set({ [key]: { radius, minutes, expires: Date.now() + minutes * 60_000, position } });
    } else if (entry) {
      await storage.remove(key);
    }
    return position;
  });
  pending.set(request, result);
  try {
    return await result;
  } finally {
    if (pending.get(request) === result) pending.delete(request);
  }
}

export async function resetCache(): Promise<void> {
  // Drain writes before removal and hold later requests until removal completes.
  const writes = Promise.allSettled([barrier, ...pending.values()]);
  pending.clear();
  barrier = writes.then(async () => {
    const storage = chrome.storage.session;
    const keys = (await storage.getKeys()).filter(key => key.startsWith(prefix));
    if (keys.length) await storage.remove(keys);
  });
  return barrier;
}
