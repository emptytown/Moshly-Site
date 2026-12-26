// POST /api/patch/swipe { targetId, decision: 'want' | 'maybe' | 'pass' }
//   → { match: false } | { match: true, person: {..., contacts} }
// Two levels. The feed has two swipes only: right = 'maybe' (my private shortlist; they never know),
// left = 'pass' (hidden from my feed for my pass_for setting: week, month, year or forever).
// From the shortlist, the same call moves someone on to 'pass' or 'want'; 'want' needs them on the
// shortlist first. Both 'want' = a match, and only then are contacts shown.
import { json, fail, requireUser, readBody, publicProfile, contactsOf, ownProfile, isBlocked, DECISIONS, PASS_FOR } from './_shared';

export async function onRequestPost({ request, env }) {
  const auth = await requireUser(request, env, 'patch-swipe');
  if (auth.response) return auth.response;
  const body = await readBody(request);
  const targetId = typeof body?.targetId === 'string' ? body.targetId : '';
  const decision = body?.decision;
  if (!targetId || !DECISIONS.includes(decision)) return fail('invalid_body', 'Send targetId and decision (want, maybe or pass).');
  if (targetId === auth.userId) return fail('invalid_target', 'That is you.');

  const db = env.MOSHLY_DB;
  const me = await ownProfile(db, auth.userId);
  if (!me) return fail('no_profile', 'Create your profile first.', 409);
  const target = await ownProfile(db, targetId);
  if (!target || target.hidden || (await isBlocked(db, auth.userId, targetId))) {
    return fail('not_found', 'This profile is no longer available.', 404);
  }

  if (decision === 'want') {
    const listed = await db.prepare("SELECT 1 FROM patch_swipes WHERE user_id = ? AND target_id = ? AND decision IN ('maybe', 'want')")
      .bind(auth.userId, targetId).first();
    if (!listed) return fail('not_shortlisted', 'Swipe right first: people go to your shortlist before you can want them.', 409);
  }

  const days = decision === 'pass' ? PASS_FOR[me.pass_for in PASS_FOR ? me.pass_for : 'month'] : null;
  const hideUntil = decision === 'pass' && days !== null
    ? new Date(Date.now() + days * 86400000).toISOString().replace('T', ' ').slice(0, 19)
    : null;

  await db.prepare(
    `INSERT INTO patch_swipes (user_id, target_id, decision, hide_until) VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT(user_id, target_id) DO UPDATE SET
       decision = CASE WHEN excluded.decision = 'maybe' AND decision = 'want' THEN 'want' ELSE excluded.decision END,
       hide_until = excluded.hide_until, created_at = CURRENT_TIMESTAMP`
  ).bind(auth.userId, targetId, decision, hideUntil).run();

  if (decision !== 'want') return json({ match: false });
  const back = await db.prepare("SELECT 1 FROM patch_swipes WHERE user_id = ? AND target_id = ? AND decision = 'want'")
    .bind(targetId, auth.userId).first();
  if (!back) return json({ match: false });
  return json({ match: true, person: { ...publicProfile(target), contacts: contactsOf(target) } });
}
