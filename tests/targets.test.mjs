import assert from 'node:assert/strict';
import test from 'node:test';
import { assign, initialConfig, resolve } from '../src/rules.ts';
import { languageRules, targets } from '../src/targets.ts';

function assertParity(c, hosts) {
  const scopes = targets(c);
  const rules = languageRules(c);
  for (const host of hosts) {
    const { covered, profile } = resolve(c, host);
    const within = domain => host === domain || host.endsWith('.' + domain);
    const matches = pattern => {
      const domain = pattern.slice(4, -2);
      return domain === '*' || (domain.startsWith('*.') ? within(domain.slice(2)) : host === domain);
    };
    const scripts = scopes.filter(t => t.matches.some(matches) && !t.excludeMatches.some(matches));
    const regional = profile.languages?.length || profile.locale || profile.timeZone;
    assert.deepEqual(scripts.map(t => t.profile.id), covered && (regional || profile.kind !== 'real') ? [profile.id] : [], host);
    for (const scheme of ['http', 'https']) {
      const url = scheme + '://' + host + ':1234/path?next=https://google.com/';
      const headers = rules.filter(({ condition }) =>
        new RegExp(condition.regexFilter).test(url) && !condition.excludedRequestDomains.some(within));
      assert.deepEqual(headers.map(r => r.action.requestHeaders[0].value),
        covered && profile.languages?.length ? [profile.languages.join(', ')] : [], url);
    }
  }
}

test('location-only assignments require scripts but no language headers', () => {
  const c = assign(initialConfig(), ['google.com', '*.com'], 'low');
  assert.deepEqual(targets(initialConfig()), []);
  assertParity(c, ['google.com', 'music.google.com', 'other.test']);
  assert.deepEqual(languageRules(c), []);
  c.profiles[0].locale = 'de-DE';
  assert.deepEqual(languageRules(c), []);
  assertParity(c, ['google.com', 'music.google.com', 'other.test']);
});

test('regional partitions preserve zone, parent and child precedence across both lists', () => {
  let c = initialConfig();
  c.profiles[0].languages = ['en-US', 'en'];
  c.profiles[1].languages = ['de'];
  c.profiles[2].languages = ['pl'];
  c.profiles[3].timeZone = 'Asia/Tokyo';
  c = assign(c, ['com', '*.co.uk', 'localhost', '[::1]'], 'low');
  c = assign(c, ['*.google.com', 'maps.example.co.uk', '127.0.0.1'], 'medium');
  c = assign(c, ['google.com', '*.maps.google.com', 'x.google.com'], 'high');
  c = assign(c, ['api.maps.google.com', 'bücher.test'], 'real');
  c.rules['maps.example.co.uk'].enabled = false;
  c.lists.except['news.google.com'] = { enabled: true, native: true };
  c.lists.except['*.private.co.uk'] = { enabled: true, native: true };
  c.lists.except['google.com'] = { enabled: false };
  c.lists.only = { '*.google.com': true, 'google.com': false, 'news.google.com': false, 'example.co.uk': true };
  const hosts = [
    'com', 'x.com', 'google.com', 'notgoogle.com', 'google.com.example.org', 'x.google.com',
    'www.google.com', 'a.www.google.com', 'www.example.co.uk', 'www.news.google.com', 'www.xn--bcher-kva.test',
    'mail.google.com', 'news.google.com', 'a.news.google.com', 'maps.google.com', 'tiles.maps.google.com',
    'api.maps.google.com', 'co.uk', 'example.co.uk', 'maps.example.co.uk', 'private.co.uk',
    'a.private.co.uk', 'other.org', 'localhost', '[::1]', '127.0.0.1', 'xn--bcher-kva.test',
  ];
  assertParity(c, hosts);
  c.mode = 'only';
  assertParity(c, hosts);
  c.lists.only = {};
  assert.deepEqual(targets(c), []);
});

test('language rules include navigation and subresources without matching unrelated schemes', () => {
  const c = initialConfig();
  c.profiles[0].languages = ['en-US', 'en'];
  const [rule] = languageRules(c);
  assert.equal(rule.action.type, 'modifyHeaders');
  assert.deepEqual(rule.action.requestHeaders, [{ header: 'accept-language', operation: 'set', value: 'en-US, en' }]);
  for (const type of ['main_frame', 'sub_frame', 'xmlhttprequest', 'script', 'image']) {
    assert.ok(rule.condition.resourceTypes.includes(type));
  }
  assert.doesNotMatch('ftp://example.com/', new RegExp(rule.condition.regexFilter));
});
