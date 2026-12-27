// GET /api/auth/jwks → the public key that checks the tokens this site signs, for
// services outside it (the moshly-shows Edge Function). Public by design.
import { exportJWK, importSPKI } from 'jose';

export async function onRequestGet({ env }) {
  try {
    const key = await importSPKI(env.JWT_PUBLIC_KEY, 'RS256', { extractable: true });
    return Response.json(
      { keys: [{ ...await exportJWK(key), alg: 'RS256', use: 'sig' }] },
      { headers: { 'Cache-Control': 'public, max-age=3600' } },
    );
  } catch (error) {
    console.error('[jwks]', error.message);
    return Response.json({ error: 'server_error' }, { status: 500 });
  }
}
