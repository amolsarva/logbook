import { open, openKey } from './lib/seal.js';
const $ = id => document.getElementById(id), repo = document.body.dataset.repo; let key = null, days = 7;
const el = (tag, text, ...kids) => { const n = document.createElement(tag); if (text) n.textContent = text; n.append(...kids); return n; };
// The key is stored in a form this browser can use but not reveal. It never leaves the device.
const db = () => new Promise((ok, no) => { const r = indexedDB.open('logbook', 1); r.onupgradeneeded = () => r.result.createObjectStore('keys'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const keys = async (mode, f) => { const d = await db(); try { return await new Promise((ok, no) => { const t = d.transaction('keys', mode), r = f(t.objectStore('keys')); t.oncomplete = () => ok(r.result); t.onerror = () => no(t.error); }); } finally { d.close(); } };
const get = async (url, as) => { const r = await fetch(url); if (r.status === 403 || r.status === 429) throw Error('GitHub is limiting requests from this network. Try again in an hour.'); if (!r.ok) throw Error(`GitHub answered ${r.status}.`); return r[as](); };
const cache = new Map(), fetchFile = (sha, p) => { if (!cache.has(p)) cache.set(p, get(`https://raw.githubusercontent.com/${repo}/${sha}/${p}`, 'arrayBuffer').catch(e => { cache.delete(p); throw e; })); return cache.get(p); };
const many = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const when = (d, o) => new Intl.DateTimeFormat(undefined, o).format(d), local = d => when(d, { weekday: 'long', month: 'long', day: 'numeric' });

async function load() {
  $('status').textContent = 'Loading…'; $('refresh').disabled = true;
  try {
    const { sha, tree, truncated } = await get(`https://api.github.com/repos/${repo}/git/trees/main?recursive=1`, 'json');
    const all = tree.filter(f => /^log\/\d{4}\/\d\d\/\d\d\/[0-9a-f]{16}\.(sealed|json)$/.test(f.path)).map(f => f.path), from = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10).replaceAll('-', '/');
    const want = all.filter(p => p.slice(4, 14) >= from && (key || p.endsWith('.json'))), events = new Map(), open_ = [], devices = new Map(); let other = 0, broken = 0;
    for (let i = 0; i < want.length; i += 12) await Promise.all(want.slice(i, i + 12).map(async p => {
      const b = new Uint8Array(await fetchFile('main', p));
      if (p.endsWith('.json')) { open_.push(...JSON.parse(new TextDecoder().decode(b))); return; }
      let o; try { o = await open(b, key); } catch { broken++; return; } if (!o) { other++; return; }
      if (!(devices.get(o.device)?.shipped > o.shipped)) devices.set(o.device, o); for (const e of o.events) events.set(e.id, { ...e, device: o.device });
    }));
    draw([...events.values()], open_, devices); $('older').hidden = !all.some(p => p.slice(4, 14) < from);
    $('status').textContent = [key ? `${many(events.size, 'event')} in the last ${days} days.` : 'Locked. Only public releases are shown.', other && `Sealed for another key: ${many(other, 'file')}.`, broken && `Damaged or altered: ${many(broken, 'file')}.`, truncated && 'GitHub cut the list short.'].filter(Boolean).join(' ');
  } catch (e) { $('status').textContent = e.message; }
  $('refresh').disabled = false; $('unlock').hidden = !!key; $('forget').hidden = !key;
}
function draw(events, open_, devices) {
  $('devices').replaceChildren(...[...devices].sort().map(([n, o]) => el('div', `${n}: checked in ${when(new Date(o.shipped), { dateStyle: 'medium', timeStyle: 'short' })}${o.waiting ? `, ${o.waiting} waiting` : ''}${o.problems ? `, ${many(o.problems, 'source')} unreadable` : ''}`)));
  const rows = key ? events.map(e => ({ at: new Date(e.at), t: when(new Date(e.at), { hour: '2-digit', minute: '2-digit' }), app: e.app, event: e.event, more: [...Object.entries(e.data).map(([k, v]) => `${k} ${v}`), e.device].join(' · ') }))
    : open_.map(r => ({ at: new Date(r.day + 'T12:00'), t: '', app: r.app, event: r.event, more: r.version ?? '' }));
  rows.sort((a, b) => b.at - a.at); const out = []; let day = '';
  for (const r of rows) { if (local(r.at) !== day) out.push(el('h2', day = local(r.at))); const d = el('div', '', el('b', r.app), ` ${r.event}`, el('small', r.more)), n = el('div', '', el('time', r.t), d); n.className = 'row'; out.push(n); }
  $('days').replaceChildren(...out);
}
$('unlock').onsubmit = async e => { e.preventDefault(); try { key = await openKey(JSON.parse($('key').value)); $('key').value = ''; await keys('readwrite', s => s.put(key, 'read')).catch(() => {}); load(); } catch { $('status').textContent = 'That isn’t a read key. Paste the whole contents of read.key.json.'; } };
$('forget').onclick = async () => { key = null; cache.clear(); await keys('readwrite', s => s.delete('read')).catch(() => {}); load(); };
$('refresh').onclick = load; $('older').onclick = () => { days *= 4; load(); };
key = await keys('readonly', s => s.get('read')).catch(() => null) ?? null; load();
