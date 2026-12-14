export function installRegion({ languages, locale, timeZone }: {
  languages?: string[];
  locale?: string;
  timeZone?: string;
}): void {
  if (languages?.length) {
    const list = Object.freeze([...languages]);
    Object.defineProperties(Object.getPrototypeOf(navigator), {
      language: { configurable: true, enumerable: true, get: () => list[0] },
      languages: { configurable: true, enumerable: true, get: () => list },
    });
  }
  if (!locale && !timeZone) return;

  const NativeDate = Date;
  const Formatter = Intl.DateTimeFormat;
  function defaults(args: unknown[], date: boolean, start = 0) {
    const locales = args[start];
    if (locale && (locales === undefined || (Array.isArray(locales) && !locales.length))) {
      args[start] = locale;
    }
    if (date && timeZone) {
      const options = args[start + 1] as Intl.DateTimeFormatOptions | undefined;
      if (options !== null && options?.timeZone === undefined) {
        args[start + 1] = Object.create(Object(options), { timeZone: { value: timeZone } });
      }
    }
    return args;
  }

  for (const key of ['DateTimeFormat', 'NumberFormat', 'Collator', 'PluralRules',
    'RelativeTimeFormat', 'ListFormat', 'DisplayNames', 'Segmenter', 'DurationFormat']) {
    const original = Reflect.get(Intl, key);
    const date = key === 'DateTimeFormat';
    if (!original || (!locale && !date)) continue;
    const replacement = new Proxy(original, {
      apply: (target, receiver, args) => Reflect.apply(target, receiver, defaults(args, date)),
      construct: (target, args, ctor) => Reflect.construct(target, defaults(args, date), ctor),
    });
    Reflect.set(Intl, key, replacement);
    original.prototype.constructor = replacement;
  }

  function localize(proto: object, key: string, start = 0) {
    const date = proto === NativeDate.prototype;
    if (!locale && !date) return;
    Reflect.set(proto, key, new Proxy(Reflect.get(proto, key), {
      apply: (target, receiver, args) => Reflect.apply(target, receiver, defaults(args, date, start)),
    }));
  }
  for (const method of ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString']) {
    localize(NativeDate.prototype, method);
  }
  localize(Number.prototype, 'toLocaleString');
  localize(BigInt.prototype, 'toLocaleString');
  localize(String.prototype, 'localeCompare', 1);
  localize(String.prototype, 'toLocaleLowerCase');
  localize(String.prototype, 'toLocaleUpperCase');
  if (!timeZone) return;

  const now = globalThis.Temporal?.Now;
  if (now) {
    now.timeZoneId = () => timeZone;
    for (const key of ['zonedDateTimeISO', 'plainDateTimeISO', 'plainDateISO', 'plainTimeISO'] as const) {
      const method = now[key];
      if (typeof method !== 'function') continue;
      Reflect.set(now, key, new Proxy(method, {
        apply(target, receiver, args) {
          if (args[0] === undefined) args[0] = timeZone;
          return Reflect.apply(target, receiver, args);
        },
      }));
    }
  }

  const offsets = new Formatter('en-US', { timeZone, timeZoneName: 'longOffset' });
  const names = new Formatter('en-US', { timeZone, timeZoneName: 'long' });
  function zoneName(format: Intl.DateTimeFormat, instant: number) {
    return format.formatToParts(instant).find(part => part.type === 'timeZoneName')!.value;
  }

  function offset(instant: number) {
    if (!Number.isFinite(instant)) return NaN;
    const name = zoneName(offsets, instant);
    if (name === 'GMT') return 0;
    const [hours = 0, minutes = 0, seconds = 0] = name.slice(4).split(':').map(Number);
    return ((hours * 60 + minutes) * 60 + seconds) * (name[3] === '-' ? -1000 : 1000);
  }

  // UTC methods on this temporary date handle calendar arithmetic without the system zone.
  function wallDate(date: Date) {
    const instant = NativeDate.prototype.getTime.call(date);
    return new NativeDate(instant + offset(instant));
  }

  function instantFor(wall: number) {
    if (!Number.isFinite(wall)) return NaN;
    // Date chooses the first occurrence of a repeated hour and advances across a gap.
    const before = offset(wall - 86400000);
    const first = wall - before;
    const actual = offset(first);
    if (actual === before) return first;
    const second = wall - actual;
    return offset(second) === actual ? second : first;
  }

  const parse = NativeDate.parse;
  NativeDate.parse = (input: string) => {
    const value = `${input}`.trim();
    // Date-only ISO strings and explicitly zoned timestamps are absolute.
    if (/^(?:\d{4}|[+-]\d{6})(?:-\d\d(?:-\d\d)?)?$/.test(value)
      || /[a-z]$|[+-]\d\d:?\d\d$|\)$/i.test(value)) return parse(value);
    const utc = parse(value + (/[Tt]\d\d:/.test(value) ? 'Z' : ' GMT'));
    return Number.isNaN(utc) ? parse(value) : instantFor(utc);
  };
  globalThis.Date = new Proxy(NativeDate, {
    apply: () => new NativeDate().toString(),
    construct(target, args, ctor) {
      if (args.length > 1) args = [instantFor(Reflect.apply(target.UTC, target, args))];
      else if (typeof args[0] === 'string') args = [target.parse(args[0])];
      return Reflect.construct(target, args, ctor);
    },
  });
  NativeDate.prototype.constructor = Date;

  const proto = NativeDate.prototype;
  for (const part of ['FullYear', 'Month', 'Date', 'Day', 'Hours', 'Minutes', 'Seconds', 'Milliseconds']) {
    const get = Reflect.get(proto, 'getUTC' + part);
    Reflect.set(proto, 'get' + part, function (this: Date) {
      return get.call(wallDate(this));
    });
    if (part === 'Day') continue;
    const set = Reflect.get(proto, 'setUTC' + part);
    Reflect.set(proto, 'set' + part, function (this: Date, ...args: number[]) {
      return proto.setTime.call(this, instantFor(set.apply(wallDate(this), args)));
    });
  }
  Reflect.set(proto, 'getYear', function (this: Date) {
    return this.getFullYear() - 1900;
  });
  Reflect.set(proto, 'setYear', function (this: Date, year: number) {
    year = Math.trunc(year);
    return this.setFullYear(year >= 0 && year <= 99 ? year + 1900 : year);
  });
  proto.getTimezoneOffset = function () {
    return Math.trunc(offset(proto.getTime.call(this)) / -60000) + 0;
  };
  proto.toDateString = function () {
    const local = wallDate(this);
    if (Number.isNaN(local.getTime())) return 'Invalid Date';
    const [day, date, month] = local.toUTCString().split(' ');
    const year = local.getUTCFullYear();
    return `${day!.slice(0, 3)} ${month} ${date} ${year < 0 ? '-' : ''}${String(Math.abs(year)).padStart(4, '0')}`;
  };
  proto.toTimeString = function () {
    const instant = proto.getTime.call(this);
    if (Number.isNaN(instant)) return 'Invalid Date';
    const zone = zoneName(offsets, instant).replace(':', '').slice(0, 8);
    return `${wallDate(this).toISOString().slice(-13, -5)} ${zone === 'GMT' ? 'GMT+0000' : zone} (${zoneName(names, instant)})`;
  };
  proto.toString = function () {
    if (Number.isNaN(proto.getTime.call(this))) return 'Invalid Date';
    return `${proto.toDateString.call(this)} ${proto.toTimeString.call(this)}`;
  };
}
