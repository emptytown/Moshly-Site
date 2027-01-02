// Emails to users: no SVG, the link in the button and written out, and nothing typed by a user becomes HTML.
import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';

// The site's bundler accepts imports without extension; Node does not
registerHooks({
  resolve: (specifier, context, next) => {
    if (specifier === '../db/schema') return { url: 'data:text/javascript,export const users = {}', shortCircuit: true };
    if (specifier === 'drizzle-orm') return { url: 'data:text/javascript,export const eq = () => {}', shortCircuit: true };
    return next(/^\.\/_[\w-]+$/.test(specifier) ? `${specifier}.js` : specifier, context);
  },
});
const { sendVerificationEmail, VERIFICATION_LINK_MS } = await import('../../functions/api/_email_utils.js');
const { emailPage, rowsHtml } = await import('../../functions/api/_email_layout.js');

const realFetch = globalThis.fetch;
let sent;
beforeEach(() => {
  sent = [];
  globalThis.fetch = async (_url, options) => { sent.push(JSON.parse(options.body)); return Response.json({ id: '1' }); };
});
afterEach(() => { globalThis.fetch = realFetch; });

// As long as a real one: the length of the email is tested
const TOKEN = '7a1c0e52-90f4-4c0b-8c1f-2f5d1f0c9b11';
const verify = async (name, cookie = '') => {
  const request = new Request('https://moshly.io/api/register', { headers: { Cookie: cookie } });
  assert.equal(await sendVerificationEmail(request, { RESEND_API_KEY: 'test' }, 'ana@example.com', name, TOKEN), true);
  return sent.at(-1);
};

test('confirmation email: the link is in the button, written out and in the plain text', async () => {
  const { html, text, subject } = await verify('Ana');
  const link = `https://moshly.io/confirm.html?token=${TOKEN}`;
  assert.equal(subject, 'Confirm your Moshly account');
  assert.equal(html.split(`href="${link}"`).length - 1, 2);
  assert.ok(html.includes(`>${link}</a>`));
  assert.ok(text.includes(link));
  assert.ok(html.includes('Hello Ana,') && text.includes('Hello Ana,'));
  assert.ok(html.length > 2800, `${html.length} characters: spam filters mark down short emails with an image`);
  assert.ok(html.includes(`works for ${VERIFICATION_LINK_MS / 3_600_000} hours`), 'the email says how long the link works');
  assert.ok(/your account is ready\.<\/p>\s*<p[^>]*><a /.test(html), 'the button comes right after "your account is ready"');
  assert.ok(!/undefined|\[object/.test(html + text));
});

test('in Portuguese, without a name', async () => {
  const { html, text } = await verify('', 'moshly_lang=pt');
  assert.ok(html.includes('lang="pt-PT"') && html.includes('>Olá,<'));
  assert.ok(html.includes(`token=${TOKEN}&amp;lang=pt"`));
  assert.ok(html.includes(`durante ${VERIFICATION_LINK_MS / 3_600_000} horas`));
  assert.ok(text.includes(`token=${TOKEN}&lang=pt`));
});

test('the only image is the logo, a PNG that is in the site', async () => {
  const { html } = await verify('Ana');
  const images = [...html.matchAll(/<img src="https:\/\/moshly\.io\/([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(images, ['assets/email/moshly-logo.png']);
  assert.ok(existsSync(new URL(`../../${images[0]}`, import.meta.url)));
  assert.ok(!/svg/i.test(html));
});

test('what a user types is never HTML', async () => {
  const typed = '<a href="https://evil.example">x</a>';
  const { html } = await verify(typed);
  const contact = emailPage({ origin: 'https://moshly.io', title: 't', body: rowsHtml([['Name', typed]]) });
  for (const page of [html, contact]) assert.ok(!page.includes('<a href="https://evil') && page.includes('&lt;a href='));
});
