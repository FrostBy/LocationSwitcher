import { render } from 'preact';
import { useRef, useState } from 'preact/hooks';
import {
  ArrowLeft, CircleHelp, Languages, X, CircleDot, Globe, MapPin, Pencil, Plus, Radar, RotateCcw,
  Trash2,
} from 'lucide-preact';
import { resetCache, resetConfig } from '../../src/client';
import { profileLabel, t, type LanguagePreference } from '../../src/i18n';
import { ProfileEditor } from '../../src/editor/ProfileEditor';
import type { Config, Profile } from '../../src/model';
import { deleteProfile } from '../../src/rules';
import { Brand, ProfileOptions, type Run, type Save, useConfig, workerNotice } from './shared';
import { Sites } from './Sites';
import './style.css';

const sections = [
  { id: 'profiles', title: ['Profiles', 'Профили'], icon: MapPin },
  { id: 'sites', title: ['Sites', 'Сайты'], icon: Globe },
] as const;

type Props = { config: Config; save: Save; run: Run };

function Profiles({ config, save, run, edit, openSites }: Props & {
  edit: (profile: Profile) => void; openSites: (profile: Profile) => void;
}) {
  const [cleared, setCleared] = useState(false);
  const fixed = config.profiles.filter(p => p.kind === 'fixed');
  const builtin = config.profiles.filter(p => p.kind !== 'fixed');
  function row(p: Profile) {
    const name = profileLabel(p);
    const count = Object.values(config.rules).filter(rule => rule.profileId === p.id).length;
    const Icon = p.kind === 'fixed' ? MapPin : p.kind === 'real' ? CircleDot : Radar;
    return <div key={p.id} class="row wrap profile">
      <span class={'symbol ' + p.kind}><Icon size={20} /></span>
      <div class="grow">
        <div class="row wrap"><strong>{name}</strong>
          {config.defaultId === p.id && <span class="badge">{t('Default', 'По умолчанию')}</span>}</div>
        <small>{p.kind === 'fixed' ? p.timeZone || t('Fixed location', 'Фиксированная точка') : p.kind === 'real'
          ? t('Device location', 'Местоположение устройства')
          : t(`${p.radius} m radius · ${p.minutes} min cache`, `Радиус ${p.radius} м · Кеш ${p.minutes} мин`)}
          {p.proxy && ' · ' + p.proxy.scheme.toUpperCase() + t(' proxy', '-прокси')}</small>
        {p.kind === 'fixed' && p.address && <div class="address">{p.address}</div>}
      </div>
      <button class="plain" aria-label={t('Sites for ', 'Сайты профиля ') + name} onClick={() => openSites(p)}>
        <Globe size={15} />{t(`${count} ${count === 1 ? 'rule' : 'rules'}`, `Правила (${count})`)}
      </button>
      <button class="icon" aria-label={t('Edit ', 'Изменить ') + name} title={t('Edit profile', 'Изменить профиль')}
        onClick={() => edit(p)}><Pencil size={16} /></button>
      {p.kind === 'fixed' && <button class="icon delete" aria-label={t('Delete ', 'Удалить ') + name}
        title={t('Delete profile', 'Удалить профиль')} onClick={() => run(async () => {
          const next = deleteProfile(config, p.id);
          if (confirm(t(`Delete “${name}”? This also deletes its saved credentials.`,
            `Удалить профиль «${name}»? Сохранённые данные для входа тоже будут удалены.`))) await save(next);
        })}><Trash2 size={16} /></button>}
    </div>;
  }
  return <>
    <label class="row default">
      <strong class="grow">{t('Default profile', 'Профиль по умолчанию')}</strong>
      <select aria-label={t('Default profile', 'Профиль по умолчанию')} value={config.defaultId} onChange={event => {
        const defaultId = event.currentTarget.value;
        event.currentTarget.value = config.defaultId;
        run(() => save({ ...config, defaultId }));
      }}><ProfileOptions config={config} /></select>
    </label>
    <section><h2>{t('Fixed locations', 'Фиксированные точки')}</h2>
      <div class="listing">{fixed.length ? fixed.map(row)
        : <div class="row empty"><MapPin size={20} />{t('Create a profile to save a fixed location.', 'Создайте профиль, чтобы сохранить точку на карте.')}</div>}</div>
    </section>
    <section>
      <div class="row wrap">
        <h2 class="grow">{t('Built-in profiles', 'Встроенные профили')}</h2>
        <button type="button" class="plain" onClick={() => run(async () => {
          setCleared(false);
          await resetCache();
          setCleared(true);
        })}><RotateCcw size={16} />{t('Reset cache', 'Очистить кеш')}</button>
      </div>
      {cleared && <p class="muted" role="status">{t('Cached positions cleared for all three levels.',
        'Кеш координат очищен для всех трёх уровней.')}</p>}
      <div class="listing">{builtin.map(row)}</div>
    </section>
  </>;
}

