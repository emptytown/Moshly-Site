import { jwtVerify, importSPKI } from 'jose';

export async function verifyJWT(request, env) {
  const authHeader = request.headers.get('Authorization');

  if (!env.JWT_PUBLIC_KEY) {
    throw new Error('CRITICAL: JWT_PUBLIC_KEY environment variable is not configured');
  }

  let token = null;
  if (authHeader?.startsWith('Bearer ')) {
    token = authHeader.split(' ')[1];
  } else {
    // The cookie is sent by the browser on its own, so a write authenticated by
    // it must come from a moshly.io page. SameSite=Strict alone is not enough:
    // every *.moshly.io app counts as the same site.
    if (!isSameOriginWrite(request)) return null;
    const cookieHeader = request.headers.get('Cookie') || '';
    const match = cookieHeader.match(/(?:^|;\s*)moshly_at=([^;]+)/);
    token = match?.[1] ?? null;
  }

  if (!token) return null;

  const publicKey = await importSPKI(env.JWT_PUBLIC_KEY, 'RS256');
  try {
    const { payload } = await jwtVerify(token, publicKey, {
      algorithms: ['RS256'],
      issuer: 'https://moshly.io',
      audience: 'moshly-api',
    });
    return payload;
  } catch (err) {
    console.error('JWT verification failed:', err.message);
    return null;
  }
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function isSameOriginWrite(request) {
  if (SAFE_METHODS.has(request.method)) return true;
  const site = request.headers.get('Sec-Fetch-Site');
  if (site && site !== 'same-origin' && site !== 'none') return false;
  const origin = request.headers.get('Origin');
  if (origin && origin !== new URL(request.url).origin) return false;
  return true;
}
