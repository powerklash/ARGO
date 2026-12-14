// Showing Argo inside another web page (e.g. a Home Assistant "Webpage" card). By default no site may frame Argo
// (X-Frame-Options: DENY, frame-ancestors 'none'); the administrator can list the addresses that are allowed.

const MAX_ORIGINS = 10;

/**
 * One address typed by the user -> the origins it allows, or null when it is not a plain http(s) address.
 * With an explicit scheme ("https://host:8123") only that one; without ("host:8123") both http and https.
 */
export function toOrigins(value) {
  const text = String(value ?? '').trim();
  if (!text || /[\s;,'"]/.test(text)) return null; // would break out of the CSP header
  const explicit = /^[a-z][a-z0-9+.-]*:\/\//i.test(text);
  let u;
  try { u = new URL(explicit ? text : `http://${text}`); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password || !u.hostname) return null;
  if (u.hostname.includes('*')) return null;
  if (explicit) return [u.origin];
  // http://host:80 and https://host:443 print without the port: URL knows the defaults.
  return [u.origin, new URL(`https://${u.host}`).origin];
}
export const toOrigin = (value) => toOrigins(value)?.[0] ?? null;

/** Accepts an array or a text with one address per line / separated by spaces or commas. */
export function parseOrigins(input) {
  const items = Array.isArray(input) ? input : String(input ?? '').split(/[\n,]+/);
  const origins = [];
  const bad = [];
  for (const raw of items) {
    if (!String(raw ?? '').trim()) continue;
    const list = toOrigins(raw);
    if (!list) bad.push(String(raw).trim().slice(0, 80));
    else for (const o of list) if (!origins.includes(o)) origins.push(o);
  }
  if (origins.length > MAX_ORIGINS) bad.push(`>${MAX_ORIGINS}`);
  return { origins: origins.slice(0, MAX_ORIGINS), bad };
}

/** Value of the CSP frame-ancestors directive. */
export const frameAncestors = (origins) => (origins?.length ? `'self' ${origins.join(' ')}` : "'none'");
