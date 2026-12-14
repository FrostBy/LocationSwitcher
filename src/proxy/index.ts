import type { Config, ProxyIssue } from '../model.ts';
import { upgradeExceptions, validateConfig } from '../rules.ts';
import { decrypt, prepareCredentials, savedCredentials, type Vault } from './credentials.ts';
import { normalizeProxy, route, routing } from './routing.ts';

const owned = 'controlled_by_this_extension';
const direct = '/* prior direct */\n';
const lost = 'Proxy control lost. Check Chrome permissions and other proxy controllers.';
const attempted = new Set<string>();
type Plan = NonNullable<ReturnType<typeof routing>>;
type Setting = chrome.types.ChromeSettingGetResult<chrome.proxy.ProxyConfig>;

async function config(): Promise<Config | undefined> {
  const stored = await chrome.storage.local.get<{ config?: Config }>('config');
  return stored.config && upgradeExceptions(stored.config);
}

function permitted(auth: boolean) {
  const permissions: chrome.runtime.ManifestPermission[] = ['proxy', 'webRequest'];
  if (auth) permissions.push('webRequestAuthProvider');
  return chrome.permissions.contains({ permissions });
}

function controls(data: string, { levelOfControl, value }: Setting) {
  const pac = value.pacScript;
  return levelOfControl === owned && pac?.mandatory &&
    (pac.data === data || pac.data === direct + data);
}

function pacFor(plan: Plan, before: Setting): chrome.proxy.ProxyConfig {
  if (![owned, 'controllable_by_this_extension'].includes(before.levelOfControl)) throw new Error(lost);
  const priorDirect = before.value.mode === 'direct' ||
    (before.levelOfControl === owned && before.value.pacScript?.data?.startsWith(direct));
  if (plan.partial && !priorDirect) {
    throw new Error('Chrome does not confirm a prior direct route. To preserve other routes, use a proxy for all destinations or disable proxy routing.');
  }
  const data = (priorDirect ? direct : '') + plan.data;
  return { mode: 'pac_script', pacScript: { data, mandatory: true } };
}

let issue: ProxyIssue | null = null;
let checking = Promise.resolve();
let saving = false;

async function report(error: ProxyIssue | null) {
  issue = error;
  if (error) await chrome.storage.session.set({ proxyError: error });
  else await chrome.storage.session.remove('proxyError');
}

async function reconcile() {
  const c = await config();
  if (!c) return;
  validateConfig(c);
  for (const p of c.profiles) if (p.proxy) p.proxy = normalizeProxy(p.proxy);
  const plan = routing(c);
  const settings = chrome.proxy.settings;
  const before = await settings.get({});
  if (!plan) {
    // clear() removes our layer only, even beneath a higher-priority controller.
    if (before.levelOfControl !== 'controllable_by_this_extension') await settings.clear({});
    if (issue) await report(null);
    return;
  }
  if (!await permitted(plan.auth)) throw new Error(lost);
  if (!controls(plan.data, before)) {
    await settings.set({ value: pacFor(plan, before) });
    if (!controls(plan.data, await settings.get({}))) throw new Error(lost);
  }
  if (issue && (!issue.profileId || !plan.profileIds.has(issue.profileId))) await report(null);
}

function checkSettings() {
  if (!saving) checking = checking.then(reconcile).catch(() => report({ reason: 'control' }));
  return checking;
}

export async function proxyStatus(): Promise<ProxyIssue | null> {
  await checking;
  const c = await config();
  const plan = c && routing(c);
  if (plan && (!await permitted(plan.auth) || !controls(plan.data, await chrome.proxy.settings.get({})))) {
    return { reason: 'control' };
  }
  return (await chrome.storage.session.get<{ proxyError?: ProxyIssue }>('proxyError')).proxyError ?? null;
}

