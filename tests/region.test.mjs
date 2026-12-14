import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installRegion } from '../src/region.ts';

const NativeDate = Date;
const NativeFormatter = Intl.DateTimeFormat;
const zone = 'America/New_York';
const winter = new Date('2024-01-01T02:03:04.005Z');
const summer = new Date('2024-07-01T02:03:04.005Z');
const winterDisplay = winter.toLocaleString('de-DE', { timeZone: zone });
const explicitDisplay = winter.toLocaleString('ja-JP', { timeZone: 'UTC' });

const nativeNow = Object.getOwnPropertyDescriptors(Temporal.Now);
installRegion({ languages: ['es-MX', 'es'] });
const languageNow = Object.getOwnPropertyDescriptors(Temporal.Now);
const languageDate = Date;
const languageFormatter = Intl.DateTimeFormat;
installRegion({ locale: 'de-DE', timeZone: zone });

test('language preferences do not change default regional formatting', () => {
  for (const key of Object.keys(nativeNow)) assert.equal(languageNow[key].value, nativeNow[key].value);
  assert.equal(navigator.language, 'es-MX');
  assert.deepEqual(navigator.languages, ['es-MX', 'es']);
  assert.ok(Object.isFrozen(navigator.languages));
  assert.equal(languageDate, NativeDate);
  assert.equal(languageFormatter, NativeFormatter);
});

test('Temporal uses the profile only as a default and keeps absolute time native', () => {
  const now = Temporal.Now;
  assert.equal(now.instant, nativeNow.instant.value);
  assert.equal(now.timeZoneId(), zone);
  assert.equal(now.zonedDateTimeISO().timeZoneId, zone);
  assert.equal(now.zonedDateTimeISO(undefined).timeZoneId, zone);
  assert.equal(now.zonedDateTimeISO('UTC').timeZoneId, 'UTC');
  for (const [name, part] of [
    ['plainDateTimeISO', 'toPlainDateTime'], ['plainDateISO', 'toPlainDate'], ['plainTimeISO', 'toPlainTime'],
  ]) {
    for (const requested of [undefined, 'UTC']) {
      const expected = requested ?? zone;
      const before = now.instant().toZonedDateTimeISO(expected)[part]();
      const actual = now[name](requested);
      const after = now.instant().toZonedDateTimeISO(expected)[part]();
      const compare = actual.constructor.compare;
      assert.ok(compare(before, actual) <= 0 && compare(actual, after) <= 0, name);
    }
    assert.throws(() => now[name]('Invalid/Zone'), RangeError);
  }
});

test('regional defaults respect explicit locale and time zone options', () => {
  assert.equal(navigator.language, 'es-MX');
  assert.equal(Intl.DateTimeFormat().resolvedOptions().timeZone, zone);
  assert.equal(new Intl.NumberFormat().resolvedOptions().locale, 'de-DE');
  assert.equal(new Intl.Collator([]).resolvedOptions().locale, 'de');
  assert.equal((1234.5).toLocaleString(), '1.234,5');
  assert.equal((1234.5).toLocaleString('en-US'), '1,234.5');
  assert.equal(winter.toLocaleString(), winterDisplay);
  assert.equal(winter.toLocaleString('ja-JP', { timeZone: 'UTC' }), explicitDisplay);
  const options = Object.freeze({ timeZone: 'UTC', hour: 'numeric' });
  assert.equal(new Intl.DateTimeFormat(undefined, options).format(winter),
    new NativeFormatter('de-DE', options).format(winter));
  assert.equal(new Intl.DateTimeFormat('fr-FR').resolvedOptions().locale, 'fr-FR');
});

test('local dates use seasonal offsets and preserve UTC instants', () => {
  assert.equal(winter.getTimezoneOffset(), 300);
  assert.equal(summer.getTimezoneOffset(), 240);
  assert.equal(winter.getHours(), 21);
  assert.equal(summer.getHours(), 22);
  assert.equal(winter.getDay(), 0);
  assert.equal(winter.getMilliseconds(), 5);
  assert.equal(winter.toDateString(), 'Sun Dec 31 2023');
  assert.match(winter.toString(), /^Sun Dec 31 2023 21:03:04 GMT-0500 /);
  assert.match(Date(), /GMT-0[45]00 /);
  assert.equal(winter.getUTCHours(), 2);
  assert.equal(winter.toISOString(), '2024-01-01T02:03:04.005Z');
  assert.equal(+new Date(winter), +winter);
  assert.equal(Date.parse('2024-01-01'), Date.UTC(2024, 0, 1));
  assert.equal(Date.parse('2024-01-01T03:00:00+03:00'), Date.UTC(2024, 0, 1));
  assert.equal(new Date(NaN).toString(), 'Invalid Date');
  assert.ok(Number.isNaN(new Date(NaN).getTimezoneOffset()));
});

test('wall-clock parsing, construction and setters handle gaps and repeated hours', () => {
  assert.equal(Date.parse('2024-03-10T02:30'), Date.UTC(2024, 2, 10, 7, 30));
  assert.equal(+new Date('2024-11-03T01:30'), Date.UTC(2024, 10, 3, 5, 30));
  const date = new Date(2024, 2, 9, 12, 15, 20, 33);
  assert.equal(+date, Date.UTC(2024, 2, 9, 17, 15, 20, 33));
  assert.equal(date.setDate(10), Date.UTC(2024, 2, 10, 16, 15, 20, 33));
  assert.equal(date.setHours(2), Date.UTC(2024, 2, 10, 7, 15, 20, 33));
  assert.equal(date.getHours(), 3);
  assert.equal(date.setUTCHours(10), Date.UTC(2024, 2, 10, 10, 15, 20, 33));
});
