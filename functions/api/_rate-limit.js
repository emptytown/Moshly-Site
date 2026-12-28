// Rate limiting via Cloudflare KV (AUTH_KV binding).
// Fixed window per identifier. Gracefully degrades if KV is not bound.
//
// Key format : rl:{endpoint}:{identifier}
// Identifiers: "ip:{CF-Connecting-IP}"  and/or  "email:{normalised-email}"

const WINDOW_SECONDS = 900; // 15-minute window
const LONGER_WINDOWS = { 'contact-all': 24 * 60 * 60 };

const MAX_ATTEMPTS_PER_WINDOW = {
  login: 10,
  register: 5,
  'forgot-password': 5,
  'reset-password': 5,
  'verify-email': 10,
  'resend-verification': 5,
  refresh: 20,
  'token-exchange': 20,
  'me-patch': 30,
  'app-peek': 20,
  'me-delete': 3,
  'shows-write': 120,
  'days-sync': 240,
  'days-push': 60,
  'ai-chat': 120,
  'patch-profile': 30,
  'patch-feed': 120,
  'patch-swipe': 150,
  'patch-report': 10,
  contact: 5,
  // Everyone's contact messages in a day. They share the email provider's daily quota with
  // sign-up and password emails, which must never run out because of this form.
  'contact-all': 40,
};

/**
 * Returns the client IP from Cloudflare-injected headers.
 */
export function getClientIp(request) {
  return (
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0].trim() ||
    'unknown'
  );
}

/**
 * Increments the counter for (endpoint, identifier) and returns a retryAfter
 * value (seconds) if the limit is now exceeded, or null if the request is allowed.
 *
 * One call both records the attempt AND enforces the limit — intentional so that
 * every attempt counts regardless of outcome (prevents probing via timing).
 *
 * KV takes one write per second per key and throws beyond that. By default the throw stops the
 * request (right for login); `tolerateBusyKv` lets it through, for quick taps by a signed-in user.
 */
export async function applyRateLimit(kv, endpoint, identifier, { tolerateBusyKv = false } = {}) {
  if (!kv) return null; // graceful degradation — KV not bound in dev

  const windowSeconds = LONGER_WINDOWS[endpoint] ?? WINDOW_SECONDS;
  const maxAttempts = MAX_ATTEMPTS_PER_WINDOW[endpoint] ?? 10;
  const now = Math.floor(Date.now() / 1000);
  const key = `rl:${endpoint}:${identifier}`;

  const raw = await kv.get(key);
  const state = raw
    ? JSON.parse(raw)
    : { count: 0, windowStart: now };

  // Reset counter if current window has expired
  if (now - state.windowStart >= windowSeconds) {
    state.count = 0;
    state.windowStart = now;
  }

  state.count += 1;
  try {
    await kv.put(key, JSON.stringify(state), {
      expirationTtl: windowSeconds + 60,
    });
  } catch (err) {
    if (!tolerateBusyKv) throw err;
  }

  if (state.count > maxAttempts) {
    const retryAfter = state.windowStart + windowSeconds - now;
    return retryAfter > 0 ? retryAfter : 1;
  }

  return null;
}

/**
 * Builds the standard 429 response with a Retry-After header.
 */
export function rateLimitedResponse(retryAfter) {
  return new Response(
    JSON.stringify({ 
      error: 'too_many_requests',
      message: 'Too many requests. Please try again later.' 
    }),
    {
      status: 429,
      headers: {
        'Content-Type': 'application/json',
        'Retry-After': String(retryAfter),
      },
    }
  );
}
