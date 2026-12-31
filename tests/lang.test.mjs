// Run: node --test tests/lang.test.mjs
// Every text of the translated pages has its Portuguese in moshly-lang-pt.js, with the same {values}.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (path) => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const PAGES = fs.readdirSync(new URL('..', import.meta.url)).filter((f) => f.endsWith('.html') && read(f).includes('MoshlyLang.page()'));
const SCRIPTS = ['dashboard-logic.js', 'dashboard-tour.js', 'modal-manager.js', 'auth-client.js'];

/** moshly-lang.js as a browser would run it. */
function load({ cookie = '', search = '' } = {}) {
  const document = { documentElement: {}, write: () => vm.runInNewContext(read('moshly-lang-pt.js'), { window }), cookie };
  const window = { document, location: { hostname: 'moshly.io', protocol: 'https:', search }, addEventListener() {} };
  vm.runInNewContext(read('moshly-lang.js'), { window, URLSearchParams });
  return { ...window, document };
}
const pt = load({ cookie: 'moshly_lang=pt.1' });
const PT = pt.MoshlyLangPt;

// The same in both languages, or never words at all
const SAME = new Set(['Moshly', 'Neo Brut', 'Legacy', 'Legacy Purple', 'Launcher', 'Email', 'Password', 'Patch', 'Admin', 'MOSH-XXXX', 'your@email.com',
  'Tour', 'Booking', 'Instagram', 'Shows', 'Shortlist', 'Matches', 'Manager', 'DJ', 'Venue', 'Premium', 'beta', 'Magenta', 'Porto, Portugal', 'Coimbra, Portugal', 'Braga, Portugal', 'Faro, Portugal']);

function htmlTexts(html) {
  const body = html.slice(html.indexOf('<body')).replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|svg)[\s\S]*?<\/\1>/g, '');
  const title = html.match(/<title>(.*?)<\/title>/)[1];
  const attributes = [...body.matchAll(/\s(?:placeholder|title|aria-label|alt)="([^"]*)"/g)].map((m) => m[1]);
  return [title, ...attributes, ...body.split(/<[^>]*>/)].map((x) => x.replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim());
}

/** What is given to t(…): every quoted text before its values, so t(one ? 'a' : 'b', { n }) counts as two. */
function scriptTexts(source) {
  const out = [];
  for (const call of source.matchAll(/(?<![\w.$])t\(/g)) {
    let depth = 1, i = call.index + 2;
    while (depth && i < source.length) {
      const c = source[i];
      if (c === "'") { const end = source.indexOf("'", i + 1); if (depth === 1 && !/===? $/.test(source.slice(i - 4, i))) out.push(source.slice(i + 1, end)); i = end + 1; continue; }
      if (c === '(' || c === '{') depth++;
      if (c === ')' || c === '}') depth--;
      if (c === ',' && depth === 1) break;
      i++;
    }
  }
  return out;
}

const words = (text) => /[A-Za-z]{2}/.test(text);
const missing = (list) => [...new Set(list)].filter((x) => words(x) && !SAME.has(x) && !(x in PT));

test('the pages: everything written in the HTML', () => {
  assert.ok(PAGES.length >= 11);
  for (const page of PAGES) assert.deepEqual(missing(htmlTexts(read(page))), [], page);
});

test('the scripts: everything given to t()', () => {
  for (const file of [...PAGES, ...SCRIPTS]) assert.deepEqual(missing(scriptTexts(read(file))), [], file);
});

test('texts kept in lists: tools, project types, colours, greetings, tour, Patch roles and cities', () => {
  const window = {};
  vm.runInNewContext(read('moshly-apps.js'), { window });
  const list = (source, start) => { const from = source.indexOf(start); assert.ok(from > 0, start); return source.slice(from, source.indexOf('\n', source.indexOf(start.endsWith('[') ? '];' : '};', from) - 1)); };
  const dash = read('dashboard-logic.js'), patch = read('patch.html');
  const quoted = (source) => [...source.matchAll(/'([^'\n]*)'/g)].map((m) => m[1]);
  const texts = [
    ...window.MoshlyApps.CATALOG.flatMap((a) => [a.description, ...a.categories, ...(a.status === 'live' ? [] : [a.status])]),
    ...[...list(dash, 'const PROJECT_TYPES = {').matchAll(/label: '([^']*)'/g)].map((m) => m[1]),
    ...quoted(list(dash, 'const PROJECT_COLORS = {')).filter((x) => !x.startsWith('#')),
    ...quoted(list(dash, 'const GREETINGS = [')),
    ...[...read('dashboard-tour.js').matchAll(/(?:title|mobileTitle|body): '([^']*)'/g)].map((m) => m[1]),
    ...['const ROLES = {', 'const CITIES = {'].flatMap((start) => [...list(patch, start).matchAll(/: '([^']*)'/g)].map((m) => m[1])),
    'Weak', 'Fair', 'Good', 'Strong',
  ];
  assert.ok(texts.length > 80);
  assert.deepEqual(missing(texts), []);
});

test('what the server answers to these pages', () => {
  // Not for people: a broken request, or a page nobody sees in Portuguese yet
  const TECHNICAL = /request body|^Unauthorized$|^Internal|targetId|SSO|audience|^Storage|refresh token|^Refresh|Open Days|^Busy|^Logged out|^Account deleted$|^Say which|^Unknown|^connectedApps|^appChange/;
  const dir = 'functions/api/';
  const files = fs.readdirSync(new URL(`../${dir}`, import.meta.url), { recursive: true }).map(String)
    .filter((f) => f.endsWith('.js') && !/^(internal|admin|days|brain|ai)[/\\]|^contact/.test(f));
  for (const file of files) {
    const source = read(dir + file);
    const found = [...source.matchAll(/(?:message:\s*(?:[^,;'"`]*\?\s*)?|\bfail\('\w+',\s*|refuse\(\d+, '\w+',\s*|badRequest\('\w+',\s*)'((?:[^'\\]|\\.)*)'/g)].map((m) => m[1].replace(/\\'/g, "'"));
    assert.deepEqual(missing(found.filter((x) => !TECHNICAL.test(x))), [], file);
  }
  assert.equal(pt.MoshlyLang.server('Your plan includes 4 projects. Upgrade your plan to add more.'), 'O teu plano inclui 4 projetos. Muda de plano para teres mais.');
  assert.equal(pt.MoshlyLang.server('Something new'), 'Something new');
});

test('the Portuguese keeps the {values} and the tags', () => {
  const marks = (text) => (text.match(/\{\w+\}|<[^>]+>/g) || []).sort().join(' ');
  for (const [english, portuguese] of Object.entries(PT)) {
    assert.equal(marks(portuguese), marks(english), english);
    assert.ok(!portuguese.includes('"') || portuguese.includes('<a '), `a " would break an attribute: ${english}`);
  }
});

test('English until someone chooses; ?lang= in a link chooses', () => {
  assert.equal(load().t('Cancel'), 'Cancel');
  assert.equal(load().document.documentElement.lang, 'en-GB');
  assert.equal(pt.t('Cancel'), 'Cancelar');
  assert.equal(pt.document.documentElement.lang, 'pt-PT');
  const linked = load({ search: '?token=x&lang=pt' });
  assert.equal(linked.t('Cancel'), 'Cancelar');
  assert.match(linked.document.cookie, /^moshly_lang=pt\.\d+; .*Domain=\.moshly\.io; Secure$/);
  assert.equal(load({ cookie: 'moshly_lang=pt.1', search: '?lang=en' }).t('Cancel'), 'Cancel');
});
