#!/usr/bin/env node
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import { randomBytes } from 'node:crypto'; import { execFileSync } from 'node:child_process';
import { checkEvent, publicForm, checkPublic, isSlug } from '../lib/schema.js'; import { seal, open, openKey, keygen, looksSealed, CAPACITY } from '../lib/seal.js'; import { collect } from '../lib/watch.js';

const repo = path.resolve(import.meta.dirname, '..'), home = process.env.LOGBOOK_HOME ?? path.join(os.homedir(), 'Library/Application Support/Logbook');
const spool = path.join(home, 'spool'), rejected = path.join(home, 'rejected'), HOURS = 3, SLOT = HOURS * 3600e3;
const json = (f, or) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { if (e.code === 'ENOENT' && or !== undefined) return or; throw Error(`${f}: ${e.message}`); } };
const write = (f, o) => { const t = `${f}.tmp${process.pid}`; fs.writeFileSync(t, typeof o === 'string' ? o : JSON.stringify(o, null, 1) + '\n', { mode: 0o600 }); fs.renameSync(t, f); };
const quiet = { ...process.env, TZ: 'UTC', GIT_AUTHOR_NAME: 'logbook', GIT_AUTHOR_EMAIL: 'logbook@localhost', GIT_COMMITTER_NAME: 'logbook', GIT_COMMITTER_EMAIL: 'logbook@localhost', GIT_TERMINAL_PROMPT: '0' };
const git = (a, env = {}) => execFileSync('git', ['-C', repo, '-c', 'commit.gpgsign=false', ...a], { env: { ...quiet, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const store = e => write(path.join(spool, `${e.id}.json`), JSON.stringify(e));

const commands = {
  async setup([device]) {
    if (!isSlug(device)) throw Error('Usage: logbook setup <short-name-for-this-computer> [public-key.json]');
    const given = process.argv[4], f = path.join(home, 'config.json');
    if (fs.existsSync(f)) throw Error('Already set up: ' + f);
    for (const d of [home, spool, rejected]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
    let publicKey; if (given) { const k = json(given); publicKey = { kty: k.kty, crv: k.crv, x: k.x, y: k.y }; await seal({}, publicKey); }
    else { const k = await keygen(); publicKey = k.publicKey; write(path.join(home, 'read.key.json'), JSON.stringify(k.readKey)); write(path.join(home, 'public.json'), publicKey);
      console.log(`Read key: ${home}/read.key.json\nMove it into your password manager, then delete the file. Lose it and the sealed log can't be opened.\nOther computers need only ${home}/public.json`); }
    write(f, { device, publicKey }); if (!fs.existsSync(path.join(home, 'sources.json'))) write(path.join(home, 'sources.json'), []);
    console.log(`Ready. List what to watch in ${home}/sources.json`);
  },
  emit([app, event, ...rest]) {
    const isPublic = rest.includes('--public'), data = {};
    for (const p of rest.filter(x => x !== '--public')) { const i = p.indexOf('='), k = p.slice(0, i), v = p.slice(i + 1); if (i < 1) throw Error('Details look like name=value'); data[k] = v === 'true' ? true : v === 'false' ? false : /^-?\d+(\.\d+)?$/.test(v) && k !== 'version' ? Number(v) : v; }
    const e = checkEvent({ id: randomBytes(8).toString('hex'), app, event, at: new Date().toISOString(), data, public: isPublic });
    if (!fs.existsSync(spool)) return; store(e);   // not set up here: do nothing
  },
  async ship(args) {
    const config = json(path.join(home, 'config.json')), stateFile = path.join(home, 'state.json'), state = json(stateFile, {}), now = new Date(), slot = Math.floor(now / SLOT);
    const lock = path.join(home, 'lock'); try { if (Date.now() - fs.statSync(lock).mtimeMs > 6e5) fs.rmdirSync(lock); } catch {}
    try { fs.mkdirSync(lock); } catch { return console.log('Already running.'); }
    try {
      if (state.slot !== slot || args.includes('--now')) await pack(config, state, stateFile, slot, now);
      push();
    } finally { fs.rmdirSync(lock); }
  },
  async read(args) {
    const at = f => args.includes(f) ? args[args.indexOf(f) + 1] : null; if (!at('--key')) throw Error('Usage: logbook read --key read.key.json [--days 7]');
    const key = await openKey(json(at('--key'))), seen = new Map(), from = new Date(Date.now() - (Number(at('--days') ?? 7)) * 864e5).toISOString().slice(0, 10).replaceAll('-', '/');
    for (const f of files().filter(f => f.endsWith('.sealed') && f.slice(4, 14) >= from)) { const o = await open(new Uint8Array(fs.readFileSync(path.join(repo, f))), key); for (const e of o?.events ?? []) seen.set(e.id, { ...e, device: o.device }); }
    for (const e of [...seen.values()].sort((a, b) => a.at < b.at ? -1 : 1)) console.log(e.at.slice(0, 16).replace('T', ' '), e.device, e.app, e.event, Object.entries(e.data).map(([k, v]) => `${k}=${v}`).join(' '));
  },
  /** Run in CI and before every push: nothing in log/ but fixed-size sealed files and allowed public records. */
  check() {
    const allowed = json(path.join(repo, 'public-apps.json')), bad = [];
    for (const f of files()) {
      const b = fs.readFileSync(path.join(repo, f));
      try { if (/^log\/\d{4}\/\d\d\/\d\d\/[0-9a-f]{16}\.sealed$/.test(f)) { if (!looksSealed(b)) throw Error('not sealed'); } else if (/^log\/\d{4}\/\d\d\/\d\d\/[0-9a-f]{16}\.json$/.test(f)) { const a = JSON.parse(b); if (!Array.isArray(a)) throw Error('not a list'); a.forEach(r => checkPublic(r, allowed)); } else throw Error('unexpected file'); }
      catch (e) { bad.push(`${f}: ${e.message}`); }
    }
    if (bad.length) throw Error(bad.join('\n')); console.log('Log is clean.');
  },
};
function files() { const r = path.join(repo, 'log'); return fs.existsSync(r) ? fs.readdirSync(r, { recursive: true, withFileTypes: true }).filter(d => !d.isDirectory()).map(d => path.relative(repo, path.join(d.parentPath, d.name)).split(path.sep).join('/')).sort() : []; }

async function pack(config, state, stateFile, slot, now) {
  const { events: found, problems } = collect(json(path.join(home, 'sources.json'), []), state.watch ??= {}, now);
  for (const e of found) { try { store(checkEvent(e)); } catch (x) { problems.push(`${e.app}/${e.event}: ${x.message}`); } }
  write(stateFile, state); problems.forEach(p => console.error('Skipped ' + p));
  const waiting = [];
  for (const f of fs.readdirSync(spool).filter(f => f.endsWith('.json'))) {
    const p = path.join(spool, f);
    try { waiting.push([p, checkEvent(JSON.parse(fs.readFileSync(p, 'utf8')))]); }
    catch (x) { if (Date.now() - fs.statSync(p).mtimeMs > 6e4) { fs.renameSync(p, path.join(rejected, f)); console.error(`Rejected ${f}: ${x.message}`); } }
  }
  waiting.sort((a, b) => a[1].at < b[1].at ? -1 : 1);
  // Always one file of one size. What doesn't fit waits for the next one, so a busy day looks like a quiet one.
  const body = { v: 1, device: config.device, shipped: now.toISOString(), waiting: 0, problems: problems.length, events: [] }, taken = []; let size = JSON.stringify(body).length + 12;
  for (const [p, e] of waiting) { const n = Buffer.byteLength(JSON.stringify(e)) + 1; if (size + n > CAPACITY) break; size += n; body.events.push(e); taken.push(p); }
  body.waiting = waiting.length - taken.length;
  const start = new Date(slot * SLOT).toISOString(), dir = path.join('log', ...start.slice(0, 10).split('-')), id = randomBytes(8).toString('hex'), out = [path.join(dir, id + '.sealed')];
  fs.mkdirSync(path.join(repo, dir), { recursive: true }); fs.writeFileSync(path.join(repo, out[0]), await seal(body, config.publicKey));
  const allowed = json(path.join(repo, 'public-apps.json')), open = body.events.map(e => publicForm(e, allowed)).filter(Boolean);
  if (open.length) { out.push(path.join(dir, randomBytes(8).toString('hex') + '.json')); fs.writeFileSync(path.join(repo, out[1]), JSON.stringify(open) + '\n'); }
  commands.check(); git(['add', '--', ...out]);
  git(['commit', '-q', '-m', 'log', '--', ...out], { GIT_AUTHOR_DATE: start, GIT_COMMITTER_DATE: start });
  taken.forEach(p => fs.rmSync(p, { force: true })); state.slot = slot; write(stateFile, state);
  console.log(`Sealed ${taken.length} event${taken.length === 1 ? '' : 's'}${body.waiting ? `, ${body.waiting} waiting` : ''}.`);
}
function push() {
  for (let n = 1; ; n++) try {
    git(['fetch', '-q', 'origin', 'main']); if (git(['rev-list', '--count', 'origin/main..HEAD']) === '0' && git(['rev-list', '--count', 'HEAD..origin/main']) === '0') return;
    git(['rebase', '-q', '--committer-date-is-author-date', 'origin/main']); git(['push', '-q', 'origin', 'HEAD:main']); return console.log('Pushed.');
  } catch (e) { try { git(['rebase', '--abort']); } catch {} if (n === 3) throw Error('Saved here, not pushed yet. The next run tries again.\n' + (e.stderr ?? e.message)); }
}
const [name, ...args] = process.argv.slice(2);
if (!Object.hasOwn(commands, name ?? '')) { console.error('logbook setup | emit | ship | read | check'); process.exit(2); }
try { await commands[name](args); } catch (e) { console.error(e.message); process.exit(1); }
