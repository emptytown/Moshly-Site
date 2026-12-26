// The account picture (users.avatar_url): an https address, or a small picture stored as a data URL.
// The dashboard shrinks photos to 320 px before sending them, about 20 KB.
export const MAX_AVATAR_LENGTH = 80_000;

const PICTURE = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
const MAX_URL_LENGTH = 2048;

/** The value to store ('' removes the picture), or null when it is not a picture we accept. */
export function cleanAvatar(value) {
  const v = typeof value === 'string' ? value.trim() : value ?? '';
  if (v === '') return '';
  if (typeof v !== 'string' || v.length > MAX_AVATAR_LENGTH) return null;
  if (PICTURE.test(v)) return v;
  return /^https:\/\/\S+$/.test(v) && v.length <= MAX_URL_LENGTH ? v : null;
}

/** The stored picture, or '' when it can't be shown: until December 2026 photos were cut at 2048 characters. */
export function usableAvatar(value) {
  if (typeof value === 'string' && value.startsWith('data:') && value.length === MAX_URL_LENGTH) return '';
  return cleanAvatar(value) || '';
}
