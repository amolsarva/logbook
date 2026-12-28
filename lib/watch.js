// Reads the files apps already keep and turns them into counts. Apps need no changes, and which apps
// are watched lives in sources.json on each Mac, never in this repo.
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import { createHash } from 'node:crypto';
import { isSlug } from './schema.js';
const home = p => p.replace(/^~(?=\/)/, os.homedir());
const hash = (...a) => createHash('sha256').update(a.join('\0')).digest('hex').slice(0, 16);
const dig = (o, p) => p.split('.').reduce((x, k) => x?.[k], o);

/** Tally by a field, but only values listed in the config get their own name. The rest are "other". */
function tally(rows, w) {
  const t = {}; if (!w.by) return { count: rows.length };
  for (const r of rows) { const x = String(dig(r, w.by)).toLowerCase(), k = (w.values ?? []).includes(x) && isSlug(x) ? x : 'other'; t[k] = (t[k] ?? 0) + 1; }
  return t;
}
const kinds = {
  // An append-only .jsonl file: how many rows are new since last time.
  jsonl(w, was) {
    const f = home(w.path), st = fs.statSync(f); let from = was?.ino === st.ino && was.end <= st.size ? was.end : null;
    if (from === null) return { state: { ino: st.ino, end: wholeLines(f, 0, st.size).end } };   // first sight, or replaced: start here
    const { text, end } = wholeLines(f, from, st.size); if (end === from) return {};
    const rows = text.split('\n').flatMap(l => { try { return l.trim() ? [JSON.parse(l)] : []; } catch { return []; } });
    return { state: { ino: st.ino, end }, data: rows.length ? tally(rows, w) : null, key: `${st.ino}:${from}:${end}` };
  },
  // One JSON file: chosen fields, reported when any of them changes.
  json(w, was) {
    const o = JSON.parse(fs.readFileSync(home(w.path), 'utf8')), data = {};
    for (const [name, p] of Object.entries(w.fields)) { const v = dig(o, p); if (v !== undefined && v !== null) data[name] = v; }
    return changed(data, was);
  },
  // A folder of JSON files, each holding a list: totals across all of them, reported when they change.
  folder(w, was) {
    const dir = home(w.path), rows = [];
    for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.json'))) {
      let o; try { o = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { continue; }
      if (Object.entries(w.where ?? {}).every(([k, v]) => dig(o, k) === v)) rows.push(...(dig(o, w.list) ?? []));
    }
    return changed(tally(rows, w), was);
  },
};
function changed(data, was) { const sum = JSON.stringify(data); return was?.sum === sum ? {} : { state: { sum, n: (was?.n ?? 0) + 1 }, data, key: sum + (was?.n ?? 0) }; }
function wholeLines(f, from, to) {
  const b = Buffer.alloc(to - from), h = fs.openSync(f, 'r'); let got = 0;
  try { got = fs.readSync(h, b, 0, b.length, from); } finally { fs.closeSync(h); }
  const cut = b.subarray(0, got).lastIndexOf(10) + 1; return { text: b.toString('utf8', 0, cut), end: from + cut };
}
/** A * in a .jsonl file name watches each match separately, as apps that keep one log per account need. */
function expand(w) {
  if (w.kind !== 'jsonl' || !w.path.includes('*')) return [w];
  const dir = path.dirname(home(w.path)), [a, b] = path.basename(w.path).split('*');
  let all; try { all = fs.readdirSync(dir); } catch { return [w]; }
  return all.filter(f => f.length >= a.length + b.length && f.startsWith(a) && f.endsWith(b)).map(f => ({ ...w, path: path.join(dir, f) }));
}
/** Ids come from what was read, so a crash between saving events and saving state can't count anything twice. */
export function collect(sources, state, now = new Date()) {
  const events = [], problems = [];
  for (const w of sources.flatMap(expand)) {
    const label = `${w.app}/${w.event}`, name = `${label}/${hash(w.path)}`;
    try {
      if (!Object.hasOwn(kinds, w.kind)) throw Error('unknown kind');
      const r = kinds[w.kind](w, state[name]);
      if (r.data) events.push({ v: 1, id: hash(name, os.hostname(), r.key), app: w.app, event: w.event, at: now.toISOString(), data: r.data });
      if (r.state) state[name] = r.state;
    } catch (e) { if (!(e.code === 'ENOENT' && w.optional)) problems.push(`${label}: ${e.code ?? e.message}`); }
  }
  return { events, problems };
}
