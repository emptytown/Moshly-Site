// POST /api/internal/alert { subject, text } — emails the owner that something is down or back.
// Only for the check in workers/check-tools. Its secret works here and nowhere else: KV key
// `alertsecret:<secret>` holds the one address the alerts go to.
// Under the tools that are down it adds instructions to paste into an AI (_ai-instructions.js).
// The last alert sent is kept for the Admin page (GET /api/admin/tools).
import { unauthorizedResponse, jsonResponse } from './_app-auth';
import { aiInstructions } from '../_ai-instructions.js';

export const LAST_ALERT_KEY = 'tools:last-alert';

// The check writes one line per tool that is down: "Quote (https://…): code 503".
function withInstructions(text) {
  const problems = [...text.matchAll(/^(.+?) \((https:\/\/\S+)\): (.+)$/gm)]
    .map(([, name, url, problem]) => ({ name, url, problem }));
  if (!problems.length) return text;
  return `${text}\n\nTo fix it, copy everything below this line into your AI.\n----------\n\n${aiInstructions(problems)}`;
}

export async function onRequestPost({ request, env }) {
  const secret = (request.headers.get('Authorization') || '').replace(/^Bearer /, '').trim();
  const to = secret && (await env.AUTH_KV.get(`alertsecret:${secret}`));
  if (!to) return unauthorizedResponse();

  const body = await request.json().catch(() => null);
  const subject = String(body?.subject || '').slice(0, 200);
  const text = String(body?.text || '').slice(0, 5000);
  if (!subject || !text) return jsonResponse({ error: 'invalid_request' }, 400);

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.RESEND_FROM_EMAIL || 'Moshly <hello@moshly.io>', to: [to], subject, text: withInstructions(text) }),
  }).catch(() => null);
  if (!res?.ok) {
    console.error('Alert email failed', res?.status);
    return jsonResponse({ error: 'email_failed' }, 502);
  }
  // The email is what matters: a failed write here must not make the check send it again.
  await env.AUTH_KV.put(LAST_ALERT_KEY, JSON.stringify({ subject, text, at: new Date().toISOString() }))
    .catch((err) => console.error('Last alert not saved', err));
  return jsonResponse({ ok: true });
}
