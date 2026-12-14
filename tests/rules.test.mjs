import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assign, conflicts, deleteProfile, initialConfig, normalizeKey, resolve, searchKeys,
  validateConfig, validateProfile, upgradeExceptions,
} from '../src/rules.ts';

function fixture() {
  const c = initialConfig();
  for (const id of ['Berlin', 'Poland', 'Warsaw', 'London']) {
    c.profiles.push({ id, name: id, kind: 'fixed', latitude: 12, longitude: -34 });
  }
  return c;
}

test('Real first use, stable references after edits and serialization, protected deletion', () => {
  let c = fixture();
  assert.equal(resolve(c, 'a.test').profile.id, 'real');
  assert.deepEqual(c.profiles.slice(1, 4).map(p => [p.radius, p.minutes]), [[200, 10], [500, 30], [2000, 60]]);
  c.defaultId = 'Berlin';
  c = assign(c, ['a.test'], 'London');
  c.profiles.find(p => p.id === 'London').name = 'Renamed';
  c = JSON.parse(JSON.stringify(c));
  validateConfig(c);
  assert.equal(resolve(c, 'a.test').profile.name, 'Renamed');
  assert.equal(resolve(c, 'b.test').profile.id, 'Berlin');
  c.rules['a.test'].enabled = false;
  const before = structuredClone(c);
  for (const id of ['Berlin', 'London', 'real']) assert.throws(() => deleteProfile(c, id));
  assert.deepEqual(c, before);
  assert.equal(deleteProfile(c, 'Warsaw').profiles.some(p => p.id === 'Warsaw'), false);
  assert.throws(() => validateConfig({ ...c, defaultId: 'missing' }));
  assert.throws(() => validateConfig({ ...c, profiles: [...c.profiles, c.profiles[0]] }));
  assert.throws(() => validateConfig({ ...c, mode: 'both' }));
  c.rules['a.test'].profileId = 'missing';
  assert.throws(() => validateConfig(c));
});

test('profile validation rejects invalid coordinates, noise, languages, locale and zone', () => {
  const point = fixture().profiles.at(-1);
  validateProfile({ ...point, latitude: -90, longitude: 180, languages: ['en', 'de'], locale: 'de-DE', timeZone: 'Europe/Berlin' });
  for (const edit of [
    { latitude: NaN }, { longitude: Infinity }, { latitude: -91 }, { longitude: 181 },
    { name: ' ' }, { languages: ['en', 'EN'] }, { languages: ['en\r\nX: y'] },
    { locale: '!' }, { timeZone: 'Invalid/Zone' }, { paranoid: 'false' },
  ]) assert.throws(() => validateProfile({ ...point, ...edit }));
  const low = initialConfig().profiles[1];
  for (const edit of [{ radius: 0 }, { radius: Infinity }, { minutes: -1 }, { minutes: NaN }]) {
    assert.throws(() => validateProfile({ ...low, ...edit }));
  }
});

test('normalization distinguishes exact hosts, zones, IPs and invalid patterns', () => {
  for (const key of ['com', '.COM', '*.com.']) assert.equal(normalizeKey(key), '*.com');
  assert.equal(normalizeKey(' *.BÜCHER.test. '), '*.xn--bcher-kva.test');
  for (const host of ['localhost', '127.0.0.1', '[::1]']) {
    assert.equal(normalizeKey(host), host);
    assert.equal(resolve(assign(fixture(), [host], 'low'), host).profile.id, 'low');
  }
  for (const key of ['', '.', '*', '*.*.com', '.example.com', 'a..b', 'a.com/path',
    'https://a.com', 'a.com:8080', 'a@b.com', 'a.com?', 'a.com#x', 'a b', '*.127.0.0.1']) {
    assert.throws(() => normalizeKey(key), key);
  }
});

