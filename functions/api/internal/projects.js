import { drizzle } from 'drizzle-orm/d1';
import { and, eq } from 'drizzle-orm';
import * as schema from '../../db/schema';
import { corsOptionsResponse } from '../_cors';
import { roomForProject } from '../_new-project';
import { cleanColor, ensureProjectSetup, saveProjectSetup } from '../_project-setup';
import { authenticateApp, unauthorizedResponse, jsonResponse } from './_app-auth';

function tryParseJSON(value, fallback) {
  if (!value) return fallback;
  try { return JSON.parse(value); } catch { return fallback; }
}

export async function onRequestGet({ request, env }) {
  // Same check as every internal route: per-app secret (KV) or MOSHLY_INTERNAL_SECRET.
  const caller = await authenticateApp(request, env);
  if (!caller) return unauthorizedResponse();

  const url = new URL(request.url);
  const userId = url.searchParams.get('userId');

  if (!userId || typeof userId !== 'string') {
    return jsonResponse({ error: 'invalid_user_id' }, 400);
  }

  const db = drizzle(env.MOSHLY_DB);

  try {
    const results = await db.select()
      .from(schema.projects)
      .where(eq(schema.projects.ownerId, userId))
      .all();

    const projects = results.map(p => ({
      id: p.id,
      name: p.name,
      type: p.type,
      team: tryParseJSON(p.team, []),
      extraFields: tryParseJSON(p.extraFields, []),
      aiContextRules: tryParseJSON(p.aiContextRules, []),
    }));

    return jsonResponse({ success: true, projects });
  } catch (error) {
    console.error('[internal/projects] Fetch error:', { error: error.message, userId });
    return jsonResponse({ error: 'server_error' }, 500);
  }
}

const text = (value, max) => String(value ?? '').trim().slice(0, max);

/**
 * A new project made inside a tool: { userId, name, color?, notes? }. The rest is filled in on the Account page,
 * which reminds the user until they save it there.
 * A project with that name is given back as it is, so a repeated request never makes two.
 */
export async function onRequestPost({ request, env }) {
  const caller = await authenticateApp(request, env);
  if (!caller) return unauthorizedResponse();

  const body = (await request.json().catch(() => null)) || {};
  const { userId } = body;
  const name = typeof body.name === 'string' ? text(body.name.replace(/\s+/g, ' '), 60) : '';
  const color = cleanColor(body.color);
  const notes = body.notes === undefined || typeof body.notes === 'string' ? text(body.notes, 400) : null;
  if (!userId || typeof userId !== 'string' || !name || color === null || notes === null) return jsonResponse({ error: 'invalid_request' }, 400);

  const db = drizzle(env.MOSHLY_DB);
  try {
    const mine = await db.select({ id: schema.projects.id, name: schema.projects.name })
      .from(schema.projects).where(eq(schema.projects.ownerId, userId)).all();
    const there = mine.find((project) => project.name.trim().toLowerCase() === name.toLowerCase());
    if (there) return jsonResponse({ success: true, project: there });

    const { workspace, status, ...refusal } = await roomForProject(db, userId);
    if (!workspace) return jsonResponse(refusal, status);

    const project = { id: crypto.randomUUID(), name };
    await ensureProjectSetup(env);
    await db.batch([
      db.insert(schema.projects).values({ ...project, workspaceId: workspace.id, ownerId: userId, type: 'artist', notes: notes || null }),
      saveProjectSetup(db, project.id, { color, unfinished: true }),
    ]);
    return jsonResponse({ success: true, project }, 201);
  } catch (error) {
    console.error('[internal/projects] Create error:', { error: error.message, app: caller.appId });
    return jsonResponse({ error: 'server_error' }, 500);
  }
}

const MAX_TEAM = 100;

/** The team as the dashboard stores it ({ active, name, role, fee }), or null if it isn't a team. */
export function cleanTeam(team) {
  if (!Array.isArray(team) || team.length > MAX_TEAM) return null;
  const members = [];
  for (const m of team) {
    if (!m || typeof m !== 'object') return null;
    const fee = Number(m.fee || 0);
    if (!Number.isFinite(fee) || fee < 0 || fee > 1e9) return null;
    const name = text(m.name, 120);
    const role = text(m.role, 120);
    if (name || role) members.push({ active: m.active !== false, name, role, fee: fee ? String(fee) : '' });
  }
  return members;
}

/** Saves a project's usual team: { userId, projectId, team }. Nothing else of the project changes. */
export async function onRequestPatch({ request, env }) {
  const caller = await authenticateApp(request, env);
  if (!caller) return unauthorizedResponse();

  const { userId, projectId, team } = (await request.json().catch(() => null)) || {};
  const members = cleanTeam(team);
  if (!userId || typeof userId !== 'string' || !projectId || typeof projectId !== 'string' || !members) {
    return jsonResponse({ error: 'invalid_request' }, 400);
  }

  try {
    const saved = await drizzle(env.MOSHLY_DB).update(schema.projects)
      .set({ team: JSON.stringify(members) })
      .where(and(eq(schema.projects.id, projectId), eq(schema.projects.ownerId, userId)))
      .returning({ id: schema.projects.id });
    if (!saved.length) return jsonResponse({ error: 'not_found' }, 404);
    return jsonResponse({ success: true, team: members });
  } catch (error) {
    console.error('[internal/projects] Team save error:', { error: error.message, projectId, app: caller.appId });
    return jsonResponse({ error: 'server_error' }, 500);
  }
}

export async function onRequestOptions({ request }) {
  return corsOptionsResponse(request, 'GET, POST, PATCH, OPTIONS');
}
