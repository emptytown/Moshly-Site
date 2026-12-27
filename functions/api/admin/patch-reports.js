// GET  /api/admin/patch-reports → open Patch reports, and the profiles hidden now
// POST /api/admin/patch-reports { id, action: 'hide' | 'unhide' | 'dismiss' }
//   hide: hides the reported profile from everyone and closes the report; dismiss: closes it.
// POST /api/admin/patch-reports { targetId, action: 'unhide' }
//   shows a hidden profile again, also when its report is gone (the reporter left Patch).
import { requireGod, json } from './_guard';
import { hiddenKey } from '../patch/_shared';

export async function onRequestGet({ request, env }) {
  const { response } = await requireGod(request, env);
  if (response) return response;
  const { results } = await env.MOSHLY_DB.prepare(
    `SELECT r.id, r.reason, r.created_at, r.target_id, t.email AS target_email,
            p.display_name AS target_name, p.hidden AS target_hidden, p.bio AS target_bio, ru.email AS reporter_email
     FROM patch_reports r
     JOIN users t ON t.id = r.target_id
     JOIN users ru ON ru.id = r.reporter_id
     LEFT JOIN patch_profiles p ON p.user_id = r.target_id
     WHERE r.resolved_at IS NULL
     ORDER BY r.created_at DESC
     LIMIT 200`
  ).all();
  const hidden = await env.MOSHLY_DB.prepare(
    `SELECT p.user_id AS id, p.display_name AS name, u.email
     FROM patch_profiles p JOIN users u ON u.id = p.user_id
     WHERE p.hidden = 1 ORDER BY p.display_name LIMIT 200`
  ).all();
  return json({ reports: results, hidden: hidden.results });
}

export async function onRequestPost({ request, env }) {
  const { response } = await requireGod(request, env);
  if (response) return response;
  let body;
  try { body = await request.json(); } catch { body = null; }
  const action = body?.action;
  if (action === 'unhide' && typeof body.targetId === 'string' && body.targetId) {
    await env.MOSHLY_DB.prepare('UPDATE patch_profiles SET hidden = 0 WHERE user_id = ?').bind(body.targetId).run();
    await env.AUTH_KV?.delete(hiddenKey(body.targetId));
    return json({ success: true });
  }
  const id = Number(body?.id);
  if (!Number.isInteger(id) || !['hide', 'unhide', 'dismiss'].includes(action)) {
    return json({ error: 'invalid_body', message: 'Send id and action (hide, unhide or dismiss).' }, 400);
  }
  const db = env.MOSHLY_DB;
  const report = await db.prepare('SELECT target_id FROM patch_reports WHERE id = ?').bind(id).first();
  if (!report) return json({ error: 'not_found', message: 'Report not found.' }, 404);
  const ops = [db.prepare('UPDATE patch_reports SET resolved_at = CURRENT_TIMESTAMP WHERE id = ?').bind(id)];
  if (action !== 'dismiss') {
    ops.push(db.prepare('UPDATE patch_profiles SET hidden = ? WHERE user_id = ?').bind(action === 'hide' ? 1 : 0, report.target_id));
  }
  await db.batch(ops);
  if (action === 'unhide') await env.AUTH_KV?.delete(hiddenKey(report.target_id));
  return json({ success: true });
}
