import { drizzle } from 'drizzle-orm/d1';
import * as schema from '../db/schema';
import { eq } from 'drizzle-orm';
import { applyRateLimit, getClientIp, rateLimitedResponse } from './_rate-limit';
import { corsOptionsResponse } from './_cors';
import { langOf, sha256Hex } from './_email_utils';
import { actionEmail } from './_email_layout';

const RESEND_API_BASE = 'https://api.resend.com';

const TEXTS = {
  en: {
    subject: 'Reset your Moshly password',
    title: 'Choose a new password',
    intro: [
      'Hello,',
      'We received a request to reset the password of the Moshly account with this email address. Use the button below to choose a new one.',
      'Once you save it, every device that was logged in to your account has to log in again.',
    ],
    button: 'Choose a new password',
    linkHint: 'Button not working? Copy this link into your browser:',
    notes: [
      'The link works for 1 hour. After that, ask for a new one on the login page with “Forgot password?”.',
      'Pick a password that you don’t use anywhere else. We will never ask you for it by email, by message or on the phone.',
      "If you didn't ask for this, you can safely ignore this email: your password stays the same. If these emails keep coming, write to us and we will look into it.",
    ],
  },
  pt: {
    subject: 'Escolhe uma nova password do Moshly',
    title: 'Escolhe uma nova password',
    intro: [
      'Olá,',
      'Recebemos um pedido para mudar a password da conta Moshly com este email. Carrega no botão para escolheres uma nova.',
      'Depois de a guardares, todos os dispositivos com sessão iniciada na tua conta têm de voltar a entrar.',
    ],
    button: 'Escolher nova password',
    linkHint: 'O botão não funciona? Copia este link para o browser:',
    notes: [
      'O link é válido durante 1 hora. Depois disso, pede um novo na página de login, em “Esqueceste-te da password?”.',
      'Escolhe uma password que não uses em mais lado nenhum. Nunca ta vamos pedir por email, por mensagem ou por telefone.',
      'Se não foste tu a pedir, ignora este email: a tua password continua a mesma. Se continuares a receber estes emails, escreve-nos e vemos o que se passa.',
    ],
  },
};

export async function onRequestPost({ request, env }) {
  const db = drizzle(env.MOSHLY_DB);

  try {
    // IP rate limit first — before body parse — so malformed requests still count (F-11)
    const clientIp = getClientIp(request);
    const ipRetryAfter = await applyRateLimit(env.AUTH_KV, 'forgot-password', `ip:${clientIp}`);
    if (ipRetryAfter) return rateLimitedResponse(ipRetryAfter);

    let email;
    try {
      ({ email } = await request.json());
    } catch {
      return new Response(JSON.stringify({ 
        error: 'invalid_body',
        message: 'Invalid request body' 
      }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    if (typeof email !== 'string' || !email.trim()) {
      return new Response(JSON.stringify({
        error: 'missing_fields',
        message: 'Email is required'
      }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    email = email.toLowerCase().trim();

    // Email rate limit — after parsing, to prevent email bombing
    const emailRetryAfter = await applyRateLimit(env.AUTH_KV, 'forgot-password', `email:${email}`);
    if (emailRetryAfter) return rateLimitedResponse(emailRetryAfter);

    // Check if user exists
    const user = await db.select({ 
      id: schema.users.id
    }).from(schema.users).where(eq(schema.users.email, email)).get();

    // Always return success to prevent user enumeration
    // Only proceed if user exists
    if (!user) {
      return new Response(JSON.stringify({
        success: true,
        message: 'If an account exists with that email, a reset link has been sent.'
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    // Generate plain token (sent in email), store only its SHA-256 hash in DB
    const resetToken = crypto.randomUUID();
    const resetTokenHash = await sha256Hex(resetToken);
    const expiresAt = new Date(Date.now() + 3600000); // 1 hour

    await db.update(schema.users)
      .set({
        resetToken: resetTokenHash,
        resetExpires: expiresAt
      })
      .where(eq(schema.users.id, user.id))
      .run();

    // Email Integration
    const apiKey = env.RESEND_API_KEY;
    // Use the same RESEND_FROM_EMAIL default as sendVerificationEmail to ensure
    // a single verified sender domain covers all outbound email.
    const fromEmail = env.RESEND_FROM_EMAIL || 'Moshly <hello@moshly.io>';

    if (apiKey) {
      const origin = new URL(request.url).origin;
      const lang = langOf(request);
      const texts = TEXTS[lang];
      const { html, text } = actionEmail({
        ...texts,
        lang,
        origin,
        url: `${origin}/reset-password.html?token=${resetToken}${lang === 'en' ? '' : `&lang=${lang}`}`,
      });

      const resendRes = await fetch(`${RESEND_API_BASE}/emails`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [email],
          subject: texts.subject,
          html,
          text
        })
      }).catch((err) => new Response(err.message, { status: 503 })); // same answer as an unknown email
      if (!resendRes.ok) {
        const resendBody = await resendRes.text();
        console.error('forgot-password: Resend API error', { status: resendRes.status, to: email, from: fromEmail, body: resendBody });
      } else {
        console.log('forgot-password: reset email sent', { to: email });
      }
    } else {
      console.error('forgot-password: RESEND_API_KEY is not set — email not sent', { to: email });
    }

    return new Response(JSON.stringify({
      success: true,
      message: 'If an account exists with that email, a reset link has been sent.'
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });

  } catch (error) {
    console.error('Forgot password error:', error);
    return new Response(JSON.stringify({ 
      error: 'server_error',
      message: 'An internal server error occurred' 
    }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    });
  }
}

export const onRequestOptions = ({ request }) => corsOptionsResponse(request, 'POST, OPTIONS');
