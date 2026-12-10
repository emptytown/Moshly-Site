// GET /api/patch/feed → { cards: [...] }
// People whose "does" matches what I seek, that I have not swiped yet, nobody blocked.
// Order: my city first, then people who also seek what I do, then the most recently updated.
import { json, fail, requireUser, publicProfile, ownProfile } from './_shared';

const PAGE = 20;

export async function onRequestGet({ request, env }) {
  const auth = await requireUser(request, env, 'patch-feed');
  if (auth.response) return auth.response;
  const db = env.MOSHLY_DB;
  const me = await ownProfile(db, auth.userId);
  if (!me) return fail('no_profile', 'Create your profile first.', 409);

  const { results } = await db.prepare(
    `SELECT p.*,
       (p.city = ?2) AS same_city,
       EXISTS (SELECT 1 FROM json_each(p.seeks) s WHERE s.value IN (SELECT value FROM json_each(?4))) AS mutual
     FROM patch_profiles p
     WHERE p.user_id <> ?1
       AND p.hidden = 0
       AND EXISTS (SELECT 1 FROM json_each(p.does) d WHERE d.value IN (SELECT value FROM json_each(?3)))
       AND NOT EXISTS (SELECT 1 FROM patch_swipes w WHERE w.user_id = ?1 AND w.target_id = p.user_id)
       AND NOT EXISTS (SELECT 1 FROM patch_blocks b
                       WHERE (b.user_id = ?1 AND b.target_id = p.user_id) OR (b.user_id = p.user_id AND b.target_id = ?1))
     ORDER BY same_city DESC, mutual DESC, p.updated_at DESC
     LIMIT ${PAGE}`
  ).bind(auth.userId, me.city, me.seeks, me.does).all();

  return json({
    cards: results.map((r) => ({ ...publicProfile(r), mutual: !!r.mutual })),
  });
}
