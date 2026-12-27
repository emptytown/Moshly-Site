// What Brain can load: the project as the AI may see it, and the shows through a one-minute token.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { createLocalJWKSet, jwtVerify } from 'jose';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: {
    contents: "export { onRequestGet as jwks } from './functions/api/auth/jwks.js'; export { userShows } from './functions/api/_shows.js'; export { projectForAI, onRequestGet as projects } from './functions/api/brain/projects.js';",
    resolveDir: fileURLToPath(new URL('../../', import.meta.url)),
  },
  bundle: true, format: 'esm', platform: 'node', write: false,
});
const { jwks, userShows, projectForAI, projects } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const env = { JWT_PRIVATE_KEY: privateKey, JWT_PUBLIC_KEY: publicKey };

test('the shows are asked for with a token only the hub can sign, for one user', async () => {
  let sent;
  globalThis.fetch = async (url, init) => { sent = init; return Response.json({ shows: [{ id: 's1' }] }); };
  assert.deepEqual(await userShows(env, 'u1'), [{ id: 's1' }]);
  const published = await (await jwks({ env })).json();
  assert.equal(published.keys[0].d, undefined); // never the private half
  const { payload } = await jwtVerify(sent.headers.Authorization.slice(7), createLocalJWKSet(published), {
    algorithms: ['RS256'], issuer: 'https://moshly.io', audience: 'moshly-shows',
  });
  assert.equal(payload.sub, 'u1');
  assert.equal(payload.exp - payload.iat, 60);
  globalThis.fetch = async () => new Response('', { status: 500 });
  await assert.rejects(userShows(env, 'u1'));
});

test('the table never sees the names or the fees of the team', () => {
  const project = projectForAI({
    id: 'p1', name: 'Os Barcos', type: 'band', genre: 'Folk', location: null, description: ' Five of us ', notes: '',
    team: JSON.stringify([{ active: true, name: 'Rita', role: 'Singer', fee: '500' }, { active: false, name: 'Rui', role: 'Drums', fee: '400' }]),
    extraFields: JSON.stringify([{ active: true, key: 'Van', value: 'Ours' }, { active: false, key: 'Bank', value: 'PT50' }, { active: true, key: 'Empty', value: '' }]),
    aiContextRules: 'broken',
  });
  assert.deepEqual(project, {
    id: 'p1', name: 'Os Barcos', type: 'band', genre: 'Folk', location: '', description: 'Five of us', notes: '',
    extra: [{ label: 'Van', value: 'Ours' }], rules: [], roles: ['Singer'],
  });
  assert.doesNotMatch(JSON.stringify(project), /Rita|500|PT50/);
});

test('nobody reads projects without an app token', async () => {
  assert.equal((await projects({ request: new Request('https://moshly.io/'), env })).status, 401);
});
