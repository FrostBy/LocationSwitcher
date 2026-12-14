import type { Profile } from './model';

// Registered scripts take packaged files only. Chrome runs a repeated file just once per document.
const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789-_/+,|';
const copies = 16;

export function presetFiles() {
  return Array.from(alphabet).flatMap((character, i) =>
    Array.from({ length: copies }, (_, n) => ({
      relativeDest: `presets/${i}-${n}.js`,
      contents: `globalThis.__locationRegion = (globalThis.__locationRegion || '') + '${character}';`,
    })));
}

function regionCode(profile: Profile) {
  return [profile.languages?.join(','), profile.locale, profile.timeZone,
    profile.paranoid ? '1' : '0'].join('|');
}

export function regionChanged(next: Profile, previous?: Profile) {
  return !previous || regionCode(next) !== regionCode(previous);
}

export function presetScripts(profile: Profile) {
  const code = regionCode(profile).toLowerCase();
  const counts = new Map<string, number>();
  const files = Array.from(code, char => {
    const index = alphabet.indexOf(char);
    const n = counts.get(char) ?? 0;
    if (index < 0) throw new Error('Regional settings contain an unsupported character.');
    if (n >= copies) {
      throw new Error(`Regional settings can use each character at most ${copies} times, ignoring case. Remove a language or change the format or time zone.`);
    }
    counts.set(char, n + 1);
    return `presets/${index}-${n}.js`;
  });
  return [...files, 'regional.js'];
}