export async function applyProxy(next: Config, previous: Config) {
  const proxyVault = await prepareCredentials(next, previous, await savedCredentials());
  const plan = routing(next);
  const old = routing(previous);
  if (plan && !await permitted(plan.auth)) throw new Error('Grant proxy permissions in the profile editor.');
  const settings = chrome.proxy.settings;
  let before: Setting | undefined;
  let changed = false;
  const rollback = async () => {
    try {
      if (changed && before) {
        if (before.levelOfControl === owned) await settings.set({ value: before.value });
        else await settings.clear({});
      }
    } finally {
      saving = false;
      if (changed) await checkSettings();
    }
  };
  const committed = async () => {
    saving = false;
    await checkSettings();
  };
  // Ignore our own onChange until config and proxyVault have committed together.
  saving = true;
  try {
    await checking;
    before = await settings.get({});
    if (plan) {
      if (!controls(plan.data, before)) {
        await settings.set({ value: pacFor(plan, before) });
        changed = true;
        if (!controls(plan.data, await settings.get({}))) throw new Error(lost);
      }
    } else if (old || before.levelOfControl === owned) {
      await settings.clear({});
      changed = true;
    }
    return { proxyVault, rollback, committed };
  } catch (error) {
    await rollback();
    throw error;
  }
}

async function authenticate(d: chrome.webRequest.OnAuthRequiredDetails): Promise<chrome.webRequest.BlockingResponse> {
  if (!d.isProxy) return {};
  const { config: c, proxyVault } = await chrome.storage.local.get<{ config?: Config; proxyVault?: Vault }>(
    ['config', 'proxyVault'],
  );
  const profile = c && route(upgradeExceptions(c), d.url);
  const p = profile?.proxy;
  if (!p || !profile || !c || p.host !== d.challenger.host || p.port !== d.challenger.port) return {};
  const plan = routing(c);
  if (!plan || !controls(plan.data, await chrome.proxy.settings.get({}))) return { cancel: true };
  if (p.hasCredentials && !attempted.has(d.requestId)) {
    attempted.add(d.requestId);
    try {
      return { authCredentials: await decrypt(profile.id, p, proxyVault) };
    } catch {
      // Missing keys and failed integrity checks both require new credentials.
    }
  }
  await report({ reason: 'auth', profileId: profile.id });
  return { cancel: true };
}

const filter = { urls: ['http://*/*', 'https://*/*'] };

function onChallenge(details: chrome.webRequest.OnAuthRequiredDetails,
  respond?: (response: chrome.webRequest.BlockingResponse) => void) {
  void authenticate(details).then(respond, () => respond?.({ cancel: true }));
  return undefined;
}

function listen() {
  const web = chrome.webRequest;
  if (web && !web.onAuthRequired.hasListener(onChallenge)) {
    void permitted(true).then(granted => {
      if (granted && !web.onAuthRequired.hasListener(onChallenge)) {
        web.onAuthRequired.addListener(onChallenge, filter, ['asyncBlocking']);
      }
    });
  }
  if (!web || web.onCompleted.hasListener(completed)) return;
  web.onCompleted.addListener(completed, filter);
  web.onErrorOccurred.addListener(d => {
    attempted.delete(d.requestId);
    if (/PROXY|TUNNEL/.test(d.error)) void config().then(c => {
      const profile = c && route(c, d.url);
      if (profile) return report({ reason: 'connection', profileId: profile.id });
    });
  }, filter);
}

async function completed(d: chrome.webRequest.OnCompletedDetails) {
  attempted.delete(d.requestId);
  const current = issue;
  if (!current?.profileId || d.fromCache || d.statusCode === 407) return;
  const c = await config();
  if (!c || route(c, d.url)?.id !== current.profileId) return;
  const plan = routing(c);
  if (plan && controls(plan.data, await chrome.proxy.settings.get({})) && issue === current) {
    await report(null);
  }
}

export function registerProxy() {
  listen();
  chrome.permissions.onAdded.addListener(listen);
  chrome.proxy.settings.onChange.addListener(checkSettings);
  checking = chrome.storage.session.get<{ proxyError?: ProxyIssue }>('proxyError').then(({ proxyError }) => {
    issue = proxyError ?? null;
  });
  void checkSettings();
}
