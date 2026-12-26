// Tokens for tools with no server of their own (Days, Brain).
// /api/auth/sso/verify gives one to the tool's page at sign-in: an RS256 JWT that
// opens only that tool's endpoints (its own audience). It stops working when the
// user's sessions are revoked (password reset, admin "sign out everywhere",
// account deletion): those write rv:{userId} = ms timestamp, and any token issued
// before it is refused.
import { SignJWT, importPKCS8, importSPKI, jwtVerify } from 'jose';

const ISSUER = 'https://moshly.io';

/** `peekEndsAt` (ms): opened from the Peek slot, so the token ends with the 24 hours. */
export async function mintAppToken(env, { userId, audience, scope, days, peekEndsAt }) {
  if (!env.JWT_PRIVATE_KEY || !userId) return undefined;
  try {
    const key = await importPKCS8(env.JWT_PRIVATE_KEY, 'RS256');
    return await new SignJWT({ scope })
      .setProtectedHeader({ alg: 'RS256' })
      .setIssuer(ISSUER)
      .setAudience(audience)
      .setSubject(String(userId))
      .setIssuedAt()
      .setExpirationTime(peekEndsAt ? Math.floor(peekEndsAt / 1000) : `${days}d`)
      .sign(key);
  } catch (err) {
    console.error('App token error:', { audience, error: err.message });
    return undefined; // sign-in still succeeds, without the tool's endpoints
  }
}

/** The Moshly user id in `Authorization: Bearer <app token>`, or null. */
export async function appTokenUserId(request, env, audience) {
  const header = request.headers.get('Authorization') || '';
  if (!header.startsWith('Bearer ') || !env.JWT_PUBLIC_KEY) return null;
  let payload;
  try {
    const key = await importSPKI(env.JWT_PUBLIC_KEY, 'RS256');
    ({ payload } = await jwtVerify(header.slice(7), key, { algorithms: ['RS256'], issuer: ISSUER, audience }));
  } catch {
    return null;
  }
  const userId = typeof payload.sub === 'string' && payload.sub ? payload.sub : null;
  if (!userId) return null;

  if (env.AUTH_KV) {
    const rv = await env.AUTH_KV.get(`rv:${userId}`);
    if (rv && (!payload.iat || payload.iat * 1000 < parseInt(rv, 10))) return null;
  }
  return userId;
}
