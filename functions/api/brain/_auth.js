// Brain (brain.moshly.io) has no server: its page calls /api/brain/* with the
// token it gets from /api/auth/sso/verify (see _app-token.js), 7 days.
import { isLocalHub } from '../_cors';

export const BRAIN_AUDIENCE = 'moshly-brain';
export const BRAIN_TOKEN_DAYS = 7;
const BRAIN_ORIGIN = 'https://brain.moshly.io';
const BRAIN_DEV_ORIGIN = 'http://localhost:3000';

export function isBrainOrigin(request) {
  const origin = request.headers.get('Origin') || '';
  return origin === BRAIN_ORIGIN || (isLocalHub(request) && origin === BRAIN_DEV_ORIGIN);
}

export function brainCorsOrigin(request) {
  return isBrainOrigin(request) ? request.headers.get('Origin') : BRAIN_ORIGIN;
}

export function brainRespond(request, status, body, headers = {}) {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': brainCorsOrigin(request),
      Vary: 'Origin',
      ...headers,
    },
  });
}

export function brainPreflight(request) {
  return brainRespond(request, 204, null, {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
  });
}