function Settings() {
  const { config, error, proxy, save, run, clearError, preference, setPreference, unavailable } = useConfig();
  document.title = t('Settings - Location Switcher', 'Настройки - Location Switcher');
  const help = useRef<HTMLDialogElement>(null);
  const [section, setSection] = useState<typeof sections[number]>(sections[0]);
  const [draft, setDraft] = useState<{ profile: Profile; original: Config }>();
  const [ownerId, setOwnerId] = useState('');
  const owner = config?.profiles.find(p => p.id === ownerId);
  function navigate(next: typeof section) {
    setSection(next);
    setDraft(undefined);
    setOwnerId('');
    clearError();
  }

  return <div class="layout">
    <header class="topbar"><div class="topbar-inner">
      <Brand />
      <nav>{sections.map(s => <button key={s.id} aria-current={section === s ? 'page' : undefined}
        onClick={() => navigate(s)}><s.icon size={18} />{t(s.title[0], s.title[1])}</button>)}</nav>
      <label class="language"><Languages size={17}/>
        <select value={preference} aria-label={t('Interface language', 'Язык интерфейса')} onChange={event => {
          const value = event.currentTarget.value as LanguagePreference;
          event.currentTarget.value = preference;
          run(() => setPreference(value));
        }}>
          <option value="auto">{t('Auto', 'Автоматически')}</option>
          <option value="en" lang="en">English</option>
          <option value="ru" lang="ru">Русский</option>
        </select>
      </label>
      <button class="icon" aria-label={t('Help', 'Справка')} title={t('Help', 'Справка')}
        onClick={() => help.current?.showModal()}><CircleHelp size={20}/></button>
    </div></header>
    <dialog ref={help} class="help" aria-labelledby="help-title">
      <div class="row"><h2 class="grow" id="help-title">{t('How profiles work', 'Как работают профили')}</h2>
        <button class="icon" aria-label={t('Close', 'Закрыть')} onClick={() => help.current?.close()}><X size={20}/></button>
      </div>
      <p>{t('A checked exception replaces the default profile with the chosen profile or browser settings. Uncheck it to use the default. In Only listed, unchecked sites use browser settings.',
        'В режиме «Везде, кроме» отмеченный сайт использует выбранный профиль или работает без подмены. Снимите галочку, чтобы вернуть общий профиль. В режиме «Только на отмеченных сайтах» снятая галочка отключает подмену.')}</p>
      <p>{t('Each mode has its own list. Removing an entry restores list inheritance and keeps its shared assignment. To remove an assignment, open the profile’s sites.',
        'У каждого режима свой список. Удаление из списка возвращает наследование и сохраняет назначение. Снять назначение можно в списке сайтов профиля.')}</p>
      <p>{t('Reload open pages after changes. Until then, pages opened without protection can still access your real location with browser permission. Third-party requests follow their own destination rules. Location changes alone leave your public IP unchanged.',
        'После изменений обновите открытые страницы. До этого сайты, открытые без защиты, по-прежнему могут получать реальные координаты с разрешения браузера. Для сторонних запросов действуют правила сайта назначения. Смена координат сама по себе не меняет ваш внешний IP-адрес.')}
      </p>
      <p>{workerNotice()}</p>
      <p>{t('Inspired by ', 'Вдохновлено проектами ')}
          <a href="https://github.com/chatziko/location-guard" target="_blank" rel="noreferrer">Location Guard</a>
          {t(' by Kostas Chatzikokolakis and contributors and ', ' (Kostas Chatzikokolakis и соавторы) и ')}
          <a href="https://github.com/mrfanii/Location-Guard-V3" target="_blank" rel="noreferrer">Location Guard V3</a>
          {t(' by Milad Fani.', ' (Milad Fani).')}</p>
    </dialog>
    <main class="stack">
      {!owner && section.id !== 'sites' && <header class="row wrap page-title">
        {draft && <button class="icon back" aria-label={t('Back', 'Назад')} onClick={() => navigate(sections[0])}>
          <ArrowLeft size={22} /></button>}
        <h1 class="grow">{draft ? draft.profile.name ? t('Edit profile', 'Изменить профиль') : t('New profile', 'Новый профиль')
          : t(section.title[0], section.title[1])}</h1>
        {config && !draft && section.id === 'profiles' &&
          <button class="primary" onClick={() => setDraft({
            profile: { id: crypto.randomUUID(), kind: 'fixed', name: '' }, original: config,
          })}><Plus size={17} />{t('New profile', 'Новый профиль')}</button>}
      </header>}
      {error && <p class="error" role="alert">{error}</p>}
      {proxy && <p class="error" role="status">{proxy}</p>}
      {unavailable ? <section class="stack">
        <p role="alert">{t('Settings are missing or unreadable. Location requests are blocked. Resetting restores the Real profile and lets Chrome handle location requests again.',
          'Настройки отсутствуют или не читаются. Запросы геолокации заблокированы. После сброса будет выбран профиль «Реальное местоположение», и Chrome снова будет обрабатывать запросы.')}</p>
        <button onClick={() => run(async () => {
          if (!confirm(t('Delete all saved profiles, site rules and proxy credentials? Sites with permission may receive your real location after the reset.',
            'Удалить все сохранённые профили, правила сайтов и данные для входа на прокси? После сброса сайты с разрешением могут получить ваше реальное местоположение.'))) return;
          await resetConfig();
          navigate(sections[0]);
        })}>{t('Reset settings', 'Сбросить настройки')}</button>
      </section> : !config ? !error && <p>{t('Loading settings…', 'Загрузка настроек…')}</p>
        : draft ? <ProfileEditor profile={draft.profile} key={draft.profile.id}
          onCancel={() => setDraft(undefined)} onSave={async profile => {
            const original = draft.original;
            const profiles = original.profiles.some(p => p.id === profile.id)
              ? original.profiles.map(p => p.id === profile.id ? profile : p)
              : [...original.profiles, profile];
            await save({ ...original, profiles });
            setDraft(undefined);
          }} />
          : owner ? <Sites {...{ config, save, run }} profileId={owner.id} back={() => navigate(sections[0])} />
          : section.id === 'profiles' ? <Profiles {...{ config, save, run }}
            edit={profile => setDraft({ profile, original: config })} openSites={p => setOwnerId(p.id)} />
          : <Sites key={config.mode} {...{ config, save, run }} />}
    </main>
  </div>;
}

render(<Settings />, document.getElementById('app')!);
