'use strict';
// VCC-FHIR Marketplace sync, the "Update" engine (T-044). No dependencies (Node >= 18).
//   sync(source, { cacheDir, now? }) -> Promise<{ status, snapshot, fingerprint, counts, previous }>
//     source: anything reader.js accepts (local clone path, { kind: 'http', baseUrl })
//     status: 'first' (no snapshot yet) | 'updated' (content differs from the current snapshot) | 'up-to-date' (nothing written)
//   Everything is verified by reader.js first (sha256 of every listed file). FAILS CLOSED: on any problem it throws, writes nothing
//   that is promoted, and the previous snapshot stays current. A snapshot is built in a temporary folder and renamed, then
//   cache/sync-state.json is replaced. Older snapshots are never deleted here.
//   current(cacheDir) -> { dir, state } | null
// Layout:  <cacheDir>/marketplace/<timestamp>/ (same relative paths as the Marketplace)  and  <cacheDir>/sync-state.json
// catalog.json and refresh.json are navigation data read as JSON by the reader; they are stored re-serialised, not byte for byte.
//   syncFrom(sources, opts) -> sync() with the first source that can be read; adds `tried` (sources skipped). A source is skipped only when it cannot be
//     reached (fetch-failed, http-error, missing); a checksum or format problem stops everything, so a bad copy is never hidden by a good one.
//     A local source may carry `pull: true` to run `git pull --ff-only` in the clone first (a failed pull counts as not reachable).
//   DEFAULT_SOURCES: the Pages address, then raw GitHub (both configurable by passing your own list).
//   refresh.json (Marketplace ED-192): a listed file must be at its reviewed `to` checksum, and a file that changed since the current snapshot is accepted
//   only if refresh.json lists that path with `from` = the old and `to` = the new checksum (released files never change, so they are refused).
// Self-test:  node src/marketplace/sync.js --selftest

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { loadMarketplace, MarketplaceError } = require('./reader');

const STATE_FORMAT = 'vcc-fhir/sync-state/1';
const sha = b => crypto.createHash('sha256').update(b).digest('hex');

const DEFAULT_SOURCES = [
  { kind: 'http', baseUrl: 'https://avi33tbtt.github.io/Vibe-Rounds---Marketplace/' },
  { kind: 'http', baseUrl: 'https://raw.githubusercontent.com/avi33tbtt/Vibe-Rounds---Marketplace/main/' }
];
const UNREACHABLE = new Set(['fetch-failed', 'http-error', 'missing']);

class SyncError extends MarketplaceError { constructor(message, failures) { super(message, failures); this.name = 'SyncError'; } }

function readState(cacheDir) {
  const file = path.join(cacheDir, 'sync-state.json');
  if (!fs.existsSync(file)) return null;
  let s;
  try { s = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw new SyncError('sync-state.json is not valid JSON; refusing to guess', [{ code: 'bad-state', path: 'sync-state.json' }]); }
  if (!s || s.format !== STATE_FORMAT || typeof s.current !== 'string' || !/^[A-Za-z0-9._-]+$/.test(s.current)) throw new SyncError('sync-state.json is not a sync state; refusing to guess', [{ code: 'bad-state', path: 'sync-state.json' }]);
  return s;
}

function current(cacheDir) {
  const state = readState(cacheDir);
  return state ? { dir: path.join(cacheDir, 'marketplace', state.current), state } : null;
}

// What is stored, as { relative path -> bytes }: index, manifest, every listed file, and the two optional JSON files.
function collect(mp) {
  const files = new Map();
  for (const rel of ['index.json', 'fhir/manifest.json']) files.set(rel, mp.readFile(rel));
  for (const f of mp.fhirFiles()) files.set(f.path, mp.readFile(f.path));
  for (const e of mp.entries()) files.set(e.path, mp.readFile(e.path));
  if (mp.catalog) files.set('catalog.json', Buffer.from(JSON.stringify(mp.catalog, null, 2) + '\n'));
  if (mp.refresh) files.set('refresh.json', Buffer.from(JSON.stringify(mp.refresh, null, 2) + '\n'));
  return files;
}
const fingerprintOf = files => sha([...files].map(([p, b]) => `${p}\t${sha(b)}`).sort().join('\n'));

