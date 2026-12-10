// POST /api/patch/report { targetId, reason } → files a report for the admin and blocks the person
import { json, fail, requireUser, readBody } from './_shared';

export async function onRequestPost({ request, env }) {
  const auth = await requireUser(request, env, 'patch-report');
  if (auth.response) return auth.response;
  const body = await readBody(request);
  const targetId = typeof body?.targetId === 'string' ? body.targetId : '';
  if (!targetId || targetId === auth.userId) return fail('invalid_target', 'Send a valid targetId.');
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : '';
  const db = env.MOSHLY_DB;
  const exists = await db.prepare('SELECT 1 FROM patch_profiles WHERE user_id = ?').bind(targetId).first();
  if (!exists) return fail('not_found', 'This profile is no longer available.', 404);
  await db.batch([
    db.prepare('INSERT INTO patch_reports (reporter_id, target_id, reason) VALUES (?, ?, ?)').bind(auth.userId, targetId, reason),
    db.prepare('INSERT OR IGNORE INTO patch_blocks (user_id, target_id) VALUES (?, ?)').bind(auth.userId, targetId),
  ]);
  return json({ success: true });
}
