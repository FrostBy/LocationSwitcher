import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accuracyRadius, cachedPosition, destination, perturb, resetCache } from '../src/noise.ts';

test('preview circles use runtime distances in meters at different latitudes', () => {
  for (const radius of [200, 500, 2000]) {
    const distance = accuracyRadius(radius);
    assert.equal(perturb(45, 0, radius).accuracy, distance);
    assert.ok(distance > radius);
    const point = destination(45, 0, distance, 0);
    assert.ok(Math.abs((point.latitude - 45) * Math.PI / 180 * 6371008.8 - distance) < 0.001);
    const east = destination(0, 0, radius, Math.PI / 2);
    assert.ok(Math.abs(east.longitude * Math.PI / 180 * 6371008.8 - radius) < 0.001);
  }
});

test('planar Laplace mean, 95% radius and uniform direction', () => {
  const count = 20_000;
  const radius = 500;
  let total = 0;
  let inside = 0;
  const quadrants = [0, 0, 0, 0];
  for (let i = 0; i < count; i++) {
    const { latitude, longitude, accuracy } = perturb(0, 0, radius);
    const distance = Math.hypot(latitude, longitude) * Math.PI / 180 * 6_371_008.8;
    total += distance;
    if (distance <= accuracy) inside++;
    quadrants[2 * Number(latitude > 0) + Number(longitude > 0)]++;
  }
  assert.ok(Math.abs(total / count / (2 * radius / Math.log(3)) - 1) < 0.04);
  assert.ok(Math.abs(inside / count - 0.95) < 0.012);
  assert.ok(quadrants.every(n => Math.abs(n / count - 0.25) < 0.025));
});

test('poles and antimeridian produce valid coordinates and invalid inputs fail closed', () => {
  for (const lat of [-90, 0, 90]) {
    const point = perturb(lat, 180, 2000);
    assert.ok(Math.abs(point.latitude) <= 90 && Math.abs(point.longitude) <= 180);
  }
  assert.throws(() => perturb(NaN, 0, 200));
  assert.throws(() => perturb(0, 0, 0));
  assert.throws(() => perturb(0, 0, Number.MIN_VALUE));
});

test('cache coalesces, expires, separates levels and origins, and resets only noise', async t => {
  const data = { unrelated: 'preserve' };
  let writes = 0;
  const session = {
    async get(key) { return { [key]: structuredClone(data[key]) }; },
    async set(items) { writes++; Object.assign(data, structuredClone(items)); },
    async getKeys() { return Object.keys(data); },
    async remove(keys) { for (const key of [keys].flat()) delete data[key]; },
  };
  globalThis.chrome = { storage: { session } };
  t.after(() => { delete globalThis.chrome; });
  let now = 100;
  t.mock.method(Date, 'now', () => now);
  const profile = { kind: 'low', radius: 200, minutes: 10 };
  const origin = 'https://example.test';
  const sample = (p = profile, site = origin) => cachedPosition(site, p, 12.3456789, 45.6789123);
  const [first, concurrent] = await Promise.all([sample(), sample()]);
  assert.deepEqual(first, concurrent);
  assert.deepEqual(first, await cachedPosition(origin, profile, 1, 2));
  assert.equal(writes, 1);
  assert.deepEqual(Object.values(data).find(value => value.position), {
    radius: 200, minutes: 10, expires: 600_100, position: first,
  });
  assert.notDeepEqual([first.latitude, first.longitude], [12.3456789, 45.6789123]);
  await sample(profile, 'https://other.test');
  await sample({ ...profile, kind: 'medium' });
  assert.equal(writes, 3);
  now += 600_000;
  await sample();
  await sample({ ...profile, radius: 400 });
  await sample({ ...profile, radius: 400, minutes: 5 });
  assert.equal(writes, 6);
  await sample({ ...profile, minutes: 0 });
  assert.equal(writes, 6);
  const writing = sample();
  await resetCache();
  await writing;
  assert.deepEqual(data, { unrelated: 'preserve' });
  await sample();
  assert.equal(writes, 8);
});