// refresh.json rules; `prevDir` is the current snapshot or null. Throws with every problem found.
function checkRefresh(files, mp, prevDir) {
  const problems = [], add = (code, p, message) => problems.push({ code, path: p, message });
  const list = (mp.refresh && Array.isArray(mp.refresh.refresh)) ? mp.refresh.refresh : [];
  const listed = new Map();
  for (const r of list) {
    if (!r || typeof r.path !== 'string' || !/^[0-9a-f]{64}$/.test(String(r.from)) || !/^[0-9a-f]{64}$/.test(String(r.to))) { add('bad-entry', 'refresh.json', 'refresh entry needs path, from and to (sha256)'); continue; }
    listed.set(r.path, r);
    const b = files.get(r.path);
    if (b && sha(b) !== r.to) add('refresh-mismatch', r.path, 'listed file is not at its reviewed checksum');
  }
  if (prevDir) for (const e of mp.entries()) {
    const old = path.join(prevDir, e.path);
    if (!fs.existsSync(old)) continue;
    const was = sha(fs.readFileSync(old)), now = sha(files.get(e.path)), r = listed.get(e.path);
    if (was !== now && !(r && r.from === was && r.to === now)) add('unlisted-change', e.path, 'file changed since the last snapshot and refresh.json does not list this change');
  }
  if (problems.length) throw new SyncError(`refresh check failed: ${problems.slice(0, 3).map(f => `${f.code} ${f.path}`).join('; ')}`, problems);
}

function writeAtomic(file, text) { const tmp = file + '.tmp'; fs.writeFileSync(tmp, text); fs.renameSync(tmp, file); }

async function sync(source, options) {
  const opts = options || {};
  if (!opts.cacheDir) throw new SyncError('cacheDir is required');
  const now = (opts.now || (() => new Date()))();
  const previous = readState(opts.cacheDir);
  const mp = await loadMarketplace(source, opts.reader);          // throws on any mismatch: nothing below runs
  const files = collect(mp);
  checkRefresh(files, mp, previous && path.join(opts.cacheDir, 'marketplace', previous.current));
  const fingerprint = fingerprintOf(files);
  const counts = { files: files.size, ...mp.verification.counts };
  if (previous && previous.fingerprint === fingerprint) return { status: 'up-to-date', snapshot: previous.current, fingerprint, counts, previous: previous.current };

  const root = path.join(opts.cacheDir, 'marketplace');
  fs.mkdirSync(root, { recursive: true });
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  let name = stamp, n = 0;
  while (fs.existsSync(path.join(root, name))) name = `${stamp}-${++n}`;
  const tmp = path.join(root, `.tmp-${name}`);
  fs.rmSync(tmp, { recursive: true, force: true });
  try {
    for (const [rel, bytes] of files) {
      const full = path.join(tmp, rel);
      if (!full.startsWith(tmp + path.sep)) throw new SyncError(`path escapes the snapshot: ${rel}`, [{ code: 'unsafe-path', path: rel }]);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, bytes);
    }
    fs.renameSync(tmp, path.join(root, name));
  } catch (e) { fs.rmSync(tmp, { recursive: true, force: true }); throw e; }
  writeAtomic(path.join(opts.cacheDir, 'sync-state.json'), JSON.stringify({ format: STATE_FORMAT, current: name, fingerprint, source: mp.source, fetchedAt: now.toISOString(), counts, previous: previous ? previous.current : null }, null, 2) + '\n');
  return { status: previous ? 'updated' : 'first', snapshot: name, fingerprint, counts, previous: previous ? previous.current : null };
}

function pull(dir) {
  const r = spawnSync('git', ['-C', dir, 'pull', '--ff-only', '--quiet'], { encoding: 'utf8' });
  if (r.status !== 0) throw new SyncError(`git pull failed in ${dir}: ${String(r.stderr || r.error || '').trim().slice(0, 200)}`, [{ code: 'fetch-failed', path: dir }]);
}

async function syncFrom(sources, options) {
  const tried = [];
  for (const src of sources || DEFAULT_SOURCES) {
    try {
      if (src.pull) pull(src.dir);
      return { ...(await sync(src, options)), tried };
    } catch (e) {
      const f = e.failures || [];
      if (e instanceof MarketplaceError && f.length && f.every(x => UNREACHABLE.has(x.code))) { tried.push({ source: src.baseUrl || src.dir, error: e.message }); continue; }
      throw e;
    }
  }
  throw new SyncError('no Marketplace source could be reached: ' + tried.map(t => `${t.source} (${t.error})`).join('; '), [{ code: 'no-source', path: '' }]);
}

