// POST /api/patch/block { targetId } → hides both people from each other for good
import { json, fail, requireUser, readBody } from './_shared';

export async function onRequestPost({ request, env }) {
  const auth = await requireUser(request, env, 'patch-swipe');
  if (auth.response) return auth.response;
  const body = await readBody(request);
  const targetId = typeof body?.targetId === 'string' ? body.targetId : '';
  if (!targetId || targetId === auth.userId) return fail('invalid_target', 'Send a valid targetId.');
  const exists = await env.MOSHLY_DB.prepare('SELECT 1 FROM users WHERE id = ?').bind(targetId).first();
  if (!exists) return fail('not_found', 'Unknown user.', 404);
  await env.MOSHLY_DB.prepare('INSERT OR IGNORE INTO patch_blocks (user_id, target_id) VALUES (?, ?)')
    .bind(auth.userId, targetId).run();
  return json({ success: true });
}
