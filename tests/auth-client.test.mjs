// Run: node --test tests/auth-client.test.mjs
// Session refresh in auth-client.js: another tab refreshing, rate limits and
// server errors must neither hang the page nor log the person out.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../auth-client.js', import.meta.url), 'utf8');

function load(statuses) {
  const store = { moshly_user: '{"id":1}' };
  const calls = [];
  let i = 0;
  const window = { location: { origin: 'https://moshly.io', pathname: '/', search: '', href: '' } };
  vm.runInNewContext(source, {
    window,
    localStorage: {
      getItem: (k) => store[k] ?? null,
      setItem: (k, v) => { store[k] = v; },
      removeItem: (k) => { delete store[k]; },
    },
    fetch: async (url) => {
      calls.push(url);
      const status = url.endsWith('/refresh') ? statuses[Math.min(i++, statuses.length - 1)] : 401;
      return new Response(JSON.stringify(status === 200 ? { user: { id: 1 } } : {}), {
        status, headers: { 'content-type': 'application/json' },
      });
    },
    setTimeout: (fn) => setTimeout(fn, 0),
    console: { error() {}, log() {} },
    URL,
    document: {},
  });
  return { auth: window.MoshlyAuth, store, calls };
}

test('another tab is refreshing (409): waits and succeeds', { timeout: 2000 }, async () => {
  const { auth, store } = load([409, 409, 200]);
  assert.equal(await auth.silentRefresh(), true);
  assert.ok(store.moshly_user);
});

for (const status of [409, 429, 500]) {
  test(`refresh keeps failing with ${status}: no hang, no logout`, { timeout: 2000 }, async () => {
    const { auth, store, calls } = load([status]);
    const res = await auth.authFetch('/me');
    assert.equal(res.ok, false);
    assert.equal(res.status, 503);
    assert.ok(store.moshly_user);
    assert.ok(!calls.some((url) => url.endsWith('/logout')));
  });
}

test('session over (401): logs out', { timeout: 2000 }, async () => {
  const { auth, store, calls } = load([401]);
  const res = await auth.authFetch('/me');
  assert.equal(res.status, 401);
  assert.equal(store.moshly_user, undefined);
  assert.ok(calls.some((url) => url.endsWith('/logout')));
});
