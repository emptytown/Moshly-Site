import { drizzle } from 'drizzle-orm/d1';
import * as schema from '../db/schema';
import { verifyJWT } from './_middleware_auth';
import { eq } from 'drizzle-orm';
import { corsOptionsResponse } from './_cors';
import { roomForProject } from './_new-project';
import { cleanProjectImage, ensureProjectImages, projectImages, saveProjectImage } from './_project-image';
import { cleanColor, ensureProjectSetup, projectSetups, saveProjectSetup } from './_project-setup';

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

    const color = body.color === undefined ? undefined : cleanColor(body.color);
    if (color === null) {
      return new Response(JSON.stringify({ error: 'invalid_color', message: 'That is not a colour we can use.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const { workspace, status, ...refusal } = await roomForProject(db, payload.userId);
    if (!workspace) {
      return new Response(JSON.stringify(refusal), {
        status,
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
    if (color) await ensureProjectSetup(env);
    await db.batch([
      insert,
      ...(image ? [saveProjectImage(db, projectId, image)] : []),
      ...(color ? [saveProjectSetup(db, projectId, { color, unfinished: false })] : []),
    ]);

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
    const [results, images, setups] = await Promise.all([
      db.select().from(schema.projects).where(eq(schema.projects.ownerId, payload.userId)).all(),
      projectImages(db, payload.userId),
      projectSetups(db, payload.userId),
    ]);

    const projects = results.map(p => ({
      ...p,
      team:           tryParseJSON(p.team, []),
      extraFields:    tryParseJSON(p.extraFields, []),
      aiContextRules: tryParseJSON(p.aiContextRules, []),
      image:          images.get(p.id) || '',
      color:          setups.get(p.id)?.color || '',
      unfinished:     setups.get(p.id)?.unfinished || false, // made in a tool, not saved on the Account page yet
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
