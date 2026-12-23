import { verifyJWT } from '../../_middleware_auth';
import { getAllowedOrigin, corsOptionsResponse } from '../../_cors';
import { drizzle } from 'drizzle-orm/d1';
import { eq } from 'drizzle-orm';
import * as schema from '../../../db/schema';
import { APP_TIERS, normalizeAppSlug, paidAppSlots } from '../../_plans';
import { getAppAccess, parseAppList } from '../../_slots';
import { settleSubscription } from '../../_subscription';

// Body { app: "<slug>" }: the app this one-time token is for (required). It is
// returned by /api/auth/sso/verify so the app can check the token was issued
// for it, and it decides whether Days gets a sync token.
async function requestedApp(request) {
  const text = await request.text().catch(() => '');
  let body = {};
  if (text) {
    try { body = JSON.parse(text); } catch { return { error: 'invalid_body', message: 'Invalid request body' }; }
  }
  if (body?.app === undefined || body?.app === null || body.app === '') {
    return { error: 'missing_app', message: 'Say which tool the sign-in is for' };
  }
  const app = normalizeAppSlug(body.app);
  return APP_TIERS[app] ? { app } : { error: 'unknown_app', message: 'Unknown tool' };
}

// A paid app needs a paid plan with that app connected (a slot), or to be in the
// Peek slot (24 h). Free apps are
// open to everyone; god accounts open everything. Read from the database, not
// the 15-minute token, so a plan that just ended or a disconnected app counts.
async function canOpen(env, userId, app) {
  if (APP_TIERS[app] !== 'paid') return { ok: true };
  const db = drizzle(env.MOSHLY_DB);
  const row = await db.select({ user: schema.users, profile: schema.profiles, subscription: schema.subscriptions })
    .from(schema.users)
    .leftJoin(schema.profiles, eq(schema.profiles.userId, schema.users.id))
    .leftJoin(schema.workspaces, eq(schema.workspaces.ownerId, schema.users.id))
    .leftJoin(schema.subscriptions, eq(schema.subscriptions.workspaceId, schema.workspaces.id))
    .where(eq(schema.users.id, userId))
    .get();
  if (!row?.user) return { ok: false, error: 'unauthorized' };
  if (row.user.role === 'god') return { ok: true };

  const subscription = await settleSubscription(db, row.subscription);
  const plan = subscription?.plan || 'free';
  const connected = parseAppList(row.profile?.connectedApps);
  const access = await getAppAccess(env, { userId, role: row.user.role, plan, connected });
  if (access.open.includes(app)) return { ok: true };
  if (access.peek?.app === app) return { ok: true, peekEndsAt: access.peek.endsAt };
  if (paidAppSlots(plan, row.user.role) === 0) return { ok: false, error: 'plan_required', plan };
  if (connected.includes(app)) return { ok: false, error: 'over_plan_slots', plan };
  return { ok: false, error: 'app_not_connected', plan };
}

export async function onRequestPost({ request, env }) {
  // 1. Verify Authentication
  const payload = await verifyJWT(request, env);
  if (!payload) {
    return new Response(JSON.stringify({ 
      error: 'unauthorized',
      message: 'Unauthorized' 
    }), {
      status: 401,
      headers: { 
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': getAllowedOrigin(request)
      }
    });
  }

  const { app, error, message } = await requestedApp(request);
  if (error) {
    return new Response(JSON.stringify({ error, message }), {
      status: 400,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': getAllowedOrigin(request)
      }
    });
  }

  try {
    const access = await canOpen(env, payload.userId, app);
    if (!access.ok) {
      console.info('[sso] app refused', { userId: payload.userId, app, reason: access.error });
      return new Response(JSON.stringify({
        error: access.error,
        app,
        message: access.error === 'plan_required'
          ? 'This tool is part of the paid plans. Upgrade your plan to open it.'
          : access.error === 'app_not_connected'
            ? 'Connect this tool in your dashboard to open it.'
          : access.error === 'over_plan_slots'
            ? 'You have more tools connected than your plan includes. Upgrade your plan to open this one.'
            : 'Unauthorized'
      }), {
        status: access.error === 'unauthorized' ? 401 : 403,
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': getAllowedOrigin(request)
        }
      });
    }

    // 2. Generate SSO Token (Short-lived, one-time use)
    const ssoToken = crypto.randomUUID();
    const SSO_TTL = 60; // 60 seconds as per plan

    // 3. Store in KV (Hub side Registry)
    // We store the user's essential context for verification later
    const ssoData = {
      userId: payload.userId,
      email: payload.email,
      name: payload.name,
      role: payload.role,
      plan: payload.plan,
      app,
      ...(access.peekEndsAt ? { peekEndsAt: access.peekEndsAt } : {}),
      generatedAt: Date.now()
    };

    if (env.AUTH_KV) {
      await env.AUTH_KV.put(`sso:${ssoToken}`, JSON.stringify(ssoData), { expirationTtl: SSO_TTL });
    } else {
      console.error('CRITICAL: AUTH_KV is not configured');
      throw new Error('KV storage not available');
    }

    // 4. Return the token
    return new Response(JSON.stringify({
      success: true,
      token: ssoToken,
      expiresIn: SSO_TTL
    }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': getAllowedOrigin(request)
      }
    });

  } catch (error) {
    console.error('SSO Token generation error:', error.message);
    return new Response(JSON.stringify({ 
      error: 'server_error',
      message: 'Failed to generate SSO token' 
    }), {
      status: 500,
      headers: { 
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': getAllowedOrigin(request)
      }
    });
  }
}

export async function onRequestOptions({ request }) {
  return corsOptionsResponse(request, 'POST, OPTIONS');
}
