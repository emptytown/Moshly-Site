// GET /api/patch/matches → { matches: [{ ...profile, contacts }] }
import { json, requireUser, publicProfile, contactsOf } from './_shared';

export async function onRequestGet({ request, env }) {
  const auth = await requireUser(request, env, 'patch-feed');
  if (auth.response) return auth.response;
  const { results } = await env.MOSHLY_DB.prepare(
    `SELECT p.*, (SELECT avatar_url FROM users WHERE id = p.user_id) AS avatar, MAX(a.created_at, b.created_at) AS matched_at
     FROM patch_swipes a
     JOIN patch_swipes b ON b.user_id = a.target_id AND b.target_id = a.user_id AND b.decision = 'want'
     JOIN patch_profiles p ON p.user_id = a.target_id
     WHERE a.user_id = ?1 AND a.decision = 'want' AND p.hidden = 0
       AND NOT EXISTS (SELECT 1 FROM patch_blocks x
                       WHERE (x.user_id = ?1 AND x.target_id = p.user_id) OR (x.user_id = p.user_id AND x.target_id = ?1))
     ORDER BY matched_at DESC
     LIMIT 200`
  ).bind(auth.userId).all();
  return json({
    matches: results.map((r) => ({ ...publicProfile(r), contacts: contactsOf(r), matchedAt: r.matched_at })),
  });
}
