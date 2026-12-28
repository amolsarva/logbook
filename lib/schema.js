// What may be logged. Sealed records are public ciphertext forever, so even they never hold names or message text.
const SLUG = /^[a-z][a-z0-9-]{0,31}$/, WHEN = /^\d{4}-\d\d-\d\d(T\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)?)?$/, VERSION = /^\d{1,4}(\.\d{1,4}){1,3}$/;
const LIMIT = 1e9;   // above any real count, below a ten-digit phone number
export const isSlug = s => typeof s === 'string' && SLUG.test(s) && !/\d{7}/.test(s.replace(/-/g, ''));

function value(k, v) {
  if (typeof v === 'boolean') return;
  if (typeof v === 'number') { if (Number.isFinite(v) && Math.abs(v) < LIMIT) return; throw Error(`${k}: number out of range`); }
  if (typeof v === 'string' && (isSlug(v) || WHEN.test(v) || VERSION.test(v))) return;
  throw Error(`${k}: only numbers, true/false, dates, versions and short lowercase words are allowed`);
}

/** Returns a clean copy of an event, or throws. Unknown fields are an error, not ignored, so mistakes surface. */
export function checkEvent(e) {
  if (!e || typeof e !== 'object' || Array.isArray(e)) throw Error('not an object');
  const extra = Object.keys(e).filter(k => !['v', 'id', 'app', 'event', 'at', 'data', 'public'].includes(k));
  if (extra.length) throw Error('unknown field: ' + extra.join(', '));
  if (!isSlug(e.app)) throw Error('app must be a short lowercase word');
  if (!isSlug(e.event)) throw Error('event must be a short lowercase word');
  if (typeof e.id !== 'string' || !/^[0-9a-f]{16}$/.test(e.id)) throw Error('id must be 16 hex digits');
  if (typeof e.at !== 'string' || !WHEN.test(e.at) || !/(Z|[+-]\d\d:\d\d)$/.test(e.at.slice(19)) || Number.isNaN(Date.parse(e.at))) throw Error('at must be a full ISO time');
  if (e.public !== undefined && typeof e.public !== 'boolean') throw Error('public must be true or false');
  const data = e.data ?? {};
  if (typeof data !== 'object' || Array.isArray(data) || Object.keys(data).length > 16) throw Error('data must be an object of at most 16 fields');
  for (const [k, v] of Object.entries(data)) { if (!isSlug(k)) throw Error('field names must be short lowercase words'); value(k, v); }
  return { v: 1, id: e.id, app: e.app, event: e.event, at: new Date(e.at).toISOString(), data, ...(e.public ? { public: true } : {}) };
}

/** The plaintext form: day only, nothing but a version. Needs the event marked public AND the app/event on the list. */
export function publicForm(e, allowed) {
  if (e.public !== true || !Object.hasOwn(allowed, e.app) || !allowed[e.app].includes(e.event)) return null;
  const v = e.data.version;
  return { v: 1, app: e.app, event: e.event, day: e.at.slice(0, 10), ...(typeof v === 'string' && VERSION.test(v) ? { version: v } : {}) };
}
export function checkPublic(r, allowed) {
  const extra = Object.keys(r).filter(k => !['v', 'app', 'event', 'day', 'version'].includes(k));
  if (extra.length || r.v !== 1 || !Object.hasOwn(allowed, r.app) || !allowed[r.app].includes(r.event) || !/^\d{4}-\d\d-\d\d$/.test(r.day) || (r.version !== undefined && !VERSION.test(r.version))) throw Error('public record not allowed');
}
