import { getAllowedOrigin, corsOptionsResponse } from '../../_cors';
import { mintAppToken } from '../../_app-token';
import { DAYS_SYNC_AUDIENCE, isDaysOrigin } from '../../days/_auth';
import { BRAIN_AUDIENCE, BRAIN_TOKEN_DAYS, isBrainOrigin } from '../../brain/_auth';

// Tools with no server of their own also get a token for their endpoints on the
// Hub: Days for its data (/api/days/*), Brain for its AI (/api/brain/*). Only for a
// one-time token the hub issued for that tool, redeemed from the tool's own page
// (the browser sets Origin; localhost only when the hub runs locally).
async function toolTokens(env, request, { app, userId, peekEndsAt }) {
  if (app === 'days' && isDaysOrigin(request)) {
    const syncToken = await mintAppToken(env, { userId, audience: DAYS_SYNC_AUDIENCE, scope: 'days:sync', days: 30, peekEndsAt });
    return syncToken ? { syncToken } : {};
  }
  if (app === 'brain' && isBrainOrigin(request)) {
    const appToken = await mintAppToken(env, { userId, audience: BRAIN_AUDIENCE, scope: 'brain:ai', days: BRAIN_TOKEN_DAYS, peekEndsAt });
    return appToken ? { appToken } : {};
  }
  return {};
}

export async function onRequestPost({ request, env }) {
  try {
    const { token } = await request.json();
    if (!token) {
      return new Response(JSON.stringify({ 
        error: 'missing_token',
        message: 'SSO token is required' 
      }), {
        status: 400,
        headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': getAllowedOrigin(request) }
      });
    }

    if (!env.AUTH_KV) {
      console.error('CRITICAL: AUTH_KV is not configured');
      return new Response(JSON.stringify({ 
        error: 'server_error',
        message: 'Internal server error' 
      }), {
        status: 500,
        headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': getAllowedOrigin(request) }
      });
    }

    // 1. Fetch token data from KV
    const kvKey = `sso:${token}`;
    const storedData = await env.AUTH_KV.get(kvKey);

    if (!storedData) {
      return new Response(JSON.stringify({ 
        error: 'invalid_token',
        message: 'Invalid or expired SSO token' 
      }), {
        status: 401,
        headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': getAllowedOrigin(request) }
      });
    }

    // 2. Parse and return the user context
    const ssoData = JSON.parse(storedData);

    // 3. One-time use: Delete the token immediately after verification
    await env.AUTH_KV.delete(kvKey);

    // 4. The tool's own token, for the tools that need one
    const tokens = await toolTokens(env, request, ssoData);

    return new Response(JSON.stringify({
      success: true,
      user: {
        id: ssoData.userId,
        email: ssoData.email,
        name: ssoData.name,
        role: ssoData.role,
        plan: ssoData.plan
      },
      app: ssoData.app ?? null,
      // Opened from the Peek slot: the app must end its session at this time (ms).
      ...(ssoData.peekEndsAt ? { peekEndsAt: ssoData.peekEndsAt } : {}),
      ...tokens
    }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': getAllowedOrigin(request)
      }
    });

  } catch (error) {
    console.error('SSO verification error:', error.message);
    return new Response(JSON.stringify({ 
      error: 'server_error',
      message: 'Failed to verify SSO token' 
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
