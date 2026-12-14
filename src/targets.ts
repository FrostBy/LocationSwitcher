import type { Config, Profile } from './model.ts';
import { activeKeys, resolve } from './rules.ts';

interface Target {
  profile: Profile;
  matches: string[];
  excludeMatches: string[];
  condition: chrome.declarativeNetRequest.RuleCondition;
}

function isIp(host: string) {
  return host.startsWith('[') || /^\d+\.\d+\.\d+\.\d+$/.test(host);
}

export function targets(c: Config): Target[] {
  const children = new Map<string, string[]>([['', []]]);
  for (const key of activeKeys(c)) {
    children.set(key.replace(/^\*\./, ''), []);
  }
  for (const host of children.keys()) {
    if (!host) continue;
    let parent = host;
    do {
      const dot = parent.indexOf('.');
      parent = dot < 0 ? '' : parent.slice(dot + 1);
    } while (!children.has(parent));
    children.get(parent)!.push(host);
  }

  const result: Target[] = [];
  for (const [host, nested] of children) {
    const literal = host.replace(/[.\[\]]/g, '\\$&');
    const exact = '*://' + host + '/*';
    if (host) add(host, exact, [], [], literal);
    if (isIp(host) || host.length > 251) continue;

    // Sample one unassigned child so the resolver applies only inherited rules.
    let sample = 'x';
    for (let n = 0; host && children.has(sample + '.' + host); n++) sample = 'x' + n;
    const exclusions = nested.map(h => '*://' + (isIp(h) ? h : '*.' + h) + '/*');
    if (host) exclusions.push(exact);
    add(host ? sample + '.' + host : sample,
      host ? '*://*.' + host + '/*' : '*://*/*', exclusions, nested,
      host ? '([a-z0-9_-]+\\.)+' + literal : '');
  }
  return result;

  function add(sample: string, match: string, excludeMatches: string[], excludedRequestDomains: string[], pattern: string) {
    const { covered, profile } = resolve(c, sample);
    if (!covered || (profile.kind === 'real' && !hasRegion(profile))) return;
    result.push({
      profile, matches: [match], excludeMatches,
      condition: {
        regexFilter: pattern ? '^https?://([^/?#@]*@)?' + pattern + '\\.?(:[0-9]+)?/' : '^https?://',
        excludedRequestDomains,
        resourceTypes: ['main_frame', 'sub_frame', 'stylesheet', 'script', 'image', 'font', 'object',
          'xmlhttprequest', 'ping', 'csp_report', 'media', 'websocket', 'webtransport', 'webbundle', 'other'],
      },
    });
  }
}

export function hasRegion(profile: Profile) {
  return !!(profile.languages?.length || profile.locale || profile.timeZone);
}

export function languageRules(c: Config): chrome.declarativeNetRequest.Rule[] {
  return targets(c).filter(t => t.profile.languages?.length).map(({ profile, condition }, index) => ({
    id: index + 1,
    priority: 1,
    condition,
    action: {
      type: 'modifyHeaders',
      requestHeaders: [{ header: 'accept-language', operation: 'set', value: profile.languages!.join(', ') }],
    },
  }));
}
