import type { Config } from '../src/model';
import { initialConfig, resolve, upgradeExceptions, validateConfig } from '../src/rules';
import { targets, languageRules } from '../src/targets';
import { presetScripts, regionChanged } from '../src/presets';
import { cachedPosition, resetCache } from '../src/noise';
import { applyProxy, proxyStatus, registerProxy } from '../src/proxy';

const unavailable = 'Configuration unavailable.';

function validConfig(config?: Config): config is Config {
  if (!config) return false;
  try {
    validateConfig(upgradeExceptions(config));
    return true;
  } catch {
    return false;
  }
}

async function readConfig(): Promise<Config> {
  const { config } = await chrome.storage.local.get<{ config?: Config }>('config')
    .catch(() => { throw new Error(unavailable); });
  if (!validConfig(config)) throw new Error(unavailable);
  return config;
}

async function register(config: Config) {
  const scripts: chrome.scripting.RegisteredContentScript[] = targets(config).map(
    ({ profile, matches, excludeMatches }, i) => ({
      id: 'regional-' + i, matches, excludeMatches, js: presetScripts(profile),
      world: 'MAIN', runAt: 'document_start', persistAcrossSessions: true,
      allFrames: true, matchOriginAsFallback: true,
    }));
  const current = await chrome.scripting.getRegisteredContentScripts();
  const prior = new Map(current.map(s => [s.id, s]));
  const add = scripts.filter(s => !prior.has(s.id));
  const update = scripts.filter(script => {
    const old = prior.get(script.id);
    if (!old) return false;
    prior.delete(script.id);
    return Object.entries(script).some(([key, value]) =>
      JSON.stringify(Reflect.get(old, key) ?? []) !== JSON.stringify(value));
  });
  const remove = [...prior.keys()];
  if (add.length) await chrome.scripting.registerContentScripts(add);
  if (update.length) await chrome.scripting.updateContentScripts(update);
  if (remove.length) await chrome.scripting.unregisterContentScripts({ ids: remove });
}

async function headers(config: Config) {
  const dnr = chrome.declarativeNetRequest;
  const removeRuleIds = (await dnr.getDynamicRules()).map(rule => rule.id);
  const addRules = languageRules(config);
  if (removeRuleIds.length || addRules.length) await dnr.updateDynamicRules({ removeRuleIds, addRules });
}

async function resetConfig() {
  const { config } = await chrome.storage.local.get<{ config?: Config }>('config');
  if (validConfig(config)) throw new Error('Settings changed elsewhere. Reload and retry.');
  const next = { ...initialConfig(), revision: Date.now() };
  await Promise.all([headers(next), register(next), resetCache(), chrome.proxy.settings.clear({})]);
  await chrome.storage.session.remove('proxyError');
  await chrome.storage.local.set({ config: next, proxyVault: {} });
  return next;
}

async function save(next: Config) {
  const previous = await readConfig();
  if (next.revision !== previous.revision) throw new Error('Settings changed elsewhere. Reload and retry.');
  validateConfig(next);
  for (const profile of next.profiles) {
    if (regionChanged(profile, previous.profiles.find(p => p.id === profile.id))) presetScripts(profile);
  }
  next.revision = (previous.revision ?? 0) + 1;
  const { proxyVault, rollback, committed } = await applyProxy(next, previous);
  try {
    await headers(next);
    await register(next);
    if (previous.profiles.some(p => {
      const updated = next.profiles.find(v => v.id === p.id);
      return p.radius !== updated?.radius || p.minutes !== updated?.minutes;
    })) await resetCache();
    await chrome.storage.local.set({ config: next, proxyVault });
  } catch (error) {
    const results = await Promise.allSettled([rollback(), headers(previous), register(previous)]);
    if (results.some(r => r.status === 'rejected')) throw new Error('Settings rollback failed. Review active browser rules.');
    throw error;
  }
  await committed();
  return next;
}

export default defineBackground(() => {
  registerProxy();
  const trusted = chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  let writes = Promise.resolve();
  let registrationError = false;
  function enqueue<T>(operation: () => Promise<T>) {
    const result = writes.then(() => trusted).then(operation);
    writes = result.then(() => {}, () => {});
    return result;
  }

  // Chrome rules can outlive a worker interrupted between applying rules and committing storage.
  void enqueue(async () => {
    const { config } = await chrome.storage.local.get<{ config?: Config }>('config');
    if (!validConfig(config)) return;
    const results = await Promise.allSettled([headers(config), register(config)]);
    registrationError = results.some(result => result.status === 'rejected');
  }).catch(() => { registrationError = true; });
  chrome.runtime.onStartup.addListener(() => { void writes; });
  chrome.runtime.onInstalled.addListener(({ reason }) => {
    if (reason !== 'install') return;
    void enqueue(async () => {
      const { config, proxyVault } = await chrome.storage.local.get(['config', 'proxyVault']);
      if (config === undefined && proxyVault === undefined) {
        await chrome.storage.local.set({ config: { ...initialConfig(), revision: 0 }, proxyVault: {} });
      }
    }).catch(() => { registrationError = true; });
  });

  async function handle(message: any, sender: chrome.runtime.MessageSender) {
    if (sender.id !== chrome.runtime.id) throw new Error('Invalid sender.');
    if (sender.url?.startsWith(chrome.runtime.getURL(''))) {
      if (message.action === 'save' || message.action === 'resetConfig') {
        return enqueue(async () => {
          const result = message.action === 'save' ? await save(message.config) : await resetConfig();
          registrationError = false;
          return result;
        });
      }
      await writes;
      switch (message.action) {
        case 'load': return readConfig();
        case 'resetCache': return resetCache();
        case 'proxyStatus':
          if (registrationError) throw new Error('Settings rollback failed. Review active browser rules.');
          return proxyStatus();
      }
    }
    const origin = sender.origin;
    if (!origin || !/^https?:/.test(origin)) throw new Error('Unsupported origin.');
    await writes;
    const c = await readConfig();
    const { covered, profile } = resolve(c, origin);
    const kind = covered ? profile.kind : 'real';
    if (message.action === 'position') {
      if (kind === 'fixed') return { kind, latitude: profile.latitude, longitude: profile.longitude };
      return { kind };
    }
    if (message.action === 'revision') return c.revision;
    if (message.action === 'noise') {
      return cachedPosition(origin, profile, message.latitude, message.longitude);
    }
    throw new Error('Invalid request.');
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    void handle(message, sender).then(value => respond({ value }), error =>
      respond({ error: error instanceof Error ? error.message : String(error) }));
    return true;
  });
});
