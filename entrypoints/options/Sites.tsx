import { useEffect, useRef, useState } from 'preact/hooks';
import { ArrowLeft, ChevronRight, Ellipsis, Pause, Play, Plus, Search, Trash2, X } from 'lucide-preact';
import { getDomain } from 'tldts';
import { localizeError, t } from '../../src/i18n';
import type { Config } from '../../src/model';
import { normalizeKey, searchKeys } from '../../src/rules';
import {
  changeList, CoverageToggle, Effective, profileName, ProfileOptions, setAssignment,
  type Run, type Save,
} from './shared';

type Props = { config: Config; save: Save; run: Run; profileId?: string };

function siteKey(input: string, parent = '') {
  if (/^https?:\/\//i.test(input)) {
    const url = new URL(input);
    const host = normalizeKey(url.hostname.replace(/^www\./, ''));
    if (url.username || url.password || host.startsWith('*.') ||
        (parent && host !== parent && !host.endsWith('.' + parent))) {
      throw new Error('Invalid site URL');
    }
    return host;
  }
  const lower = input.toLowerCase();
  return normalizeKey(parent && lower !== parent && !lower.endsWith('.' + parent)
    ? input + '.' + parent : input);
}

function AddSites({ config, save, profileId, parent, close }: Props & { parent: string; close: (saved: boolean) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [value, setValue] = useState('');
  const [id, setId] = useState(profileId ?? '');
  const [both, setBoth] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const title = parent ? t('Add subdomain', 'Добавить поддомен') : t('Add site', 'Добавить сайт');
  useEffect(() => {
    dialog.current?.showModal();
    dialog.current?.querySelector('textarea')?.focus();
  }, []);

  async function submit() {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      const keys = new Set<string>();
      const invalid = [];
      // Commas inside a URL path or query must not become extra site rules.
      for (const raw of value.match(/https?:\/\/[^\s]+|[^\s,]+/gi) ?? []) {
        try {
          const key = siteKey(raw, parent);
          keys.add(key);
          if (both) {
            const base = key.replace(/^\*\./, '');
            keys.add(normalizeKey(base));
            keys.add(normalizeKey('*.' + base));
          }
        } catch { invalid.push(raw); }
      }
      if (invalid.length || !keys.size) throw new Error('Invalid site keys: ' + invalid.join(', '));
      if (!id) await save(changeList(config, [...keys], true, config.mode === 'except'));
      else if (!await setAssignment(config, save, [...keys], id)) return;
      dialog.current?.close('saved');
    } catch (reason) {
      setError(localizeError(reason instanceof Error ? reason.message : String(reason)));
    } finally {
      setSaving(false);
    }
  }

  return <dialog ref={dialog} onClose={e => close(e.currentTarget.returnValue === 'saved')} aria-labelledby="dialog-title" class="site-dialog">
    <form onSubmit={event => { event.preventDefault(); void submit(); }}>
      <div class="row"><h2 class="grow" id="dialog-title">{title}</h2>
        <button type="button" class="icon" aria-label={t('Close', 'Закрыть')} onClick={() => dialog.current?.close()}><X size={20} /></button>
      </div>
      <label>{parent ? t('Subdomain', 'Поддомен') : t('Domains, URLs or patterns', 'Домены, ссылки или маски')}
        <span class="domain-field">
          <textarea required rows={parent ? 1 : 2} value={value} aria-label={t('Site keys', 'Домены и маски')}
            placeholder={parent ? 'maps' : 'example.com, *.example.net, .org'}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
            onInput={e => setValue(e.currentTarget.value)} />
          {parent && <span>.{parent}</span>}
        </span>
      </label>
      {!profileId && <label>{t('Action', 'Действие')}
        <select aria-label={t('Assign profile', 'Назначить профиль')} value={id} onChange={e => setId(e.currentTarget.value)}>
          <option value="">{config.mode === 'except' ? t('No overrides', 'Без подмены') : t('Include site', 'Включить сайт')}</option>
          <ProfileOptions config={config} />
        </select>
      </label>}
      <label class="check"><input type="checkbox" checked={both} onChange={e => setBoth(e.currentTarget.checked)} />
        {t('Add both host and subdomains', 'Добавить домен и его поддомены')}</label>
      {error && <span role="alert" class="error">{error}</span>}
      <div class="row dialog-actions">
        <button class="primary" disabled={!value.trim() || saving}>{t('Add', 'Добавить')}</button>
        <button type="button" onClick={() => dialog.current?.close()}>{t('Cancel', 'Отмена')}</button>
      </div>
    </form>
  </dialog>;
}

