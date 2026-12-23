import { drizzle } from 'drizzle-orm/d1';
import * as schema from '../db/schema';
import { eq } from 'drizzle-orm';
import { applyRateLimit, getClientIp, rateLimitedResponse } from './_rate-limit';
import { corsOptionsResponse } from './_cors';
import { resendVerification } from './_email_utils';

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

// Body { email }: sends a new confirmation link to an account that is not
// confirmed yet. The answer is always the same, so it does not say whether the
// address has an account.
export async function onRequestPost({ request, env }) {
  try {
    const ipRetryAfter = await applyRateLimit(env.AUTH_KV, 'resend-verification', `ip:${getClientIp(request)}`);
    if (ipRetryAfter) return rateLimitedResponse(ipRetryAfter);

    let email;
    try {
      ({ email } = await request.json());
    } catch {
      return json({ error: 'invalid_body', message: 'Invalid request body' }, 400);
    }
    if (typeof email !== 'string' || !email.trim()) {
      return json({ error: 'missing_fields', message: 'Email is required' }, 400);
    }
    email = email.toLowerCase().trim();

    const emailRetryAfter = await applyRateLimit(env.AUTH_KV, 'resend-verification', `email:${email}`);
    if (emailRetryAfter) return rateLimitedResponse(emailRetryAfter);

    const db = drizzle(env.MOSHLY_DB);
    const user = await db.select().from(schema.users).where(eq(schema.users.email, email)).get();
    if (user && !user.emailVerified) await resendVerification(db, request, env, user);

    return json({
      success: true,
      message: 'If this address has an account waiting to be confirmed, we’ve sent a new link. Only the newest link works. Check your spam folder too.'
    });
  } catch (error) {
    console.error('Resend verification error:', error);
    return json({ error: 'server_error', message: 'An internal server error occurred' }, 500);
  }
}

export const onRequestOptions = ({ request }) => corsOptionsResponse(request, 'POST, OPTIONS');
