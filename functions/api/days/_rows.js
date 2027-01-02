// What a device may save in Days (schema `days`): every row is checked here before it goes
// to the database. cleanItem / cleanMoney give the row as it is stored, or null when it is
// not one. A deleted row keeps only its id and dates.
const ID = /^[\w.:-]{1,64}$/;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const KINDS = ['event', 'task', 'deadline', 'note'];
const MAX_DATA_CHARS = 20_000;
/** A device whose clock runs ahead must not win every later change. */
const MAX_AHEAD_MS = 5 * 60_000;

function isDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
const dayOrNull = (value) => (value == null || value === '' ? null : isDay(value) ? value : undefined);
const timeOrNull = (value) => (value == null || value === '' ? null : TIME.test(value) ? value : undefined);
const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const textOrNull = (value, max) => text(value, max) || null;
const stamp = (value) => (Number.isFinite(value) && value > 0 ? Math.round(value) : null);

function common(raw, now) {
  if (!raw || typeof raw !== 'object' || !ID.test(raw.id ?? '')) return null;
  const updatedAt = stamp(raw.updatedAt);
  if (!updatedAt) return null;
  const data = raw.data == null ? {} : raw.data;
  if (typeof data !== 'object' || Array.isArray(data) || JSON.stringify(data).length > MAX_DATA_CHARS) return null;
  return {
    id: raw.id,
    projectId: ID.test(raw.projectId ?? '') ? raw.projectId : null,
    data,
    updatedAt: Math.min(updatedAt, now + MAX_AHEAD_MS),
    deletedAt: raw.deletedAt == null ? null : stamp(raw.deletedAt) ?? now,
  };
}

export function cleanItem(raw, now = Date.now()) {
  const row = common(raw, now);
  if (!row || !KINDS.includes(raw.kind)) return null;
  const [date, endDate, start, end] = [dayOrNull(raw.date), dayOrNull(raw.endDate), timeOrNull(raw.start), timeOrNull(raw.end)];
  if ([date, endDate, start, end].includes(undefined)) return null;
  if (!row.deletedAt && !date && (raw.kind === 'event' || raw.kind === 'deadline')) return null;
  if (endDate && date && endDate < date) return null;
  return {
    ...row,
    kind: raw.kind,
    title: text(raw.title, 300),
    date, start, endDate, end,
    type: /^[a-z]{1,24}$/.test(raw.type ?? '') ? raw.type : null,
    priority: [0, 1, 2].includes(raw.priority) ? raw.priority : null,
    doneAt: raw.doneAt == null ? null : stamp(raw.doneAt),
    showId: UUID.test(raw.showId ?? '') ? raw.showId.toLowerCase() : null,
  };
}

export function cleanMoney(raw, now = Date.now()) {
  const row = common(raw, now);
  if (!row || !['in', 'out'].includes(raw.direction) || !isDay(raw.date)) return null;
  const amount = Math.round(Number(raw.amount) * 100) / 100;
  if (!Number.isFinite(amount) || amount < 0 || amount > 1e9) return null;
  const [dueOn, paidOn] = [dayOrNull(raw.dueOn), dayOrNull(raw.paidOn)];
  if (dueOn === undefined || paidOn === undefined) return null;
  return {
    ...row,
    itemId: ID.test(raw.itemId ?? '') ? raw.itemId : null,
    direction: raw.direction,
    amount,
    currency: /^[A-Z]{3}$/.test(raw.currency ?? '') ? raw.currency : 'EUR',
    label: text(raw.label, 300),
    client: textOrNull(raw.client, 200),
    date: raw.date, dueOn, paidOn,
  };
}