module.exports = { sync, syncFrom, current, SyncError, STATE_FORMAT, DEFAULT_SOURCES };

// ---- self-test (a small local Marketplace in a temporary folder) ---------------------------------------------------------
module.exports.selftest = async function selftest() {
  const assert = require('assert');
  const os = require('os');
  const mk = p => fs.mkdtempSync(path.join(os.tmpdir(), p));
  const mkt = mk('vcc-sync-mkt-'), cache = path.join(mk('vcc-sync-cache-'), 'cache');
  const w = (rel, content) => { const p = path.join(mkt, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); return Buffer.from(content); };
  const build = (m1, artText) => {
    const art = w('artefacts/demo/0.1.0.json', artText || '{"id":"demo","version":"0.1.0"}');
    const f1 = w('fhir/case/pathways/p1.json', '{"id":"p1"}\n'), f2 = w('fhir/cohort/modules/m1.json', m1);
    w('index.json', JSON.stringify({ format: 'ccis-market/1', entries: [{ id: 'demo', type: 'pathway', version: '0.1.0', status: 'draft', path: 'artefacts/demo/0.1.0.json', checksum: 'sha256:' + sha(art) }] }));
    w('catalog.json', JSON.stringify({ format: 'x', counts: {} }));
    w('fhir/manifest.json', JSON.stringify({ format: 'vibe-market-fhir/1', files: [{ path: 'fhir/case/pathways/p1.json', sha256: sha(f1), bytes: f1.length }, { path: 'fhir/cohort/modules/m1.json', sha256: sha(f2), bytes: f2.length }] }));
  };
  const dirs = () => fs.readdirSync(path.join(cache, 'marketplace')).sort();
  const rejects = async (p, code) => { try { await p; } catch (e) { assert.ok(e instanceof MarketplaceError && e.failures.some(f => f.code === code), `expected ${code}, got ${e.message}`); return; } assert.fail('expected rejection: ' + code); };
  let tick = 0; const now = () => new Date(Date.UTC(2026, 11, 10, 8, 0, tick++));

  // first sync: snapshot is a byte copy, state points at it
  build('{"key":"m1"}\n');
  assert.strictEqual(current(cache), null);
  const a = await sync(mkt, { cacheDir: cache, now });
  assert.strictEqual(a.status, 'first');
  assert.deepStrictEqual(a.counts, { files: 6, fhirFiles: 2, artefacts: 1 });
  const snapA = path.join(cache, 'marketplace', a.snapshot);
  assert.ok(fs.readFileSync(path.join(snapA, 'fhir/cohort/modules/m1.json')).equals(fs.readFileSync(path.join(mkt, 'fhir/cohort/modules/m1.json'))));
  assert.strictEqual(current(cache).dir, snapA);
  // second sync, nothing changed: nothing written
  const stateBefore = fs.readFileSync(path.join(cache, 'sync-state.json'), 'utf8');
  const b = await sync(mkt, { cacheDir: cache, now });
  assert.deepStrictEqual([b.status, b.snapshot, dirs().length], ['up-to-date', a.snapshot, 1]);
  assert.strictEqual(fs.readFileSync(path.join(cache, 'sync-state.json'), 'utf8'), stateBefore);
  // a changed file is picked up; the old snapshot stays on disk
  build('{"key":"m1","v":2}\n');
  const c = await sync(mkt, { cacheDir: cache, now });
  assert.deepStrictEqual([c.status, c.previous, dirs().length], ['updated', a.snapshot, 2]);
  assert.notStrictEqual(c.fingerprint, a.fingerprint);
  assert.strictEqual(current(cache).state.current, c.snapshot);
  // a tampered file (listed checksum no longer matches): rejected, old snapshot stays current, no folder left behind
  fs.writeFileSync(path.join(mkt, 'fhir/case/pathways/p1.json'), '{"id":"pX"}\n');
  await rejects(sync(mkt, { cacheDir: cache, now }), 'sha-mismatch');
  assert.deepStrictEqual([current(cache).state.current, dirs().length], [c.snapshot, 2]);
  // a tampered first sync writes no state at all
  const fresh = path.join(mk('vcc-sync-cache-'), 'cache');
  await rejects(sync(mkt, { cacheDir: fresh, now }), 'sha-mismatch');
  assert.ok(!fs.existsSync(path.join(fresh, 'sync-state.json')) && !fs.existsSync(path.join(fresh, 'marketplace')));
  // a damaged state file is refused, not guessed
  build('{"key":"m1","v":2}\n');
  fs.writeFileSync(path.join(cache, 'sync-state.json'), '{nope');
  await rejects(sync(mkt, { cacheDir: cache, now }), 'bad-state');

  // refresh.json: a changed artefact needs a matching listing; a listed file must be at its `to` checksum
  const oldArt = sha(fs.readFileSync(path.join(mkt, 'artefacts/demo/0.1.0.json'))), newText = '{"id":"demo","version":"0.1.0","r":2}';
  const cache2 = path.join(mk('vcc-sync-cache-'), 'cache');
  await sync(mkt, { cacheDir: cache2, now });
  build('{"key":"m1","v":2}\n', newText);
  await rejects(sync(mkt, { cacheDir: cache2, now }), 'unlisted-change');
  const listing = to => w('refresh.json', JSON.stringify({ refresh: [{ path: 'artefacts/demo/0.1.0.json', from: oldArt, to, reason: 'test' }] }));
  listing('0'.repeat(64));
  await rejects(sync(mkt, { cacheDir: cache2, now }), 'refresh-mismatch');
  listing(sha(Buffer.from(newText)));
  assert.strictEqual((await sync(mkt, { cacheDir: cache2, now })).status, 'updated');

  // sources: Pages not live (404) falls back to raw; a bad copy does not fall back; an unreachable pull is reported
  const http = require('http');
  const server = http.createServer((req, res) => {
    const m = /^\/(pages|raw)\/(.*)$/.exec(req.url); const f = m && m[1] === 'raw' && path.join(mkt, m[2]);
    if (!f || !fs.existsSync(f)) { res.statusCode = 404; return res.end('no'); }
    res.end(fs.readFileSync(f));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = k => ({ kind: 'http', baseUrl: `http://127.0.0.1:${server.address().port}/${k}/` });
  try {
    const cache3 = path.join(mk('vcc-sync-cache-'), 'cache');
    const viaRaw = await syncFrom([base('pages'), base('raw')], { cacheDir: cache3, now });
    assert.deepStrictEqual([viaRaw.status, viaRaw.tried.length], ['first', 1]);
    fs.writeFileSync(path.join(mkt, 'fhir/case/pathways/p1.json'), '{"id":"pX"}\n');
    await rejects(syncFrom([base('raw'), mkt], { cacheDir: path.join(mk('vcc-sync-cache-'), 'cache'), now }), 'sha-mismatch');
    build('{"key":"m1","v":2}\n', newText);
    await assert.rejects(syncFrom([base('pages')], { cacheDir: cache3, now }), e => e.failures[0].code === 'no-source');
  } finally { server.close(); }
  await assert.rejects(syncFrom([{ kind: 'local', dir: mk('vcc-notgit-'), pull: true }], { cacheDir: cache2, now }), e => e.failures[0].code === 'no-source');

  // git pull: a clone that is behind picks up the new commit
  const git = (cwd, ...a) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8' }); assert.strictEqual(r.status, 0, r.stderr); };
  git(mkt, 'init', '-q'); git(mkt, 'add', '-A'); git(mkt, 'commit', '-qm', 'one');
  const clone = path.join(mk('vcc-sync-clone-'), 'c'); git(path.dirname(clone), 'clone', '-q', mkt, clone);
  const cache4 = path.join(mk('vcc-sync-cache-'), 'cache'), src = { kind: 'local', dir: clone, pull: true };
  await syncFrom([src], { cacheDir: cache4, now });
  build('{"key":"m1","v":3}\n', newText); git(mkt, 'add', '-A'); git(mkt, 'commit', '-qm', 'two');
  assert.strictEqual((await syncFrom([src], { cacheDir: cache4, now })).status, 'updated');
  console.log('sync.js selftest: ok (first, up to date, changed, tampered, damaged state, refresh rules, fallback, git pull)');
};
if (require.main === module && process.argv.includes('--selftest')) module.exports.selftest().catch(e => { console.error(e); process.exit(1); });
