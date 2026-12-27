// The user's shows, kept in the shared Supabase database (schema `core`). The Edge Function
// `moshly-shows` (supabase/functions/moshly-shows) reads them: it accepts a one-minute token
// that this site signs for one user, checked with /api/auth/jwks. It can only read, and no
// database password or Supabase key is kept here.
import { importPKCS8, SignJWT } from 'jose';

const SHOWS_URL = 'https://hadilfauukjzploljoso.supabase.co/functions/v1/moshly-shows';

/** [{ id, title, projectId, date, time, location, status }], the next ones first. Throws when they can't be read. */
export async function userShows(env, userId) {
  const key = await importPKCS8(env.JWT_PRIVATE_KEY, 'RS256');
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: 'RS256' })
    .setIssuer('https://moshly.io')
    .setAudience('moshly-shows')
    .setSubject(String(userId))
    .setIssuedAt()
    .setExpirationTime('1m')
    .sign(key);
  const res = await fetch(env.SHOWS_URL || SHOWS_URL, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) throw new Error(`moshly-shows answered ${res.status}`);
  return (await res.json()).shows;
}
