import { drizzle } from 'drizzle-orm/d1';
import * as schema from '../db/schema';
import bcrypt from 'bcryptjs';
import { SignJWT, importPKCS8 } from 'jose';
import { eq } from 'drizzle-orm';
import { applyRateLimit, getClientIp, rateLimitedResponse } from './_rate-limit';
import { getAllowedOrigin, corsOptionsResponse } from './_cors';
import { resendVerification, EMAIL_NOT_SENT_MESSAGE } from './_email_utils';
import { settleSubscription } from './_subscription';

// bcrypt hash of a random string, compared when the email is unknown so that a
// wrong email takes as long as a wrong password.
const DUMMY_HASH = '$2b$10$BLu9V1a/6Dw5T2zK4WqbL.ydlsn/53JDNKUKcTA.7rMixbL75cxvW';

function invalidCredentials() {
  return new Response(JSON.stringify({
    error: 'invalid_credentials',
    message: 'Email or password is incorrect. Please try again.'
  }), {
    status: 401,
    headers: { 'Content-Type': 'application/json' }
  });
}

export async function onRequestPost({ request, env }) {
  const db = drizzle(env.MOSHLY_DB);

  try {
    // IP rate limit first — before body parse — so malformed requests still count (F-11)
    const clientIp = getClientIp(request);
    const ipRetryAfter = await applyRateLimit(env.AUTH_KV, 'login', `ip:${clientIp}`);
    if (ipRetryAfter) return rateLimitedResponse(ipRetryAfter);

    let email, password;
    try {
      ({ email, password } = await request.json());
    } catch {
      return new Response(JSON.stringify({ 
        error: 'invalid_body',
        message: 'Invalid request body' 
      }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
      return new Response(JSON.stringify({
        error: 'missing_fields',
        message: 'Email and password are required'
      }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    // Normalize early so DB query, rate limit key, and any downstream logic all
    // operate on the same canonical form.
    email = email.toLowerCase().trim();

    // Email rate limit — after parsing, dual-keyed per OWASP-RATELIMIT-001
    const emailRetryAfter = await applyRateLimit(env.AUTH_KV, 'login', `email:${email}`);
    if (emailRetryAfter) return rateLimitedResponse(emailRetryAfter);

    // Find user with profile, workspace, and subscription using JOINs
    const loginResult = await db.select({
      user: schema.users,
      profile: schema.profiles,
      workspace: schema.workspaces,
      subscription: schema.subscriptions
    })
    .from(schema.users)
    .leftJoin(schema.profiles, eq(schema.profiles.userId, schema.users.id))
    .leftJoin(schema.workspaces, eq(schema.workspaces.ownerId, schema.users.id))
    .leftJoin(schema.subscriptions, eq(schema.subscriptions.workspaceId, schema.workspaces.id))
    .where(eq(schema.users.email, email))
    .get();

    if (!loginResult || !loginResult.user) {
      await bcrypt.compare(String(password), DUMMY_HASH);
      return invalidCredentials();
    }

    const { user, profile } = loginResult;

    // Verify password FIRST — before checking verification status.
    // This prevents an attacker from learning whether an email is registered
    // (and whether it is verified) without first proving knowledge of the password.
    const isPasswordValid = await bcrypt.compare(String(password), user.passwordHash);
    if (!isPasswordValid) return invalidCredentials();

    const subscription = await settleSubscription(db, loginResult.subscription);

    // Check if email is verified — only reachable with the correct password
    if (!user.emailVerified) {
      const now = new Date();
      const isExpired = !user.verificationExpires || user.verificationExpires < now;

      if (isExpired) {
        const resent = await resendVerification(db, request, env, user);
        return new Response(JSON.stringify({
          error: 'email_validation_expired',
          message: resent
            ? 'Your confirmation link has expired. We\'ve sent you a new confirmation email — please check your inbox and confirm your account.'
            : `Your account has not been confirmed yet. ${EMAIL_NOT_SENT_MESSAGE}`
        }), {
          status: 403,
          headers: { 'Content-Type': 'application/json' }
        });
      }

      return new Response(JSON.stringify({
        error: 'email_unverified',
        message: 'Your account has not been confirmed yet. Please check your inbox and complete the verification.'
      }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    // Generate JWT access token (15 min) with iss + aud claims
    if (!env.JWT_PRIVATE_KEY) {
      throw new Error('CRITICAL: JWT_PRIVATE_KEY environment variable is not set');
    }
    const privateKey = await importPKCS8(env.JWT_PRIVATE_KEY, 'RS256');
    const accessToken = await new SignJWT({
        userId: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        plan: subscription?.plan || 'free'
      })
      .setProtectedHeader({ alg: 'RS256' })
      .setIssuedAt()
      .setIssuer('https://moshly.io')
      .setAudience('moshly-api')
      .setExpirationTime('15m')
      .sign(privateKey);

    // Issue refresh token (7 days) stored in KV.
    // issuedAt is recorded so the refresh endpoint can compare it against the
    // rv:{userId} revocation timestamp written by reset-password — this lets a
    // password reset invalidate ALL active sessions, not just the last one.
    const refreshToken = crypto.randomUUID();
    const RT_TTL = 7 * 24 * 3600;
    if (env.AUTH_KV) {
      await env.AUTH_KV.put(
        `rt:${refreshToken}`,
        JSON.stringify({ userId: user.id, issuedAt: Date.now() }),
        { expirationTtl: RT_TTL }
      );
    }

    const isSecure = new URL(request.url).protocol === 'https:';
    const cookieFlags = `HttpOnly${isSecure ? '; Secure' : ''}; SameSite=Strict; Path=/api`;
    const accessCookie  = `moshly_at=${accessToken}; ${cookieFlags}; Max-Age=900`;
    const refreshCookie = `moshly_rt=${refreshToken}; ${cookieFlags}; Max-Age=604800`;

    return new Response(JSON.stringify({
      success: true,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        plan: subscription?.plan || 'free',
        profile: profile ? {
            firstName: profile.firstName,
            lastName: profile.lastName,
            jobTitle: profile.jobTitle,
            organization: profile.organization,
            bio: profile.bio,
            skills: profile.skills,
            location: profile.location,
            uxSettings: profile.uxSettings ? JSON.parse(profile.uxSettings) : null,
            connectedApps: profile.connectedApps ? JSON.parse(profile.connectedApps) : [],
          } : { connectedApps: [], uxSettings: null },
        subscription: subscription ? {
          plan: subscription.plan,
          pdfExportsLimit: subscription.pdfExportsLimit,
          pdfExportsUsed: subscription.pdfExportsUsed,
          aiCreditsLimit: subscription.aiCreditsLimit,
          aiCreditsUsed: subscription.aiCreditsUsed,
          expiresAt: subscription.expiresAt,
        } : null,
      },
    }), {
      status: 200,
      headers: (() => {
        const h = new Headers({ 'Content-Type': 'application/json' });
        h.append('Set-Cookie', accessCookie);
        h.append('Set-Cookie', refreshCookie);
        return h;
      })(),
    });

  } catch (error) {
    console.error('Login error:', error.message);
    return new Response(JSON.stringify({ 
      error: 'server_error',
      message: 'Server error during login' 
    }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    });
  }
}

export async function onRequestOptions({ request }) {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': getAllowedOrigin(request),
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    },
  });
}
