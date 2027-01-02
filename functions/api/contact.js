import { applyRateLimit, getClientIp, rateLimitedResponse } from './_rate-limit';
import { getAllowedOrigin } from './_cors';
import { emailPage, rowsHtml } from './_email_layout';

const RESEND_API = 'https://api.resend.com/emails';
const MAX_MESSAGE_LENGTH = 2000;
const MAX_NAME_LENGTH = 100;

const ALLOWED_SUBJECTS = [
  'Plan question',
  'Custom deal',
  'Technical support',
  'Partnership',
  'Other',
];

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

async function sendViaResend(apiKey, payload) {
  const response = await fetch(RESEND_API, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const result = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(result.message || result.error || `Resend error ${response.status}`);
  }

  return result;
}

function buildTeamNotificationHtml(origin, name, email, subject, message) {
  return emailPage({
    origin,
    label: 'Contact form',
    title: 'New message',
    body: rowsHtml([['Name', name], ['Email', email], ['Subject', subject], ['Message', message], ['Time', new Date().toISOString()]]),
  });
}

export async function onRequestPost({ request, env }) {
  // Rate limit: 5 submissions per 15 min per IP
  const clientIp = getClientIp(request);
  const retryAfter = await applyRateLimit(env.AUTH_KV, 'contact', clientIp);
  if (retryAfter) return rateLimitedResponse(retryAfter);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid request body' }, 400);
  }

  // A field people cannot see: only a bot fills it in
  if (body.website) return json({ success: true });

  const name    = String(body.name    || '').trim().slice(0, MAX_NAME_LENGTH);
  const email   = String(body.email   || '').trim().toLowerCase();
  const subject = String(body.subject || '').trim();
  const message = String(body.message || '').trim().slice(0, MAX_MESSAGE_LENGTH);

  if (!name)                          return json({ 
    error: 'missing_name',
    message: 'Name is required' 
  }, 400);
  if (!isValidEmail(email))           return json({ 
    error: 'invalid_email',
    message: 'A valid email is required' 
  }, 400);
  if (!ALLOWED_SUBJECTS.includes(subject)) return json({ 
    error: 'invalid_subject',
    message: 'Invalid subject' 
  }, 400);
  if (!message || message.length < 10) return json({ 
    error: 'invalid_message',
    message: 'Message must be at least 10 characters' 
  }, 400);

  const apiKey    = env.RESEND_API_KEY;
  const fromEmail = env.RESEND_FROM_EMAIL || 'noreply@moshly.io';
  const notifyTo  = env.CONTACT_NOTIFY_TO || 'hello@moshly.io';

  if (!apiKey) {
    console.error('Contact form failed: RESEND_API_KEY not configured');
    return json({ 
      error: 'service_error',
      message: 'Email service is not configured' 
    }, 500);
  }

  if (await applyRateLimit(env.AUTH_KV, 'contact-all', 'all')) {
    console.error('Contact form closed until tomorrow: daily limit reached');
    return json({
      error: 'too_many_requests',
      message: 'The form is busy right now. Please write to hello@moshly.io instead.'
    }, 429);
  }

  try {
    // Only to us. Nothing goes to the address typed in the form: anybody can type somebody
    // else's, and the form would send them whatever was written, signed by Moshly.
    await sendViaResend(apiKey, {
      from: `Moshly Contact <${fromEmail}>`,
      to: [notifyTo],
      reply_to: email,
      subject: `Contact: ${subject} — ${name}`,
      html: buildTeamNotificationHtml(new URL(request.url).origin, name, email, subject, message),
      text: `New contact\nName: ${name}\nEmail: ${email}\nSubject: ${subject}\nMessage: ${message}\nTime: ${new Date().toISOString()}`,
    });

    console.info('Contact form submitted', { name, email: '[redacted]', subject });

    return json({ success: true });
  } catch (err) {
    console.error('Contact form email failed:', { error: err.message });
    return json({ 
      error: 'server_error',
      message: 'Failed to send message. Please try again.' 
    }, 500);
  }
}

export async function onRequestOptions({ request }) {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': getAllowedOrigin(request),
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    },
  });
}
