import { useEffect, useState } from 'preact/hooks';
import type { Profile } from './model';
import { russianError } from './localize-error';

export type LanguagePreference = 'auto' | 'en' | 'ru';

function automatic() {
  return /^ru([-_]|$)/i.test(chrome.i18n.getUILanguage()) ? 'ru' : 'en';
}

let active = automatic();

export function language() {
  return active;
}

export function t(en: string, ru: string) {
  return active === 'ru' ? ru : en;
}

export function profileLabel(profile: Profile) {
  if (active !== 'ru' || profile.kind === 'fixed') return profile.name;
  return { real: 'Реальное местоположение', low: 'Низкий', medium: 'Средний', high: 'Высокий' }[profile.kind];
}

export function localizeError(message: string) {
  return active === 'ru' ? russianError(message) : message;
}

export function useLanguage(): [LanguagePreference, (next: LanguagePreference) => Promise<void>] {
  const [preference, setPreference] = useState<LanguagePreference>('auto');
  useEffect(() => {
    function apply(value: unknown) {
      setPreference(value === 'ru' || value === 'en' ? value : 'auto');
    }
    function changed(changes: Record<string, chrome.storage.StorageChange>) {
      if (changes.uiLanguage) apply(changes.uiLanguage.newValue);
    }
    chrome.storage.local.onChanged.addListener(changed);
    void chrome.storage.local.get('uiLanguage').then(data => apply(data.uiLanguage));
    return () => chrome.storage.local.onChanged.removeListener(changed);
  }, []);
  active = preference === 'auto' ? automatic() : preference;
  document.documentElement.lang = active;
  return [preference, next => chrome.storage.local.set({ uiLanguage: next })];
}
