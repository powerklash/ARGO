// Showing Argo inside another web page (e.g. a Home Assistant "Webpage" card). By default no site may frame Argo
// (X-Frame-Options: DENY, frame-ancestors 'none'); the administrator can list the addresses that are allowed.

const MAX_ORIGINS = 10;

/** One address typed by the user -> its origin ("http://host:8123"), or null when it is not a plain http(s) address. */
export function toOrigin(value) {
  const text = String(value ?? '').trim();
  if (!text || /[\s;,'"]/.test(text)) return null; // would break out of the CSP header
  let u;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password || !u.hostname) return null;
  if (u.hostname.includes('*')) return null;
  return u.origin;
}

/** Accepts an array or a text with one address per line / separated by spaces or commas. */
export function parseOrigins(input) {
  const items = Array.isArray(input) ? input : String(input ?? '').split(/[\n,]+/);
  const origins = [];
  const bad = [];
  for (const raw of items) {
    if (!String(raw ?? '').trim()) continue;
    const o = toOrigin(raw);
    if (!o) bad.push(String(raw).trim().slice(0, 80));
    else if (!origins.includes(o)) origins.push(o);
  }
  if (origins.length > MAX_ORIGINS) bad.push(`>${MAX_ORIGINS}`);
  return { origins: origins.slice(0, MAX_ORIGINS), bad };
}

/** Value of the CSP frame-ancestors directive. */
export const frameAncestors = (origins) => (origins?.length ? `'self' ${origins.join(' ')}` : "'none'");
