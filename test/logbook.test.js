import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import { execFileSync, spawnSync } from 'node:child_process';
import { seal, open, openKey, keygen, SIZE } from '../lib/seal.js'; import { checkEvent, publicForm } from '../lib/schema.js';
const src = path.resolve(import.meta.dirname, '..'), ok = { id: '0123456789abcdef', app: 'demo', event: 'ran', at: '2026-01-02T03:04:05Z' };
const sh = (c, a, o = {}) => execFileSync(c, a, { encoding: 'utf8', stdio: 'pipe', ...o });

test('sealed files are one size, open only with the right key, and notice changes', async () => {
  const a = await keygen(), b = await keygen(), k = await openKey(a.readKey), small = await seal({}, a.publicKey), big = await seal({ x: 'y'.repeat(7000) }, a.publicKey);
  assert.equal(small.length, SIZE); assert.equal(big.length, SIZE); assert.equal((await open(big, k)).x.length, 7000);
  assert.equal(await open(small, await openKey(b.readKey)), null); small[5000] ^= 1; await assert.rejects(open(small, k));
  assert.equal(k.priv.extractable, false); await assert.rejects(seal({ x: 'y'.repeat(9000) }, a.publicKey)); assert.equal(a.publicKey.d, undefined);
});
test('names, addresses, numbers and free text are refused', () => {
  for (const data of [{ who: 'Dana Smith' }, { who: 'dana@example.com' }, { who: '+15555550123' }, { who: 5555550123 }, { who: 'x5555550123' }, { who: 'x-555-555-0123' }, { note: 'see you there' }, { who: ['a'] }, { who: { a: 1 } }]) assert.throws(() => checkEvent({ ...ok, data }), JSON.stringify(data));
  assert.throws(() => checkEvent({ ...ok, name: 'x' })); assert.throws(() => checkEvent({ ...ok, at: '2026-01-02T03:04:05' })); assert.throws(() => checkEvent({ ...ok, app: 'Demo App' })); assert.ok(checkEvent({ ...ok, data: { sent: 14, ok: true, last: '2026-01-02', done: '2026-05-01T10:00:00', version: '0.8.0' } }));
});
test('going public takes both the flag and the list, and drops everything but the version', () => {
  const allow = { demo: ['released'] }, e = checkEvent({ ...ok, event: 'released', public: true, data: { version: '1.2', sent: 4 } });
  assert.deepEqual(publicForm(e, allow), { v: 1, app: 'demo', event: 'released', day: '2026-01-02', version: '1.2' });
  assert.equal(publicForm({ ...e, public: undefined }, allow), null); assert.equal(publicForm({ ...e, event: 'ran' }, allow), null); assert.equal(publicForm({ ...e, app: 'secret' }, allow), null);
});
test('two computers: watch, seal, push, read back', () => {
  const t = fs.mkdtempSync(path.join(os.tmpdir(), 'logbook-')); try {
    const bare = path.join(t, 'origin.git'), seed = path.join(t, 'seed'); fs.cpSync(src, seed, { recursive: true, filter: f => !/\/(\.git|log|node_modules)$/.test(f) });
    const id = ['-c', 'user.name=t', '-c', 'user.email=t@localhost']; sh('git', ['init', '-q', '--bare', '-b', 'main', bare]); sh('git', ['init', '-q', '-b', 'main', seed]); sh('git', ['-C', seed, 'add', '.']); sh('git', ['-C', seed, ...id, 'commit', '-qm', 'start']); sh('git', ['-C', seed, 'push', '-q', bare, 'main']);
    const mac = n => { const dir = path.join(t, n), home = path.join(t, n + '-home'); sh('git', ['clone', '-q', bare, dir]); const env = { ...process.env, LOGBOOK_HOME: home }; return { dir, home, env, run: (...a) => sh('node', [path.join(dir, 'bin/logbook.js'), ...a], { env }) }; };
    const a = mac('a'), b = mac('b'); a.run('setup', 'desk'); b.run('setup', 'travel', path.join(a.home, 'public.json')); assert.ok(!fs.existsSync(path.join(b.home, 'read.key.json')));
    const log = path.join(t, 'private.jsonl'), lists = path.join(t, 'lists'); fs.mkdirSync(lists); fs.writeFileSync(log, '{"verb":"old"}\n');
    fs.writeFileSync(path.join(lists, '1.json'), JSON.stringify({ dry: false, items: [{ status: 'sent', to: 'Dana' }, { status: 'sent' }, { status: 'Dana' }] })); fs.writeFileSync(path.join(lists, '2.json'), JSON.stringify({ dry: true, items: [{ status: 'sent' }] }));
    fs.writeFileSync(path.join(a.home, 'sources.json'), JSON.stringify([{ app: 'hush', event: 'chose', kind: 'jsonl', path: path.join(t, 'priv*.jsonl'), by: 'verb', values: ['keep', 'archive'] }, { app: 'hush', event: 'sends', kind: 'folder', path: lists, list: 'items', by: 'status', values: ['sent'], where: { dry: false } }, { app: 'gone', event: 'x', kind: 'json', path: path.join(t, 'none.json'), fields: {} }]));
    a.run('ship'); fs.appendFileSync(log, '{"verb":"keep","name":"Dana"}\n{"verb":"archive"}\n{"verb":"archive"}\n{"verb":"dana"}\n{"verb":"ke'); a.run('ship', '--now');
    b.run('emit', 'app-store', 'released', 'version=1.10', '--public'); b.run('emit', 'hush', 'ran', 'count=2'); b.run('ship');
    fs.appendFileSync(log, 'ep"}\n'); a.run('ship', '--now'); const before = sh('git', ['-C', bare, 'rev-parse', 'main']); a.run('ship'); assert.equal(sh('git', ['-C', bare, 'rev-parse', 'main']), before, 'one file per slot');
    const text = a.run('read', '--key', path.join(a.home, 'read.key.json')); assert.match(text, /desk hush sends sent=2 other=1\n/); assert.match(text, /desk hush chose keep=1 archive=2 other=1\n/); assert.match(text, /desk hush chose keep=1\n/); assert.match(text, /travel hush ran count=2\n/); assert.equal(text.trim().split('\n').length, 5);
    const names = sh('git', ['-C', a.dir, 'ls-files', 'log']).trim().split('\n'); assert.equal(names.filter(f => f.endsWith('.sealed')).length, 4);
    const pub = names.filter(f => f.endsWith('.json')); assert.equal(pub.length, 1); assert.match(fs.readFileSync(path.join(a.dir, pub[0]), 'utf8'), /^\[\{"v":1,"app":"app-store","event":"released","day":"[\d-]{10}","version":"1.10"\}\]\n$/);
    for (const f of names) assert.doesNotMatch(fs.readFileSync(path.join(a.dir, f), 'latin1'), /hush|desk|travel|dana/i);
    for (const l of sh('git', ['-C', bare, 'log', '--format=%s|%an|%ae|%cn|%ce|%ad|%cd', '--date=format:%H:%M:%S %z', 'main', '--', 'log']).trim().split('\n')) assert.match(l, /^log\|logbook\|logbook@localhost\|logbook\|logbook@localhost\|(\d\d:00:00 \+0000)\|\1$/);
    fs.writeFileSync(path.join(a.dir, 'log/oops.txt'), 'x'); assert.equal(spawnSync('node', [path.join(a.dir, 'bin/logbook.js'), 'check']).status, 1); fs.rmSync(path.join(a.dir, 'log/oops.txt'));
    for (let i = 0; i < 120; i++) fs.writeFileSync(path.join(a.home, 'spool', `${i}.json`), JSON.stringify({ ...ok, id: i.toString(16).padStart(16, '0'), at: new Date().toISOString() }));
    assert.match(a.run('ship', '--now'), /waiting/);
    fs.renameSync(bare, bare + 'x'); const off = spawnSync('node', [path.join(a.dir, 'bin/logbook.js'), 'ship', '--now'], { env: a.env, encoding: 'utf8' }); assert.equal(off.status, 1); assert.match(off.stderr, /next run tries again/); fs.renameSync(bare + 'x', bare); assert.match(a.run('ship'), /Pushed/);
    sh('node', [path.join(a.dir, 'bin/logbook.js'), 'emit', 'demo', 'ran'], { env: { ...process.env, LOGBOOK_HOME: path.join(t, 'nowhere') } });
  } finally { fs.rmSync(t, { recursive: true, force: true }); }
});
