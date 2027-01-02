import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { actionEmail } from './_email_layout';

/** The language chosen in Moshly (cookie moshly_lang, see moshly-lang.js): the page that asks for the email sends it. */
export function langOf(request) {
  return /(?:^|;\s*)moshly_lang=pt\b/.test(request.headers.get('Cookie') || '') ? 'pt' : 'en';
}

/** How long a confirmation link works. The texts below say it too. */
export const VERIFICATION_LINK_MS = 24 * 60 * 60 * 1000;

const VERIFICATION_TEXTS = {
  en: {
    subject: 'Confirm your Moshly account',
    title: 'Confirm your email',
    hello: 'Hello',
    someone: 'there',
    intro: [
      'Thanks for joining Moshly. If it was you who signed up, confirm your email and your account is ready.',
    ],
    button: 'Confirm my account',
    after: [
      'You can start with three free tools: Tonic finds the key and tempo of any track, Hz is a tuner, and Time is a big clock for the stage. There are also tools for budgets, merch and roadbooks.',
    ],
    linkHint: 'Button not working? Copy this link into your browser:',
    notes: [
      'The link works for 24 hours. If it has expired, open it anyway and we will send you a new one.',
      "Didn't sign up? You can safely ignore this email.",
    ],
  },
  pt: {
    subject: 'Confirma a tua conta Moshly',
    title: 'Confirma o teu email',
    hello: 'Olá',
    someone: '',
    intro: [
      'Obrigado por te juntares ao Moshly. Se foste tu que criaste a conta, confirma o teu email e a conta fica pronta.',
    ],
    button: 'Confirmar a minha conta',
    after: [
      'Podes começar com três ferramentas grátis: o Tonic descobre o tom e o tempo de qualquer música, o Hz é um afinador e o Time é um relógio grande para o palco. Também há ferramentas para orçamentos, merch e roadbooks.',
    ],
    linkHint: 'O botão não funciona? Copia este link para o browser:',
    notes: [
      'O link é válido durante 24 horas. Se já tiver expirado, abre-o na mesma e enviamos-te um novo.',
      'Não criaste uma conta? Ignora este email.',
    ],
  },
};

export async function sha256Hex(input) {
  const buffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buffer)).map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function sendVerificationEmail(request, env, email, name, verificationToken) {
  const apiKey = env.RESEND_API_KEY;
  const fromEmail = env.RESEND_FROM_EMAIL || 'Moshly <hello@moshly.io>';

  if (!apiKey) {
    console.error('sendVerificationEmail: RESEND_API_KEY is not set — email not sent', { to: email });
    return false;
  }

  try {
    const lang = langOf(request);
    const texts = VERIFICATION_TEXTS[lang];
    const greeting = `${texts.hello} ${name || texts.someone}`.trim();
    const origin = new URL(request.url).origin;
    const { html, text } = actionEmail({
      ...texts,
      lang,
      origin,
      intro: [`${greeting},`, ...texts.intro],
      url: `${origin}/confirm.html?token=${verificationToken}${lang === 'en' ? '' : `&lang=${lang}`}`,
    });

    const resendRes = await fetch('https://api.resend.com/emails', {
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
    });

    if (!resendRes.ok) {
      const body = await resendRes.text();
      console.error('sendVerificationEmail: Resend API error', { status: resendRes.status, to: email, from: fromEmail, body });
      return false;
    }

    console.log('sendVerificationEmail: sent', { to: email });
    return true;
  } catch (emailError) {
    console.error('sendVerificationEmail: network error', { error: emailError.message, to: email });
    return false;
  }
}

/**
 * Centrally handle re-sending verification email.
 * Generates a new token, hashes it, updates the DB, and sends the email.
 * Returns whether the email was accepted for sending.
 */
export async function resendVerification(db, request, env, user) {
  const verificationToken = crypto.randomUUID();
  const verificationTokenHash = await sha256Hex(verificationToken);
  const verificationExpires = new Date(Date.now() + VERIFICATION_LINK_MS);

  await db.update(schema.users)
    .set({ 
      verificationToken: verificationTokenHash,
      verificationExpires: verificationExpires
    })
    .where(eq(schema.users.id, user.id))
    .run();

  const sent = await sendVerificationEmail(request, env, user.email, user.name, verificationToken);
  if (!sent) await expireVerification(db, user.id);
  return sent;
}

/**
 * The confirmation email could not be sent, so nobody has the link: mark it as
 * expired, and the next login sends a new one instead of saying "check your
 * inbox" for a day.
 */
export async function expireVerification(db, userId) {
  await db.update(schema.users)
    .set({ verificationExpires: new Date(0) })
    .where(eq(schema.users.id, userId))
    .run();
}

export const EMAIL_NOT_SENT_MESSAGE = 'We couldn’t send the confirmation email right now. Please try to log in again in a few minutes and we’ll send you a new one.';
