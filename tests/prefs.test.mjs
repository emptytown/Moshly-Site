// Run: node --test tests/prefs.test.mjs
// The language in moshly-prefs.js: chosen once, kept in the account, shared with the tools by cookie.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../moshly-prefs.js', import.meta.url), 'utf8');

function load(cookies = {}) {
  const saved = [];
  const document = {
    documentElement: { classList: { toggle() {} } },
    get cookie() { return Object.entries(cookies).map((c) => c.join('=')).join('; '); },
    set cookie(line) { const [name, value] = line.split(';')[0].split('='); cookies[name] = value; },
  };
  const window = { MoshlyAuth: { authFetch: async (_, { body }) => { saved.push(JSON.parse(body).uxSettings); return { ok: true }; } } };
  vm.runInNewContext(source, { window, document, location: { hostname: 'moshly.io', protocol: 'https:' }, localStorage: { getItem: () => null, setItem() {} }, console });
  return { prefs: window.MoshlyPrefs, cookies, saved };
}
const user = (uxSettings) => ({ profile: { uxSettings } });
const look = { skin: 'brutal', theme: 'dark', skinUpdatedAt: 5, themeUpdatedAt: 5 };

test('English until someone chooses, and nothing is saved', () => {
  const { prefs, cookies, saved } = load();
  prefs.syncFromServer(user(look));
  assert.equal(prefs.local().lang, 'en');
  assert.equal(cookies.moshly_lang, undefined);
  assert.equal(saved.length, 0);
});

test('the choice kept in the account reaches a new device', () => {
  const { prefs, cookies } = load();
  prefs.syncFromServer(user({ ...look, lang: 'pt', langUpdatedAt: 9 }));
  assert.equal(cookies.moshly_lang, 'pt.9');
  assert.equal(prefs.local().lang, 'pt');
});

test('a choice made in a tool goes to the account, alone', () => {
  const { prefs, saved } = load({ moshly_lang: 'pt.9' });
  prefs.syncFromServer(user({}));
  assert.deepEqual({ ...saved[0] }, { lang: 'pt', langUpdatedAt: 9 });
});

test('the newest choice wins', () => {
  const { prefs, cookies, saved } = load({ moshly_lang: 'pt.9' });
  prefs.syncFromServer(user({ ...look, lang: 'en', langUpdatedAt: 20 }));
  assert.equal(cookies.moshly_lang, 'en.20');
  assert.equal(saved.length, 0);
});

test('choosing in Moshly saves it and tells the tools', async () => {
  const { prefs, cookies, saved } = load();
  await prefs.save(user(look), { lang: 'pt' });
  assert.match(cookies.moshly_lang, /^pt\.\d+$/);
  assert.equal(saved[0].lang, 'pt');
  assert.equal(saved[0].skin, 'brutal');
});
