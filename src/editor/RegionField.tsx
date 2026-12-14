import { useMemo, useRef, useState } from 'preact/hooks';
import { ChevronDown, X } from 'lucide-preact';
import { availableLocales } from 'cldr-core/availableLocales.json';
import { main } from 'cldr-dates-full/main/ru/timeZoneNames.json';
import { language, t } from '../i18n';
import './regions.css';

const locales = new Set(availableLocales.full);
for (const tag of availableLocales.full) {
  const locale = new Intl.Locale(tag);
  const region = locale.maximize().region;
  if (!locale.region && region) locales.add(new Intl.Locale(tag, { region }).baseName);
}

type ZoneNames = { [key: string]: ZoneNames | string };

function city(id: string, lang: string) {
  const parts = id.split('/');
  const fallback = parts.at(-1)!.replaceAll('_', ' ');
  if (lang !== 'ru') return fallback;
  let node: ZoneNames = main.ru.dates.timeZoneNames.zone;
  for (const part of parts) {
    const child = node[part];
    if (!child || typeof child === 'string') return fallback;
    node = child;
  }
  return typeof node.exemplarCity === 'string' ? node.exemplarCity : fallback;
}

function choices(zones: boolean, lang: string) {
  const names = new Intl.DisplayNames(lang, { type: 'language' });
  const sort = new Intl.Collator(lang);
  const ids = zones ? ['UTC', ...Intl.supportedValuesOf('timeZone')] : [...locales];
  return ids.map(id => ({
    id, label: zones ? city(id, lang) : names.of(id) ?? id,
  })).sort((a, b) => sort.compare(a.label, b.label));
}

interface Props {
  title: string;
  name: 'languages' | 'locale' | 'timeZone';
  initial?: string;
  suggestion?: string;
}

export function RegionField({ title, name, initial, suggestion }: Props) {
  const [values, setValues] = useState(initial?.split(', ') ?? []);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const multiple = name === 'languages';
  const lang = language();
  const options = useMemo(() => choices(name === 'timeZone', lang), [lang, name]);
  const filter = query.trim().toLowerCase();
  const matches = open ? options.filter(({ id, label }) => !values.includes(id) &&
    (label.toLowerCase().includes(filter) || id.toLowerCase().includes(filter))) : [];
  const exact = matches.findIndex(item => item.id.toLowerCase() === filter);
  if (exact > 0) matches.unshift(...matches.splice(exact, 1));
  const listId = name + '-choices';

  function close() {
    setOpen(false);
    setQuery('');
    setIndex(0);
  }

  function select(id: string) {
    setValues(multiple ? [...values, id] : [id]);
    close();
    input.current?.blur();
  }

  return <div class="region-select">
    <input type="hidden" name={name} value={values.join(', ')} />
    <label htmlFor={name}>{title}</label>
    <div class="region-combo">
      <input id={name} ref={input} role="combobox" aria-controls={listId} aria-expanded={open}
        aria-autocomplete="list" aria-activedescendant={matches[index] && listId + index}
        placeholder={open ? t('Search…', 'Поиск…') : values.length
          ? multiple ? t('Add language', 'Добавить язык') : t('Change', 'Изменить')
          : t('Browser default', 'Как в браузере')}
        value={query} onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onBlur={close}
        onInput={e => { setOpen(true); setQuery(e.currentTarget.value); setIndex(0); }}
        onKeyDown={e => {
          if (e.key === 'Escape') { e.preventDefault(); input.current?.blur(); }
          if (e.key === 'Enter') {
            e.preventDefault();
            if (matches[index]) select(matches[index].id);
          }
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const next = Math.max(0, Math.min(matches.length - 1, index + (e.key === 'ArrowDown' ? 1 : -1)));
            setIndex(next);
            document.getElementById(listId + next)?.scrollIntoView({ block: 'nearest' });
          }
        }} />
      <ChevronDown size={16} aria-hidden="true" />
      {open && <div role="listbox" id={listId} aria-label={title} class="region-choices">
        {matches.map(({ id, label }, i) => <div key={id} role="option" aria-selected={i === index}
          id={listId + i} onMouseDown={e => e.preventDefault()} onClick={() => select(id)}>
          {label}{label !== id && <small>{id}</small>}
        </div>)}
        {!matches.length && <small>{t('No matches', 'Нет совпадений')}</small>}
      </div>}
    </div>
    {values.map(id => <button key={id} type="button" class="region-value"
      aria-label={t('Remove ', 'Убрать ') + id} onClick={() => setValues(values.filter(value => value !== id))}>
      {name === 'timeZone' && id !== 'UTC' ? <span>{city(id, lang)} <small>{id}</small></span> : id}<X size={14} />
    </button>)}
    {suggestion && !values.includes(suggestion) && <button class="region-suggestion" type="button"
      onClick={() => select(suggestion)}>{t('Use', 'Выбрать')} {suggestion}</button>}
  </div>;
}