function groupSites(keys: string[], parent: string) {
  const groups = new Map<string, string[]>();
  const entries = [];
  for (const key of keys) {
    const host = key.replace(/^\*\./, '');
    const domain = getDomain(host, { allowPrivateDomains: true });
    if (parent && domain !== getDomain(parent, { allowPrivateDomains: true })) continue;
    if (parent && host !== parent && !host.endsWith('.' + parent)) continue;
    if (!domain || host === parent) {
      entries.push(key);
      continue;
    }
    const group = parent ? host.split('.').slice(-(parent.split('.').length + 1)).join('.') : domain;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push(key);
  }
  return { groups, entries };
}

function Actions({ config, save, run, pattern, profileId }: Props & { pattern: string }) {
  const rule = config.rules[pattern];
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const menu = panel.current!;
    if (menu.getBoundingClientRect().bottom > window.innerHeight) menu.classList.add('above');
    menu.querySelector('button')?.focus();
    function outside(e: Event) {
      if (!menu.parentElement?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [open]);
  function dismiss() {
    setOpen(false);
    button.current?.focus();
  }
  return <div class="site-actions" onKeyDown={e => { if (e.key === 'Escape') dismiss(); }}>
    <button class="icon" ref={button} aria-label={t('Actions for ', 'Действия для ') + pattern}
      aria-expanded={open} onClick={() => setOpen(!open)}><Ellipsis size={21}/></button>
    {open && <div ref={panel} class="action-list" onClick={dismiss}>
      {rule && <button onClick={() => run(() => save({ ...config,
        rules: { ...config.rules, [pattern]: { ...rule, enabled: !rule.enabled } },
      }))}>
        {rule.enabled ? <Pause size={16}/> : <Play size={16}/>}
        {rule.enabled ? t('Pause assignment', 'Приостановить профиль') : t('Resume assignment', 'Возобновить профиль')}
      </button>}
      {profileId ? <button class="delete" onClick={() => run(async () => { await setAssignment(config, save, [pattern], ''); })}>
        <Trash2 size={16}/>{t('Unassign profile', 'Снять назначение')}</button>
        : <button class="delete" aria-label={t('Remove from list ', 'Удалить из списка ') + pattern}
          onClick={() => run(() => save(changeList(config, [pattern])))}>
          <Trash2 size={16}/>{t('Remove from list', 'Удалить из списка')}</button>}
    </div>}
  </div>;
}

function SiteRow({ pattern, parent, enter, ...props }: Props & {
  pattern: string; parent: string; enter?: () => void;
}) {
  const { config, save, run } = props;
  const rule = config.rules[pattern];
  const child = parent && pattern !== parent;
  const wild = pattern.startsWith('*.');
  const scope = wild ? pattern.slice(2) === parent ? t('All subdomains', 'Все поддомены') : t('Wildcard', 'Маска')
    : child ? t('Subdomain', 'Поддомен') : t('Domain', 'Домен');
  const exception = config.mode === 'except' && !props.profileId;
  const disabled = config.mode === 'except' ? config.lists.except[pattern]?.enabled === false : config.lists.only[pattern] === false;
  const selection = exception && config.lists.except[pattern]?.native ? '' : rule?.profileId ?? '';
  return <div class={'rule site-line' + (child ? ' child' : '')}>
    <CoverageToggle {...{ config, save, run, pattern }} />
    <div class="site-name">
      {enter ? <button class="domain-link" aria-label={pattern} onClick={enter}>{pattern}<ChevronRight size={16}/></button>
        : <strong class={disabled ? 'muted' : ''}>{pattern}</strong>}
      <small>{scope}{rule && !rule.enabled && t(' · Assignment paused', ' · Профиль приостановлен')}</small>
    </div>
    <select aria-label={t('Profile for ', 'Профиль для ') + pattern} value={selection} onChange={e => {
      const id = e.currentTarget.value;
      e.currentTarget.value = selection;
      if (exception && !id) return run(() => save(changeList(config, [pattern], true, true)));
      run(async () => { await setAssignment(config, save, [pattern], id); });
    }}>
      <option value="">{exception ? t('No overrides', 'Без подмены') : t('Inherit', 'Наследовать')}</option>
      <ProfileOptions config={config} />
    </select>
    <Actions {...props} pattern={pattern}/>
  </div>;
}

function lookupHost(query: string) {
  if (!query) return;
  try {
    const host = normalizeKey(/^https?:\/\//i.test(query) ? new URL(query).hostname : query);
    if (!host.startsWith('*.')) return host;
  } catch { return; }
}

export function Sites(props: Props & { back?: () => void }) {
  const { config, save, run, profileId, back } = props;
  const [query, setQuery] = useState('');
  const [path, setPath] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const parent = path.at(-1) ?? '';
  const keys = profileId ? Object.keys(config.rules).filter(key => config.rules[key]!.profileId === profileId)
    : Object.keys(config.lists[config.mode]);
  keys.sort();
  const search = query.trim();
  const host = lookupHost(search);
  const filter = host?.startsWith('www.') && !keys.includes(host) && !Object.hasOwn(config.rules, host)
    ? host.slice(4) : host ?? search;
  const { groups, entries } = profileId || search
    ? { groups: new Map<string, string[]>(), entries: searchKeys(keys, filter) }
    : groupSites(keys, parent);
  if (parent && !search) entries.sort((a, b) => Number(b === parent) - Number(a === parent));
  const title = profileId ? profileName(config, profileId) : parent || t('Sites', 'Сайты');
  const step = (next: string[]) => { setPath(next); setQuery(''); };
  return <section class="sites">
    <header class="row wrap">
      <div class="row grow">
        {(parent || back) && <button class="icon back" aria-label={t('Back', 'Назад')}
          onClick={back ?? (() => step(path.slice(0, -1)))}><ArrowLeft size={22}/></button>}
        <h1>{title}</h1>
      </div>
      <label class="search"><Search size={18} />
        <input type="search" aria-label={t('Search stored keys', 'Поиск по сохранённым доменам и маскам')}
          placeholder={t('Search site or mask', 'Поиск сайта или маски')} value={query} onInput={e => setQuery(e.currentTarget.value)} /></label>
    </header>
    {profileId ? <p class="mode">{t('Sites assigned to this profile', 'Сайты этого профиля')}</p> :
      <div class="mode">
        <span>{config.mode === 'except'
          ? t('Apply profile ', 'Применять профиль ') : t('Apply profiles', 'Применять профили')}
          {config.mode === 'except' && <strong>«{profileName(config, config.defaultId)}»</strong>}</span>
        <select aria-label={t('Site mode', 'Режим работы')} value={config.mode} onChange={event => {
          const mode = event.currentTarget.value as Config['mode'];
          event.currentTarget.value = config.mode;
          run(() => save({ ...config, mode }));
        }}>
          <option value="except">{t('everywhere except checked sites', 'везде, кроме отмеченных сайтов')}</option>
          <option value="only">{t('only on checked sites', 'только на отмеченных сайтах')}</option>
        </select>
      </div>}
    {host && <div class="lookup"><Effective config={config} host={host}/></div>}
    <div class="site-list">
      {!groups.size && !entries.length && !host && <p class="muted empty">{search
        ? t('No matching keys.', 'Совпадений нет.') : t('This list is empty.', 'Список пуст.')}</p>}
      {entries.map(pattern => <SiteRow key={pattern} {...props} pattern={pattern} parent={search ? '' : parent}/>)}
      {[...groups].map(([domain, members]) => {
        const enter = () => step([...path, domain]);
        if (parent && members.includes(domain)) {
          return <SiteRow key={domain} {...props} pattern={domain} parent={parent} enter={members.length > 1 ? enter : undefined}/>;
        }
        return <div key={domain} class={'site-line domain' + (parent ? ' child' : '')}>
          {members.includes(domain) ? <CoverageToggle {...{ config, save, run }} pattern={domain} /> : <span/>}
          <button class="group" aria-label={domain} onClick={enter}>
            <strong>{domain}</strong>
          <span class="badges">{[...new Set(members.map(key =>
            config.mode === 'except' && config.lists.except[key]?.native ? undefined : config.rules[key]?.profileId))]
              .map(id => id && <span class="badge" key={id}>{profileName(config, id)}</span>)}</span>
            <ChevronRight size={18} />
          </button>
        </div>;
      })}
    </div>
    <button class="add-site plain" onClick={() => setAdding(true)}><Plus size={20}/>
      {parent ? t('Add subdomain', 'Добавить поддомен') : t('Add site', 'Добавить сайт')}</button>
    {adding && <AddSites {...props} parent={parent} close={saved => { setAdding(false); if (saved) setQuery(''); }}/>}
  </section>;
}
