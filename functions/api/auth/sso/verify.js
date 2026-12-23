import { getAllowedOrigin, corsOptionsResponse } from '../../_cors';
import { SignJWT, importPKCS8 } from 'jose';
import { isDaysOrigin } from '../../days/_auth';

// Moshly Days keeps its data on the Hub (/api/days/sync). When Days completes
// SSO it also gets a sync token: RS256, scoped to that endpoint only, 30 days.
// Only for a token the hub issued for Days, redeemed from the Days page itself
// (the browser sets Origin; localhost only when the hub runs locally).
// In the Peek slot it ends with the 24 hours.
async function mintDaysSyncToken(env, userId, peekEndsAt) {
  if (!env.JWT_PRIVATE_KEY || !userId) return undefined;
  try {
    const key = await importPKCS8(env.JWT_PRIVATE_KEY, 'RS256');
    return await new SignJWT({ scope: 'days:sync' })
      .setProtectedHeader({ alg: 'RS256' })
      .setIssuer('https://moshly.io')
      .setAudience('moshly-days-sync')
      .setSubject(String(userId))
      .setIssuedAt()
      .setExpirationTime(peekEndsAt ? Math.floor(peekEndsAt / 1000) : '30d')
      .sign(key);
  } catch (err) {
    console.error('Days sync token error:', err.message);
    return undefined; // SSO still succeeds without sync
  }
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

    // 4. Days only: a token for its data sync endpoint
    const syncToken = ssoData.app === 'days' && isDaysOrigin(request)
      ? await mintDaysSyncToken(env, ssoData.userId, ssoData.peekEndsAt)
      : undefined;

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
      ...(syncToken ? { syncToken } : {})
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
