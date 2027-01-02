import { listSubscribers } from '../_newsletter';
import { requireGod, json } from './_guard';

// GET /api/admin/newsletter — who asked for news by email, newest first, and how many have not confirmed their address yet.
export async function onRequestGet({ request, env }) {
  const { response } = await requireGod(request, env);
  if (response) return response;
  try {
    return json(await listSubscribers(env.MOSHLY_DB));
  } catch (err) {
    console.error('[admin] newsletter list failed', { error: err.message });
    return json({ error: 'server_error', message: 'Could not load the mailing list.' }, 500);
  }
}
