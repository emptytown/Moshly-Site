// Days' data lives in the shared Supabase database (schema `days`). The Edge Function
// `days-store` (supabase/functions/days-store) is the only way in: it accepts a one-minute
// token that this site signs for one user, checked with /api/auth/jwks. No database password
// or Supabase key is kept here.
import { importPKCS8, SignJWT } from 'jose';

const STORE_URL = 'https://hadilfauukjzploljoso.supabase.co/functions/v1/days-store';

/** Runs one operation (see store.js) for this user. Returns the function's Response. */
export async function daysStore(env, userId, operation) {
  const key = await importPKCS8(env.JWT_PRIVATE_KEY, 'RS256');
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: 'RS256' })
    .setIssuer('https://moshly.io')
    .setAudience('moshly-days-store')
    .setSubject(String(userId))
    .setIssuedAt()
    .setExpirationTime('1m')
    .sign(key);
  return fetch(env.DAYS_STORE_URL || STORE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(operation),
    signal: AbortSignal.timeout(15_000),
  });
}

/**
 * Deletes what a user made in Days from `since` (ms) on: a finished peek, or everything for a
 * deleted account. False when it could not be done, so the caller keeps the wipe for later.
 * A 404 means the function is not deployed yet: there is nothing there to delete.
 */
export async function wipeDaysStore(env, userId, since) {
  if (!env.JWT_PRIVATE_KEY) return true; // without the key nothing was ever saved there
  try {
    const res = await daysStore(env, userId, { op: 'wipe', since });
    if (res.ok || res.status === 404) return true;
    console.error('[days] wipe refused', { status: res.status });
  } catch (error) {
    console.error('[days] wipe failed, will be tried again', { error: error.message });
  }
  return false;
}
