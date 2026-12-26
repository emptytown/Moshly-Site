const ALLOWED_ORIGINS = ['https://moshly.io', 'https://days.moshly.io', 'https://fifthsense.moshly.io', 'https://merchpad.moshly.io', 'https://rank.moshly.io', 'https://run.moshly.io', 'https://tonic.moshly.io', 'https://time.moshly.io', 'https://hz.moshly.io', 'https://brain.moshly.io'];
// Local dev pages are trusted only when the hub itself runs locally (wrangler pages dev),
// never on moshly.io.
const DEV_ORIGINS = ['http://localhost:8788', 'http://localhost:3000'];

export function isLocalHub(request) {
  try {
    const host = new URL(request.url).hostname;
    return host === 'localhost' || host === '127.0.0.1';
  } catch {
    return false;
  }
}

export function getAllowedOrigin(request) {
  const origin = request?.headers?.get('Origin') || '';
  if (ALLOWED_ORIGINS.includes(origin)) return origin;
  if (request && isLocalHub(request) && DEV_ORIGINS.includes(origin)) return origin;
  return 'https://moshly.io';
}

export function corsOptionsResponse(request, methods = 'POST, OPTIONS') {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': getAllowedOrigin(request),
      'Access-Control-Allow-Methods': methods,
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    },
  });
}
