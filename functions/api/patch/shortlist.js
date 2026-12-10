// GET /api/patch/shortlist → { people: [...] }
// My private "Might interest" list. Contacts only for people whose setting is show_contacts = 'shortlist';
// everyone else's come only with a match.
// Move someone on with POST /api/patch/swipe (want or pass).
import { json, requireUser, publicProfile, contactsOf } from './_shared';

export async function onRequestGet({ request, env }) {
  const auth = await requireUser(request, env, 'patch-feed');
  if (auth.response) return auth.response;
  const { results } = await env.MOSHLY_DB.prepare(
    `SELECT p.*, (SELECT avatar_url FROM users WHERE id = p.user_id) AS avatar
     FROM patch_swipes w
     JOIN patch_profiles p ON p.user_id = w.target_id
     WHERE w.user_id = ?1 AND w.decision = 'maybe' AND p.hidden = 0
       AND NOT EXISTS (SELECT 1 FROM patch_blocks x
                       WHERE (x.user_id = ?1 AND x.target_id = p.user_id) OR (x.user_id = p.user_id AND x.target_id = ?1))
     ORDER BY w.created_at DESC
     LIMIT 200`
  ).bind(auth.userId).all();
  return json({
    people: results.map((r) => ({ ...publicProfile(r), ...(r.show_contacts === 'shortlist' ? { contacts: contactsOf(r) } : {}) })),
  });
}
