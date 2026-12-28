// GET /api/admin/tools             → the tools to check, and the last alert emailed
// GET /api/admin/tools?name=Quote  → opens that one now: { name, problem: null | 'code 503' | … }
// One request per tool, so the page shows each answer as it arrives: a sleeping server takes seconds.
import { requireGod, json } from './_guard';
import { onRequestGet as health } from '../health';
import { LAST_ALERT_KEY } from '../internal/alert';
import { CHECKS, probe } from '../../../workers/check-tools/src/index.js';

export async function onRequestGet({ request, env }) {
  const { response } = await requireGod(request, env);
  if (response) return response;

  const name = new URL(request.url).searchParams.get('name');
  if (!name) {
    const lastAlert = await env.AUTH_KV.get(LAST_ALERT_KEY);
    return json({ tools: CHECKS.map(([tool]) => tool), lastAlert: lastAlert ? JSON.parse(lastAlert) : null });
  }

  const found = CHECKS.find(([tool]) => tool === name);
  if (!found) return json({ error: 'not_found', message: 'Unknown tool.' }, 404);
  const [, url, expected] = found;
  // Moshly is this very site: ask it directly instead of over the network.
  if (name === 'Moshly') {
    const { ok, database, sessions } = await (await health({ env })).json();
    return json({ name, problem: ok ? null : `database ${database}, sessions ${sessions}` });
  }
  return json({ name, problem: await probe(url, expected) });
}
