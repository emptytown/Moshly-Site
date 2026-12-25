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
