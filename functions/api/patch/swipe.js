// POST /api/patch/swipe { targetId, like } → { match: false } | { match: true, person: {..., contacts} }
// Swipe right = like, left = pass. A match is two likes; only then are contacts shown.
import { json, fail, requireUser, readBody, publicProfile, contactsOf, ownProfile, isBlocked } from './_shared';

export async function onRequestPost({ request, env }) {
  const auth = await requireUser(request, env, 'patch-swipe');
  if (auth.response) return auth.response;
  const body = await readBody(request);
  const targetId = typeof body?.targetId === 'string' ? body.targetId : '';
  if (!targetId || typeof body.like !== 'boolean') return fail('invalid_body', 'Send targetId and like.');
  if (targetId === auth.userId) return fail('invalid_target', 'That is you.');

  const db = env.MOSHLY_DB;
  if (!(await ownProfile(db, auth.userId))) return fail('no_profile', 'Create your profile first.', 409);
  const target = await ownProfile(db, targetId);
  if (!target || target.hidden || (await isBlocked(db, auth.userId, targetId))) {
    return fail('not_found', 'This profile is no longer available.', 404);
  }

  await db.prepare(
    `INSERT INTO patch_swipes (user_id, target_id, liked) VALUES (?1, ?2, ?3)
     ON CONFLICT(user_id, target_id) DO UPDATE SET liked = excluded.liked, created_at = CURRENT_TIMESTAMP`
  ).bind(auth.userId, targetId, body.like ? 1 : 0).run();

  if (!body.like) return json({ match: false });
  const back = await db.prepare('SELECT 1 FROM patch_swipes WHERE user_id = ? AND target_id = ? AND liked = 1')
    .bind(targetId, auth.userId).first();
  if (!back) return json({ match: false });
  return json({ match: true, person: { ...publicProfile(target), contacts: contactsOf(target) } });
}
