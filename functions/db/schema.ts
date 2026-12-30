import { sqliteTable, text, integer, real, index } from 'drizzle-orm/sqlite-core';

// --- USERS & AUTH ---
export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  name: text('name'),
  role: text('role', { enum: ['user', 'god'] }).default('user'),
  avatarUrl: text('avatar_url'),
  resetToken: text('reset_token'),
  resetExpires: integer('reset_expires', { mode: 'timestamp' }),
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()).$onUpdateFn(() => new Date()),
  emailVerified: integer('email_verified', { mode: 'boolean' }).default(false),
  verificationToken: text('verification_token'),
  verificationExpires: integer('verification_expires', { mode: 'timestamp' }),
}, (table) => ({
  resetTokenIdx: index('reset_token_idx').on(table.resetToken),
}));

// --- PROFILES ---
export const profiles = sqliteTable('profiles', {
  userId: text('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  firstName: text('first_name'),
  lastName: text('last_name'),
  jobTitle: text('job_title'),
  organization: text('organization'),
  bio: text('bio'),
  skills: text('skills'),
  location: text('location'),
  uxSettings: text('ux_settings'), // Stored as JSON string
  connectedApps: text('connected_apps'), // Stored as JSON string
});

// --- WORKSPACES ---
export const workspaces = sqliteTable('workspaces', {
  id: text('id').primaryKey(),
  ownerId: text('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => ({
  ownerIdIdx: index('owner_id_idx').on(table.ownerId),
}));

// --- SUBSCRIPTIONS & QUOTAS ---
export const subscriptions = sqliteTable('subscriptions', {
  workspaceId: text('workspace_id').primaryKey().references(() => workspaces.id, { onDelete: 'cascade' }),
  plan: text('plan', { enum: ['free', 'solo', 'collective', 'business', 'major'] }).default('free'),
  // NB: the database default is 1, but every insert must pass the plan's limit
  // from _plans.js (free = 0). Changing a column default in SQLite means
  // rebuilding the table, so the default stays as it is.
  pdfExportsLimit: integer('pdf_exports_limit').default(1),
  pdfExportsUsed: integer('pdf_exports_used').default(0),
  aiCreditsLimit: integer('ai_credits_limit').default(100),
  aiCreditsUsed: integer('ai_credits_used').default(0),
  expiresAt: integer('expires_at', { mode: 'timestamp' }),
  // First day (00:00 UTC) of the month the usage counters belong to. A read in
  // a later month resets the counters (see settleSubscription).
  usagePeriodStart: integer('usage_period_start', { mode: 'timestamp' }),
});

// --- INVITE CODES ---
// God-issued codes that grant a specific plan for a set duration.
// durationMonths: 3 | 6 | 12 | 0 (0 = eternal/no expiry on subscription)
// expiresAt: when the *code itself* expires and can no longer be redeemed (null = no code expiry)
export const inviteCodes = sqliteTable('invite_codes', {
  code: text('code').primaryKey(),
  workspaceId: text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  plan: text('plan', { enum: ['free', 'solo', 'collective', 'business', 'major', 'semi_god', 'god'] }).notNull(),
  durationMonths: integer('duration_months').notNull().default(0), // 0 = eternal
  maxUses: integer('max_uses').default(1),
  usesCount: integer('uses_count').default(0),
  expiresAt: integer('expires_at', { mode: 'timestamp' }),         // code redemption deadline
  note: text('note'),
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => ({
  workspaceIdIdx: index('invite_codes_workspace_id_idx').on(table.workspaceId),
}));

// --- PROJECTS ---
export const projects = sqliteTable('projects', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  ownerId: text('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  type: text('type', { enum: ['artist', 'band', 'theatre', 'venue', 'festival', 'production', 'agency'] }).notNull(),
  genre: text('genre'),
  location: text('location'),
  description: text('description'),
  notes: text('notes'),
  aiContextRules: text('ai_context_rules'), // Stored as JSON string
  extraFields: text('extra_fields'), // Stored as JSON string
  team: text('team'), // Stored as JSON string
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()).$onUpdateFn(() => new Date()),
}, (table) => ({
  workspaceIdIdx: index('projects_workspace_id_idx').on(table.workspaceId),
  ownerIdIdx: index('projects_owner_id_idx').on(table.ownerId),
}));

// One small picture per project (functions/api/_project-image.js)
export const projectImages = sqliteTable('project_images', {
  projectId: text('project_id').primaryKey().references(() => projects.id, { onDelete: 'cascade' }),
  image: text('image').notNull(), // data URL
});

// Colour, and whether it was made in a tool and still has to be finished (functions/api/_project-setup.js)
export const projectSetup = sqliteTable('project_setup', {
  projectId: text('project_id').primaryKey().references(() => projects.id, { onDelete: 'cascade' }),
  color: text('color').notNull().default(''), // #RRGGBB
  unfinished: integer('unfinished', { mode: 'boolean' }).notNull().default(false),
});

// --- TASKS (for moshly-days) ---
export const tasks = sqliteTable('tasks', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  description: text('description').default(''),
  priority: text('priority').default('P1'),
  dueDate: text('due_date').notNull(),
  alertDate: text('alert_date'),
  isCompleted: integer('is_completed', { mode: 'boolean' }).default(false),
  completedAt: text('completed_at'),
  parentId: text('parent_id'),
  eventType: text('event_type'),
  dayType: text('day_type'),
  project: text('project'),
  metadata: text('metadata'),
  createdAt: text('created_at').default('CURRENT_TIMESTAMP'),
  updatedAt: text('updated_at').default('CURRENT_TIMESTAMP'),
}, (table) => ({
  userIdIdx: index('idx_tasks_user_id').on(table.userId),
  dueDateIdx: index('idx_tasks_due_date').on(table.dueDate),
}));

// --- AI USAGE (0010_ai_usage.sql): one row per AI call, written by functions/api/_ai.js ---
export const aiUsage = sqliteTable('ai_usage', {
  id: text('id').primaryKey(),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  appId: text('app_id'),
  feature: text('feature').notNull(),
  model: text('model'),
  knownPrice: integer('known_price', { mode: 'boolean' }),
  promptTokens: integer('prompt_tokens').notNull().default(0),
  completionTokens: integer('completion_tokens').notNull().default(0),
  cachedTokens: integer('cached_tokens').notNull().default(0),
  searches: integer('searches').notNull().default(0),
  costUsd: real('cost_usd').notNull().default(0),
  costEur: real('cost_eur').notNull().default(0),
  billableEur: real('billable_eur').notNull().default(0),
  creditsReserved: integer('credits_reserved').notNull().default(0),
  creditsCharged: integer('credits_charged').notNull().default(0),
  billing: text('billing').notNull(),
  fallbackUsed: integer('fallback_used', { mode: 'boolean' }).notNull().default(false),
  ok: integer('ok', { mode: 'boolean' }).notNull(),
});