test('exact, longest wildcard, zone, default and inheritance after disabling or resetting', () => {
  let c = fixture();
  for (const [key, owner] of Object.entries({
    '*.com': 'Warsaw', '*.net': 'London', 'google.com': 'Berlin', '*.google.com': 'Poland',
    '*.maps.google.com': 'high', 'api.maps.google.com': 'low',
  })) c = assign(c, [key], owner);
  for (const [host, id] of Object.entries({
    'google.com': 'Berlin', 'mail.google.com': 'Poland', 'maps.google.com': 'Poland',
    'tiles.maps.google.com': 'high', 'api.maps.google.com': 'low', 'notgoogle.com': 'Warsaw',
    'example.net': 'London', 'example.org': 'real', 'https://GOOGLE.COM.:8080/path': 'Berlin',
  })) assert.equal(resolve(c, host).profile.id, id, host);
  const host = 'api.maps.google.com';
  c.rules[host].enabled = false;
  assert.equal(resolve(c, host).profile.id, 'real');
  c.rules[host].enabled = true;
  assert.equal(resolve(c, host).profile.id, 'low');
  c = assign(c, [host], 'real', true);
  assert.equal(resolve(c, host).rule, host);
  delete c.lists.except[host];
  delete c.rules[host];
  assert.equal(resolve(c, host).rule, '*.maps.google.com');
});

test('www inherits exact membership and profile independently before wildcards', () => {
  let c = assign(fixture(), ['example.test'], 'Berlin');
  for (const mode of ['only', 'except']) {
    c.mode = mode;
    c.lists[mode]['example.test'] = mode === 'only' ? true : { enabled: true };
    const alias = resolve(c, 'https://WWW.Example.test.:8080/path');
    assert.equal(alias.covered, true);
    assert.equal(alias.listKey, 'example.test');
    assert.equal(alias.rule, 'example.test');
    assert.equal(alias.profile.id, 'Berlin');
    for (const host of ['mail.example.test', 'www2.example.test', 'a.www.example.test', 'www.www.example.test']) {
      assert.equal(resolve(c, host).covered, mode === 'except');
      assert.equal(resolve(c, host).profile.id, 'real');
    }
    assert.deepEqual(Object.keys(c.lists[mode]), ['example.test']);
    c.lists[mode]['www.example.test'] = mode === 'only' ? false : { enabled: false };
    assert.equal(resolve(c, 'www.example.test').covered, mode === 'except');
    assert.equal(resolve(c, 'www.example.test').profile.id, mode === 'only' ? 'Berlin' : 'real');
    assert.equal(resolve(c, 'example.test').covered, true);
    delete c.lists[mode]['www.example.test'];
  }
  assert.deepEqual(Object.keys(c.rules), ['example.test']);
  c = assign(c, ['*.example.test'], 'Poland');
  assert.equal(resolve(c, 'www.example.test').profile.id, 'Berlin');
  assert.equal(resolve(c, 'mail.example.test').profile.id, 'Poland');
  c = assign(c, ['www.example.test'], 'London');
  assert.equal(resolve(c, 'www.example.test').profile.id, 'London');
  assert.equal(resolve(c, 'example.test').profile.id, 'Berlin');
  c.rules['www.example.test'].enabled = false;
  delete c.lists.except['www.example.test'];
  assert.equal(resolve(c, 'www.example.test').profile.id, 'Berlin');
});

test('coverage modes remain independent and bypass retains assignment details', () => {
  const c = assign(fixture(), ['google.com'], 'Berlin');
  const covered = () => ['a.test', 'b.test', 'c.test', 'google.com'].map(host => resolve(c, host).covered);
  assert.deepEqual(covered(), [true, true, true, true]);
  c.mode = 'only';
  assert.deepEqual(covered(), [false, false, false, false]);
  assert.equal(resolve(c, 'google.com').profile.id, 'Berlin');
  c.lists.except = { 'a.test': { enabled: true }, 'google.com': { enabled: true, native: true } };
  c.lists.only = { 'b.test': true, 'google.com': true };
  assert.deepEqual(covered(), [false, true, false, true]);
  c.lists.only['google.com'] = false;
  assert.equal(resolve(c, 'google.com').covered, false);
  c.mode = 'except';
  assert.deepEqual(covered(), [false, true, true, false]);
  c.lists.except['a.test'].enabled = false;
  assert.equal(resolve(c, 'a.test').covered, true);
  c.lists.except['*.test'] = { enabled: true };
  assert.equal(resolve(c, 'a.test').listKey, 'a.test');
  assert.equal(resolve(c, 'a.test').covered, true);
  assert.equal(resolve(c, 'b.test').covered, false);
  c.mode = 'only';
  c.lists.only = { '*.test': true, 'a.test': false };
  assert.equal(resolve(c, 'a.test').covered, false);
  assert.equal(resolve(c, 'b.test').covered, true);
  delete c.lists.only['a.test'];
  assert.equal(resolve(c, 'a.test').covered, true);
});

