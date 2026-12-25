// GET /api/health — is the hub up, with its database and session store? Public, no user data.
// Read by the check in .github/workflows/check-tools.yml.
export async function onRequestGet({ env }) {
  const check = (promise) => promise.then(() => 'up', () => 'down');
  const [database, sessions] = await Promise.all([
    check((async () => env.MOSHLY_DB.prepare('SELECT 1').first())()),
    check((async () => env.AUTH_KV.get('health'))()),
  ]);
  const ok = database === 'up' && sessions === 'up';
  return new Response(JSON.stringify({ ok, database, sessions }), {
    status: ok ? 200 : 503,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}
