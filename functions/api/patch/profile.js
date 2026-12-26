// GET    /api/patch/profile → { profile | null, contacts }
// PUT    /api/patch/profile → create or update (consent: true required)
// DELETE /api/patch/profile → deletes the profile and everything Patch keeps about the user
import { ROLES, CITIES, SEEK_GROUPS, PASS_FOR, SHOW_CONTACTS, MAX_ROLES, json, fail, requireUser, readBody, publicProfile, contactsOf, ownProfile, hiddenKey } from './_shared';

const LIMITS = { name: 60, bio: 140, email: 120, phone: 30, instagram: 40, link: 200 };

function cleanText(v, max) {
  return typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '';
}

function cleanRoles(v, allowGroups) {
  if (!Array.isArray(v)) return null;
  const roles = [...new Set(v.filter((r) => ROLES.includes(r) || (allowGroups && r in SEEK_GROUPS)))];
  return roles.length >= 1 && roles.length <= MAX_ROLES && roles.length === v.length ? roles : null;
}

function cleanLink(v) {
  const s = cleanText(v, LIMITS.link);
  if (!s) return '';
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch {
    return null;
  }
}

export async function onRequestGet({ request, env }) {
  const auth = await requireUser(request, env);
  if (auth.response) return auth.response;
  const row = await ownProfile(env.MOSHLY_DB, auth.userId);
  if (!row) return json({ profile: null });
  return json({ profile: { ...publicProfile(row), contacts: contactsOf(row), passFor: row.pass_for, showContacts: row.show_contacts, hidden: !!row.hidden } });
}

export async function onRequestPut({ request, env }) {
  const auth = await requireUser(request, env, 'patch-profile');
  if (auth.response) return auth.response;
  const body = await readBody(request);
  if (!body) return fail('invalid_body', 'Invalid request body.');

  const name = cleanText(body.name, LIMITS.name);
  if (!name) return fail('invalid_name', 'Add your name.');
  if (!CITIES.includes(body.city)) return fail('invalid_city', 'Choose a city from the list.');
  const does = cleanRoles(body.does);
  const seeks = cleanRoles(body.seeks, true);
  if (!does) return fail('invalid_does', `Choose 1 to ${MAX_ROLES} things you do.`);
  if (!seeks) return fail('invalid_seeks', `Choose 1 to ${MAX_ROLES} things you are looking for.`);
  const passFor = body.passFor === undefined ? 'month' : body.passFor;
  if (!(passFor in PASS_FOR)) return fail('invalid_pass_for', 'Choose week, month, year or forever.');
  const showContacts = body.showContacts === undefined ? 'match' : body.showContacts;
  if (!SHOW_CONTACTS.includes(showContacts)) return fail('invalid_show_contacts', 'Choose match or shortlist.');
  if (body.consent !== true) return fail('consent_required', 'Agree to show your profile to other Moshly members.');

  const c = body.contacts && typeof body.contacts === 'object' ? body.contacts : {};
  const email = cleanText(c.email, LIMITS.email);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail('invalid_email', 'That email does not look right.');
  const phone = cleanText(c.phone, LIMITS.phone);
  if (phone && !/^[+\d][\d\s()-]{5,}$/.test(phone)) return fail('invalid_phone', 'That phone number does not look right.');
  const instagram = cleanText(c.instagram, LIMITS.instagram).replace(/^@/, '');
  if (instagram && !/^[A-Za-z0-9._]{1,30}$/.test(instagram)) return fail('invalid_instagram', 'That Instagram handle does not look right.');
  const link = cleanLink(c.link);
  if (link === null) return fail('invalid_link', 'That link does not look right.');

  // Deleting a profile an admin hid and making a new one does not bring it back.
  const hidden = (await env.AUTH_KV?.get(hiddenKey(auth.userId))) ? 1 : 0;
  await env.MOSHLY_DB.prepare(
    `INSERT INTO patch_profiles (user_id, display_name, city, does, seeks, bio,
       contact_email, contact_phone, contact_instagram, contact_link, pass_for, show_contacts, hidden, consent_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
     ON CONFLICT(user_id) DO UPDATE SET
       display_name = excluded.display_name, city = excluded.city, does = excluded.does,
       seeks = excluded.seeks, bio = excluded.bio, contact_email = excluded.contact_email,
       contact_phone = excluded.contact_phone, contact_instagram = excluded.contact_instagram,
       contact_link = excluded.contact_link, pass_for = excluded.pass_for, show_contacts = excluded.show_contacts, updated_at = CURRENT_TIMESTAMP`
  ).bind(
    auth.userId, name, body.city, JSON.stringify(does), JSON.stringify(seeks),
    cleanText(body.bio, LIMITS.bio), email, phone, instagram, link, passFor, showContacts, hidden
  ).run();

  const row = await ownProfile(env.MOSHLY_DB, auth.userId);
  return json({ profile: { ...publicProfile(row), contacts: contactsOf(row), passFor: row.pass_for, showContacts: row.show_contacts, hidden: !!row.hidden } });
}

export async function onRequestDelete({ request, env }) {
  const auth = await requireUser(request, env, 'patch-profile');
  if (auth.response) return auth.response;
  const id = auth.userId;
  const row = await ownProfile(env.MOSHLY_DB, id);
  if (row?.hidden) await env.AUTH_KV?.put(hiddenKey(id), '1', { expirationTtl: 365 * 24 * 3600 });
  // Reports the user received stay (with the profile gone they hide nothing),
  // so an admin can still see that an account was reported.
  await env.MOSHLY_DB.batch([
    env.MOSHLY_DB.prepare('DELETE FROM patch_swipes WHERE user_id = ?1 OR target_id = ?1').bind(id),
    env.MOSHLY_DB.prepare('DELETE FROM patch_blocks WHERE user_id = ?1').bind(id),
    env.MOSHLY_DB.prepare('DELETE FROM patch_reports WHERE reporter_id = ?1').bind(id),
    env.MOSHLY_DB.prepare('DELETE FROM patch_profiles WHERE user_id = ?1').bind(id),
  ]);
  return json({ success: true });
}
