// Shared auth for /api/days/* (sync and push): the Days sync token, an app token
// (see _app-token.js) with aud "moshly-days-sync", 30 days.
import { appTokenUserId } from '../_app-token';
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

export function daysUserIdFrom(request, env) {
  return appTokenUserId(request, env, DAYS_SYNC_AUDIENCE);
}
