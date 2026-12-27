import { drizzle } from 'drizzle-orm/d1';
import * as schema from '../db/schema';
import { verifyJWT } from './_middleware_auth';
import { eq, count } from 'drizzle-orm';
import { corsOptionsResponse } from './_cors';
import { settleSubscription } from './_subscription';
import { projectSlots } from './_plans';
import { cleanProjectImage, ensureProjectImages, projectImages, saveProjectImage } from './_project-image';

function tryParseJSON(value, fallback) {
  if (!value) return fallback;
  try { return JSON.parse(value); } catch { return fallback; }
}

export async function onRequestPost({ request, env }) {
  const payload = await verifyJWT(request, env);
  if (!payload) {
    return new Response(JSON.stringify({ 
      error: 'unauthorized',
      message: 'Unauthorized' 
    }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  const db = drizzle(env.MOSHLY_DB);

  try {
    const body = await request.json();
    const { name, type, genre, location, description, notes, aiContextRules, extraFields, team } = body;

    if (!name || !type) {
      return new Response(JSON.stringify({ 
        error: 'missing_fields',
        message: 'Name and Type are required' 
      }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const image = body.image === undefined ? undefined : cleanProjectImage(body.image);
    if (image === null) {
      return new Response(JSON.stringify({ error: 'invalid_image', message: 'That image is too large or not a picture we can use.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    // Get the user's workspace
    const workspace = await db.select()
      .from(schema.workspaces)
      .where(eq(schema.workspaces.ownerId, payload.userId))
      .get();

    if (!workspace) {
      return new Response(JSON.stringify({ 
        error: 'workspace_not_found',
        message: 'Workspace not found' 
      }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    // The plan's project limit. Projects already over it are kept; only new ones are refused.
    const [owner, storedSubscription, existing] = await Promise.all([
      db.select({ role: schema.users.role }).from(schema.users).where(eq(schema.users.id, payload.userId)).get(),
      db.select().from(schema.subscriptions).where(eq(schema.subscriptions.workspaceId, workspace.id)).get(),
      db.select({ total: count() }).from(schema.projects).where(eq(schema.projects.ownerId, payload.userId)).get(),
    ]);
    const subscription = await settleSubscription(db, storedSubscription);
    const limit = projectSlots(subscription?.plan || 'free', owner?.role);
    if ((existing?.total ?? 0) >= limit) {
      return new Response(JSON.stringify({
        error: 'project_limit_reached',
        message: `Your plan includes ${limit} project${limit === 1 ? '' : 's'}. Upgrade your plan to add more.`,
        limit
      }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const projectId = crypto.randomUUID();
    
    const insert = db.insert(schema.projects).values({
      id: projectId,
      workspaceId: workspace.id,
      ownerId: payload.userId,
      name,
      type,
      genre,
      location,
      description,
      notes,
      aiContextRules: aiContextRules ? JSON.stringify(aiContextRules) : null,
      extraFields: extraFields ? JSON.stringify(extraFields) : null,
      team: team ? JSON.stringify(team) : null,
    });
    if (image) await ensureProjectImages(env);
    await db.batch(image ? [insert, saveProjectImage(db, projectId, image)] : [insert]);

    return new Response(JSON.stringify({ success: true, project: { id: projectId, name } }), {
      status: 201,
      headers: { 'Content-Type': 'application/json' }
    });

  } catch (error) {
    console.error('Create project error:', error);
    return new Response(JSON.stringify({ 
      error: 'server_error',
      message: 'Server error creating project' 
    }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    });
  }
}

export async function onRequestGet({ request, env }) {
  const payload = await verifyJWT(request, env);
  if (!payload) {
    return new Response(JSON.stringify({ 
      error: 'unauthorized',
      message: 'Unauthorized' 
    }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  const db = drizzle(env.MOSHLY_DB);

  try {
    const [results, images] = await Promise.all([
      db.select().from(schema.projects).where(eq(schema.projects.ownerId, payload.userId)).all(),
      projectImages(db, payload.userId),
    ]);

    const projects = results.map(p => ({
      ...p,
      team:           tryParseJSON(p.team, []),
      extraFields:    tryParseJSON(p.extraFields, []),
      aiContextRules: tryParseJSON(p.aiContextRules, []),
      image:          images.get(p.id) || '',
    }));

    return new Response(JSON.stringify({ success: true, projects }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });

  } catch (error) {
    console.error('Fetch projects error:', error);
    return new Response(JSON.stringify({ 
      error: 'server_error',
      message: 'Server error fetching projects' 
    }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    });
  }
}

export const onRequestOptions = ({ request }) => corsOptionsResponse(request, 'GET, POST, OPTIONS');
