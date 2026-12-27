import test from 'node:test';
import assert from 'node:assert/strict';
import { CHECKS, runChecks } from './src/index.js';

function setup() {
  const state = new Map();
  const world = { broken: new Map(), emails: [], resendStatus: 200, calls: new Map() };
  world.env = {
    RESEND_API_KEY: 'key',
    ALERT_TO: 'owner@example.com',
    STATE: { get: async (k) => state.get(k) ?? null, put: async (k, v) => void state.set(k, v) },
  };
  globalThis.fetch = async (url, init) => {
    if (url === 'https://api.resend.com/emails' || url === 'https://moshly.io/api/internal/alert') {
      world.sentTo = [url, init.headers.Authorization];
      if (world.resendStatus === 200) world.emails.push(JSON.parse(init.body));
      return new Response('{}', { status: world.resendStatus });
    }
    const [name, , expected] = CHECKS.find((c) => c[1] === url);
    const n = (world.calls.get(name) ?? 0) + 1;
    world.calls.set(name, n);
    const broken = world.broken.get(name);
    if (broken) return broken(n);
    return new Response(`<!doctype html>${expected}`);
  };
  return world;
}

test('says nothing when everything answers', async () => {
  const w = setup();
  assert.deepEqual(await runChecks(w.env, 0), { down: '', emailed: false });
  assert.equal(w.emails.length, 0);
});

test('one email per outage, one when it changes, one when it is back', async () => {
  const w = setup();
  w.broken.set('Moshly', () => { throw new Error('refused'); });
  await runChecks(w.env, 0);
  await runChecks(w.env, 0);
  assert.equal(w.emails.length, 1);
  assert.equal(w.emails[0].subject, 'Not answering: Moshly');
  assert.match(w.emails[0].text, /no answer/);

  w.broken.set('Run', () => new Response('{"database":"down"}', { status: 503 }));
  await runChecks(w.env, 0);
  assert.equal(w.emails[1].subject, 'Not answering: Moshly, Run');
  assert.match(w.emails[1].text, /code 503/);

  w.broken.clear();
  await runChecks(w.env, 0);
  await runChecks(w.env, 0);
  assert.equal(w.emails.length, 3);
  assert.match(w.emails[2].subject, /answers again/);
});

test('a server that is waking up is not an outage', async () => {
  const w = setup();
  w.broken.set('Quote', (n) => (n < 3 ? new Response('', { status: 502 }) : new Response('{"ok":true}')));
  assert.equal((await runChecks(w.env, 0)).down, '');
});

test('a 200 with the wrong content is an outage', async () => {
  const w = setup();
  w.broken.set('Rank', () => new Response('{"ok":false}'));
  assert.equal((await runChecks(w.env, 0)).down, 'Rank');
});

test('tries again next time when the email does not leave', async () => {
  const w = setup();
  w.broken.set('Hz', () => new Response('', { status: 500 }));
  w.resendStatus = 500;
  await assert.rejects(runChecks(w.env, 0));
  w.resendStatus = 200;
  assert.equal((await runChecks(w.env, 0)).emailed, true);
});

test('without its own Resend key it sends through moshly.io', async () => {
  const w = setup();
  delete w.env.RESEND_API_KEY;
  w.env.ALERT_SECRET = 'secret';
  w.broken.set('Run', () => new Response('', { status: 503 }));
  await runChecks(w.env, 0);
  assert.deepEqual(w.sentTo, ['https://moshly.io/api/internal/alert', 'Bearer secret']);
  assert.equal(w.emails[0].subject, 'Not answering: Run');
});
