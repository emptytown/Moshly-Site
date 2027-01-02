// What every tool can load: the user's projects and their shows, for the common window
// (MoshlyLoad in emptytown/moshly-modules). Read only; the tool keeps its own copy.
//   GET /api/internal/library?userId=<Moshly user id>
//   → { projects: [{ id, name, type, genre, location, description, website, image, color }], shows: [...] | null, projectsLeft }
// `shows` is null when they can't be read right now; `projectsLeft` is how many more the plan takes (null: unknown). The answer goes to the tool's browser, so the
// team (names and fees) and the notes stay out; Quote reads the team from ./projects.
import { userLibrary, websiteOf } from '../_library';
import { authenticateApp, unauthorizedResponse, jsonResponse } from './_app-auth';

export { websiteOf };

export async function onRequestGet({ request, env }) {
  const caller = await authenticateApp(request, env);
  if (!caller) return unauthorizedResponse();
  const userId = new URL(request.url).searchParams.get('userId');
  if (!userId) return jsonResponse({ error: 'invalid_user_id' }, 400);

  try {
    return jsonResponse(await userLibrary(env, userId, caller.appId));
  } catch (error) {
    console.error('[internal/library] error', { userId, app: caller.appId, error: error.message });
    return jsonResponse({ error: 'server_error' }, 500);
  }
}