test('checked exceptions replace one default, otherwise it wins over shared assignments', () => {
  let c = fixture();
  c.defaultId = 'Poland';
  c = assign(c, ['google.com', '*.test'], 'Berlin');
  c = assign(c, ['youtube.com'], 'real');
  c = assign(c, ['example.test'], 'London');
  c.lists.except['example.test'].enabled = false;
  const effective = host => resolve(c, host).profile.id;
  assert.equal(effective('google.com'), 'Berlin');
  assert.equal(effective('www.google.com'), 'Berlin');
  assert.equal(effective('youtube.com'), 'real');
  assert.equal(effective('example.test'), 'Poland');
  assert.equal(effective('other.net'), 'Poland');
  c.defaultId = 'Warsaw';
  assert.equal(effective('example.test'), 'Warsaw');
  c.lists.except['example.test'].enabled = true;
  assert.equal(effective('example.test'), 'London');
  delete c.lists.except['example.test'];
  assert.equal(effective('example.test'), 'Berlin');
  delete c.lists.except['*.test'];
  assert.equal(effective('example.test'), 'Warsaw');
  c.mode = 'only';
  assert.equal(resolve(c, 'example.test').covered, false);
  c.lists.only['example.test'] = true;
  assert.equal(effective('example.test'), 'London');
});

test('upgrade 0.1.0 once without activating explicitly bypassed sites', () => {
  const c = assign(fixture(), ['a.test', 'b.test'], 'Berlin');
  c.lists = { except: { 'a.test': false, 'b.test': true, 'c.test': false }, only: { 'b.test': true } };
  const upgraded = upgradeExceptions(c);
  validateConfig(upgraded);
  assert.equal(resolve(upgraded, 'a.test').profile.id, 'Berlin');
  assert.equal(resolve(upgraded, 'a.test').active, true);
  assert.equal(resolve(upgraded, 'b.test').covered, false);
  assert.equal(resolve(upgraded, 'c.test').active, false);
  assert.deepEqual(upgraded.lists.only, { 'b.test': true });
  upgraded.lists.except['a.test'].enabled = false;
  assert.deepEqual(upgradeExceptions(structuredClone(upgraded)), upgraded);
});

test('bulk assignment is atomic, deduplicated and requires confirmation for each changed owner', () => {
  const c = assign(assign(fixture(), ['google.com'], 'Berlin'), ['*.google.com'], 'Poland');
  const before = structuredClone(c);
  const keys = ['other.com', 'GOOGLE.COM', 'google.com.'];
  assert.deepEqual(conflicts(c, keys, 'Warsaw'), ['google.com']);
  assert.throws(() => assign(c, keys, 'Warsaw'));
  assert.throws(() => assign(c, [...keys, 'bad/key'], 'Warsaw', true));
  assert.throws(() => assign(c, keys, 'missing', true));
  assert.deepEqual(c, before);
  const moved = assign(c, keys, 'Warsaw', true);
  assert.equal(moved.rules['google.com'].profileId, 'Warsaw');
  assert.equal(moved.rules['*.google.com'].profileId, 'Poland');
  assert.equal(Object.keys(moved.rules).length, 3);
  assert.deepEqual(assign(moved, keys, 'Warsaw'), moved);
});

test('anchored search works on stored keys separately from effective lookup', () => {
  const keys = ['*.com', 'google.com', '*.google.com', 'mail.google.com', 'api.maps.google.com', 'company.net'];
  for (const [filter, expected] of Object.entries({
    com: [0], 'google.com': [1], '*.google.com': [2, 3, 4], '*.com': [0, 1, 2, 3, 4],
    'com*': [5], '*google*': [1, 2, 3, 4], '*': [0, 1, 2, 3, 4, 5], 'g*gle.com': [1],
    '*[a-z]*': [], 'docs.google.com': [],
  })) assert.deepEqual(searchKeys(keys, filter), expected.map(i => keys[i]), filter);
  assert.equal(resolve(assign(fixture(), keys, 'low'), 'docs.google.com').rule, '*.google.com');
});
