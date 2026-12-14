import { installRegion } from '../src/region';
import { installWorkerRegion } from '../src/worker-region';

export default defineUnlistedScript(() => {
  const scope = globalThis as typeof globalThis & { __locationRegion?: string };
  const [languages, locale, timeZone, paranoid] = (scope.__locationRegion ?? '').split('|');
  delete scope.__locationRegion;
  const settings = {
    languages: languages ? Intl.getCanonicalLocales(languages.split(',')) : undefined,
    locale: locale || undefined,
    timeZone: timeZone ? new Intl.DateTimeFormat('en', { timeZone }).resolvedOptions().timeZone : undefined,
  };
  installRegion(settings);
  if (paranoid === '1') installWorkerRegion(settings);
});
