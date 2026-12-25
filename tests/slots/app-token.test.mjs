// Tokens for tools with no server (functions/api/_app-token.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { appTokenUserId, mintAppToken } from '../../functions/api/_app-token.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const revoked = {};
const env = { JWT_PRIVATE_KEY: privateKey, JWT_PUBLIC_KEY: publicKey, AUTH_KV: { get: async (key) => revoked[key] ?? null } };
const mint = (extra = {}) => mintAppToken(env, { userId: 'u1', audience: 'moshly-brain', scope: 'brain:ai', days: 7, ...extra });
const read = (token, audience = 'moshly-brain') =>
  appTokenUserId(new Request('https://moshly.io/', { headers: { Authorization: `Bearer ${token}` } }), env, audience);

test('a token opens its own tool and no other', async () => {
  const token = await mint();
  assert.equal(await read(token), 'u1');
  assert.equal(await read(token, 'moshly-days-sync'), null);
});

test('a token ends with the Peek', async () => {
  assert.equal(await read(await mint({ peekEndsAt: Date.now() - 1000 })), null);
});

test('signing out everywhere ends the tokens issued before', async () => {
  const token = await mint();
  revoked['rv:u1'] = String(Date.now() + 1000);
  assert.equal(await read(token), null);
});
