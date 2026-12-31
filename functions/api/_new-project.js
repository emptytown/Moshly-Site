import { count, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { settleSubscription } from './_subscription';
import { projectSlots } from './_plans';

/**
 * Where a new project of this user goes, or why there can't be one: { workspace, left } or { status, error, message }.
 * The plan's project limit: projects already over it are kept, only new ones are refused.
 */
export async function roomForProject(db, userId) {
  const workspace = await db.select()
    .from(schema.workspaces)
    .where(eq(schema.workspaces.ownerId, userId))
    .get();
  if (!workspace) return { status: 404, error: 'workspace_not_found', message: 'Workspace not found' };

  const [owner, storedSubscription, existing] = await Promise.all([
    db.select({ role: schema.users.role }).from(schema.users).where(eq(schema.users.id, userId)).get(),
    db.select().from(schema.subscriptions).where(eq(schema.subscriptions.workspaceId, workspace.id)).get(),
    db.select({ total: count() }).from(schema.projects).where(eq(schema.projects.ownerId, userId)).get(),
  ]);
  const subscription = await settleSubscription(db, storedSubscription);
  const limit = projectSlots(subscription?.plan || 'free', owner?.role);
  const left = limit - (existing?.total ?? 0);
  if (left <= 0) {
    return {
      status: 403,
      error: 'project_limit_reached',
      message: `Your plan includes ${limit} project${limit === 1 ? '' : 's'}. Upgrade your plan to add more.`,
      limit,
    };
  }
  return { workspace, left };
}

/** How many more projects the plan takes; null when it can't be told right now. */
export async function projectsLeft(db, userId) {
  try {
    const { left, limit } = await roomForProject(db, userId);
    return left ?? (limit === undefined ? null : 0);
  } catch (error) {
    console.error('[new-project] room not read', { userId, error: error.message });
    return null;
  }
}
