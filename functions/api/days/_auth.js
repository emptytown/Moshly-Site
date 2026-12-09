// Shared auth for /api/days/* (sync and push).
// The Days sync token is an RS256 JWT minted by /api/auth/sso/verify for Days
// (aud "moshly-days-sync", 30 days). It stops working when the user's sessions
// are revoked (password reset, admin "sign out everywhere", account deletion):
// those write rv:{userId} = ms timestamp, and any token issued before it is refused.
import { jwtVerify, importSPKI } from 'jose';
import { isLocalHub } from '../_cors';

export const DAYS_SYNC_AUDIENCE = 'moshly-days-sync';
const DAYS_ORIGINS = ['https://days.moshly.io'];
const DAYS_DEV_ORIGINS = ['http://localhost:3000'];

export function isDaysOrigin(request) {
  const origin = request.headers.get('Origin') || '';
  return DAYS_ORIGINS.includes(origin) || (isLocalHub(request) && DAYS_DEV_ORIGINS.includes(origin));
}

export function daysCorsOrigin(request) {
  return isDaysOrigin(request) ? request.headers.get('Origin') : DAYS_ORIGINS[0];
}

export async function daysUserIdFrom(request, env) {
  const header = request.headers.get('Authorization') || '';
  if (!header.startsWith('Bearer ') || !env.JWT_PUBLIC_KEY) return null;
  let payload;
  try {
    const key = await importSPKI(env.JWT_PUBLIC_KEY, 'RS256');
    ({ payload } = await jwtVerify(header.slice(7), key, {
      algorithms: ['RS256'],
      issuer: 'https://moshly.io',
      audience: DAYS_SYNC_AUDIENCE,
    }));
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
