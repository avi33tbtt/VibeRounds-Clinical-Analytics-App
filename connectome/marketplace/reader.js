'use strict';
// VCC-FHIR Marketplace reader (T-040). Read-only. No dependencies (Node >= 18).
//   loadMarketplace(source, opts) -> Promise<Marketplace>
//     source: a local clone path (string) | { kind: 'local', dir } | { kind: 'http', baseUrl, fetch? }
//     opts:   { strict = true, maxBytes = 5 MB, timeoutMs = 15000 }
//   Reads index.json, catalog.json, refresh.json (optional) and fhir/manifest.json, then verifies:
//     - every file listed in fhir/manifest.json  (sha256 and byte length)
//     - every artefact listed in index.json      (sha256 of artefacts/<id>/<version>.json)
//   FAILS CLOSED: with strict (default) any problem throws MarketplaceError and nothing is returned.
//   With strict:false the result carries verification.ok = false and the failure list; do not use the content then.
//   A matching checksum proves the same bytes, not who published them or that they are safe (Marketplace README).
//   Paths are relative, forward-slash, no "..": anything else is refused (also protects the local clone).
// Self-test:  node src/marketplace/reader.js --selftest   (set VCC_MARKETPLACE_DIR to also verify a real clone)

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FORMATS = { index: 'ccis-market/1', manifest: 'vibe-market-fhir/1' };
const DEFAULTS = { maxBytes: 5 * 1024 * 1024, timeoutMs: 15000 };
const SAFE_PATH = /^(?!\/)(?!.*(^|\/)\.\.(\/|$))[A-Za-z0-9._\-\/]+$/;
const SHA_RE = /^[0-9a-f]{64}$/;

class MarketplaceError extends Error {
  constructor(message, failures) { super(message); this.name = 'MarketplaceError'; this.failures = failures || []; }
}

const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');
const isObj = x => x !== null && typeof x === 'object' && !Array.isArray(x);

function checkPath(rel) {
  if (typeof rel !== 'string' || !SAFE_PATH.test(rel)) throw new MarketplaceError(`unsafe path refused: ${JSON.stringify(rel)}`, [{ code: 'unsafe-path', path: String(rel) }]);
  return rel;
}

// ---- sources: one async function, readBytes(rel) -> Buffer, or throws ----
function makeSource(source, opts) {
  if (typeof source === 'string') source = { kind: 'local', dir: source };
  if (!isObj(source)) throw new MarketplaceError('source must be a path or { kind, ... }');
  if (source.kind === 'local') {
    const root = path.resolve(source.dir);
    return {
      describe: `local:${root}`,
      async readBytes(rel) {
        checkPath(rel);
        const full = path.resolve(root, rel);
        if (full !== root && !full.startsWith(root + path.sep)) throw new MarketplaceError(`path escapes the clone: ${rel}`, [{ code: 'unsafe-path', path: rel }]);
        let st; try { st = fs.statSync(full); } catch (e) { throw notFound(rel); }
        if (!st.isFile()) throw notFound(rel);
        if (st.size > opts.maxBytes) throw tooBig(rel);
        return fs.readFileSync(full);
      }
    };
  }
  if (source.kind === 'http') {
    const base = String(source.baseUrl || '');
    if (!/^https?:\/\//.test(base)) throw new MarketplaceError('http source needs an absolute baseUrl');
    const baseUrl = base.endsWith('/') ? base : base + '/';
    const doFetch = source.fetch || globalThis.fetch;
    if (typeof doFetch !== 'function') throw new MarketplaceError('no fetch available (Node >= 18 required)');
    return {
      describe: `http:${baseUrl}`,
      async readBytes(rel) {
        checkPath(rel);
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), opts.timeoutMs);
        try {
          const res = await doFetch(baseUrl + rel, { signal: ctl.signal, redirect: 'follow' });
          if (res.status === 404) throw notFound(rel);
          if (!res.ok) throw new MarketplaceError(`HTTP ${res.status} for ${rel}`, [{ code: 'http-error', path: rel, status: res.status }]);
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length > opts.maxBytes) throw tooBig(rel);
          return buf;
        } catch (e) {
          if (e instanceof MarketplaceError) throw e;
          throw new MarketplaceError(`could not fetch ${rel}: ${e.name === 'AbortError' ? 'timeout' : e.message}`, [{ code: 'fetch-failed', path: rel }]);
        } finally { clearTimeout(timer); }
      }
    };
  }
  throw new MarketplaceError(`unknown source kind: ${source.kind}`);
}
const notFound = rel => new MarketplaceError(`not found: ${rel}`, [{ code: 'missing', path: rel }]);
const tooBig = rel => new MarketplaceError(`file too large: ${rel}`, [{ code: 'too-large', path: rel }]);

function parseJson(buf, rel) {
  try { return JSON.parse(buf.toString('utf8')); }
  catch (e) { throw new MarketplaceError(`invalid JSON in ${rel}: ${e.message}`, [{ code: 'bad-json', path: rel }]); }
}

async function loadMarketplace(sourceSpec, options) {
  const opts = Object.assign({ strict: true }, DEFAULTS, options || {});
  const src = makeSource(sourceSpec, opts);
  const failures = [];
  const fail = (code, p, message) => failures.push({ code, path: p, message });
  const bytes = new Map(); // verified-by-path content, so callers never re-read unverified bytes

  const required = async rel => { const b = await src.readBytes(rel); bytes.set(rel, b); return b; };
  const indexBuf = await required('index.json');
  const manifestBuf = await required('fhir/manifest.json');
  const index = parseJson(indexBuf, 'index.json');
  const manifest = parseJson(manifestBuf, 'fhir/manifest.json');

  let catalog = null, refresh = null;
  // catalog.json and refresh.json are optional navigation/refresh data: absent = null, present but invalid JSON = error
  const optional = async rel => { try { return parseJson(await src.readBytes(rel), rel); } catch (e) { if (e.failures && e.failures[0] && e.failures[0].code === 'missing') return null; throw e; } };
  catalog = await optional('catalog.json');
  refresh = await optional('refresh.json');

  // structure
  if (!isObj(index) || index.format !== FORMATS.index || !Array.isArray(index.entries)) fail('bad-format', 'index.json', `expected format ${FORMATS.index} with entries[]`);
  if (!isObj(manifest) || manifest.format !== FORMATS.manifest || !Array.isArray(manifest.files)) fail('bad-format', 'fhir/manifest.json', `expected format ${FORMATS.manifest} with files[]`);

  const counts = { fhirFiles: 0, artefacts: 0 };
  // FHIR files: sha256 + bytes from manifest
  if (Array.isArray(manifest && manifest.files)) {
    for (const f of manifest.files) {
      if (!isObj(f) || typeof f.path !== 'string') { fail('bad-entry', 'fhir/manifest.json', 'manifest file entry without path'); continue; }
      if (!SHA_RE.test(String(f.sha256))) { fail('bad-entry', f.path, 'manifest sha256 is not 64 hex characters'); continue; }
      let buf;
      try { buf = await required(f.path); } catch (e) { for (const x of (e.failures || [{ code: 'read-failed', path: f.path }])) fail(x.code, f.path, e.message); continue; }
      counts.fhirFiles++;
      if (sha256(buf) !== f.sha256) fail('sha-mismatch', f.path, 'sha256 differs from fhir/manifest.json');
      else if (Number.isInteger(f.bytes) && buf.length !== f.bytes) fail('bytes-mismatch', f.path, `expected ${f.bytes} bytes, got ${buf.length}`);
    }
  }
  // CCIS artefacts: sha256 from index.json ("sha256:<hex>")
  if (Array.isArray(index && index.entries)) {
    for (const e of index.entries) {
      if (!isObj(e) || typeof e.path !== 'string') { fail('bad-entry', 'index.json', 'index entry without path'); continue; }
      const m = /^sha256:([0-9a-f]{64})$/.exec(String(e.checksum));
      if (!m) { fail('bad-entry', e.path, 'index checksum is not sha256:<64 hex>'); continue; }
      let buf;
      try { buf = await required(e.path); } catch (err) { for (const x of (err.failures || [{ code: 'read-failed', path: e.path }])) fail(x.code, e.path, err.message); continue; }
      counts.artefacts++;
      if (sha256(buf) !== m[1]) fail('sha-mismatch', e.path, 'sha256 differs from index.json');
    }
  }

  const verification = { ok: failures.length === 0, failures, counts, source: src.describe, checkedAt: new Date().toISOString() };
  if (!verification.ok && opts.strict) {
    throw new MarketplaceError(`Marketplace verification failed (${failures.length} problem${failures.length === 1 ? '' : 's'}): ` + failures.slice(0, 5).map(f => `${f.code} ${f.path}`).join('; '), failures);
  }

  const verified = rel => { if (!verification.ok) throw new MarketplaceError('refusing to read from an unverified Marketplace'); checkPath(rel); if (!bytes.has(rel)) throw notFound(rel); return bytes.get(rel); };
  return {
    source: src.describe,
    index, catalog, manifest, refresh, verification,
    // content accessors: only verified, already-read bytes (index/manifest-listed files)
    readFile: verified,
    readJson: rel => parseJson(verified(rel), rel),
    readFhirJson: rel => parseJson(verified(rel), rel),
    entries: () => index.entries.slice(),
    fhirFiles: () => manifest.files.map(f => Object.assign({}, f)),
    sha256: rel => sha256(verified(rel))
  };
}

module.exports = { loadMarketplace, MarketplaceError, FORMATS, sha256 };

// ---------------- self-test ----------------
module.exports.selftest = async function selftest() {
  const assert = require('assert');
  const os = require('os');
  const http = require('http');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vcc-mp-'));
  const w = (rel, content) => { const p = path.join(tmp, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); return Buffer.from(content); };
  const art = w('artefacts/demo/0.1.0.json', '{"id":"demo","version":"0.1.0"}');
  const f1 = w('fhir/case/pathways/p1.json', '{"id":"p1"}\n');
  const f2 = w('fhir/cohort/modules/m1.json', '{"key":"m1"}\n');
  w('index.json', JSON.stringify({ format: FORMATS.index, entries: [{ id: 'demo', type: 'pathway', version: '0.1.0', status: 'draft', path: 'artefacts/demo/0.1.0.json', checksum: 'sha256:' + sha256(art) }] }));
  w('catalog.json', JSON.stringify({ format: 'x', counts: {} }));
  w('refresh.json', JSON.stringify({ refresh: [] }));
  w('fhir/manifest.json', JSON.stringify({ format: FORMATS.manifest, files: [
    { path: 'fhir/case/pathways/p1.json', role: 'template', sha256: sha256(f1), bytes: f1.length },
    { path: 'fhir/cohort/modules/m1.json', role: 'disease-module', sha256: sha256(f2), bytes: f2.length }] }));

  const rejects = async (p, code) => { try { await p; } catch (e) { assert.ok(e instanceof MarketplaceError, 'expected MarketplaceError, got ' + e); assert.ok(e.failures.some(f => f.code === code), `expected ${code}, got ${JSON.stringify(e.failures)}`); return; } assert.fail('expected rejection: ' + code); };
  const restore = (rel, buf) => fs.writeFileSync(path.join(tmp, rel), buf);

  // 1. good local clone
  const mp = await loadMarketplace(tmp);
  assert.ok(mp.verification.ok);
  assert.deepStrictEqual(mp.verification.counts, { fhirFiles: 2, artefacts: 1 });
  assert.strictEqual(mp.readFhirJson('fhir/case/pathways/p1.json').id, 'p1');
  assert.strictEqual(mp.entries().length, 1);
  assert.strictEqual(mp.sha256('fhir/cohort/modules/m1.json'), sha256(f2));
  assert.deepStrictEqual(mp.refresh, { refresh: [] });
  // accessor refuses files that were never verified
  assert.throws(() => mp.readFile('catalog.json'), MarketplaceError);

  // 2. tampered FHIR file (same length), longer file, missing file
  fs.writeFileSync(path.join(tmp, 'fhir/case/pathways/p1.json'), '{"id":"pX"}\n');
  await rejects(loadMarketplace(tmp), 'sha-mismatch');
  restore('fhir/case/pathways/p1.json', f1);
  fs.unlinkSync(path.join(tmp, 'fhir/cohort/modules/m1.json'));
  await rejects(loadMarketplace(tmp), 'missing');
  restore('fhir/cohort/modules/m1.json', f2);

  // 3. tampered CCIS artefact
  fs.writeFileSync(path.join(tmp, 'artefacts/demo/0.1.0.json'), '{"id":"demo","version":"9"}');
  await rejects(loadMarketplace(tmp), 'sha-mismatch');
  restore('artefacts/demo/0.1.0.json', art);

  // 4. non-strict returns the report instead of throwing, and then refuses to hand out content
  fs.writeFileSync(path.join(tmp, 'fhir/case/pathways/p1.json'), '{"id":"pX"}\n');
  const soft = await loadMarketplace(tmp, { strict: false });
  assert.ok(!soft.verification.ok && soft.verification.failures[0].path === 'fhir/case/pathways/p1.json');
  assert.throws(() => soft.readFhirJson('fhir/case/pathways/p1.json'), MarketplaceError);
  restore('fhir/case/pathways/p1.json', f1);

  // 5. bad manifest entries, bad formats, bad JSON, unsafe paths
  const good = fs.readFileSync(path.join(tmp, 'fhir/manifest.json'));
  const withManifest = obj => fs.writeFileSync(path.join(tmp, 'fhir/manifest.json'), JSON.stringify(obj));
  const man = JSON.parse(good);
  withManifest(Object.assign({}, man, { files: [{ path: '../evil.json', sha256: sha256(f1) }] }));
  await rejects(loadMarketplace(tmp), 'unsafe-path');
  withManifest(Object.assign({}, man, { files: [{ path: '/etc/passwd', sha256: sha256(f1) }] }));
  await rejects(loadMarketplace(tmp), 'unsafe-path');
  withManifest(Object.assign({}, man, { files: [{ path: 'fhir/case/pathways/p1.json', sha256: 'abc' }] }));
  await rejects(loadMarketplace(tmp), 'bad-entry');
  withManifest(Object.assign({}, man, { files: [Object.assign({}, man.files[0], { bytes: 3 })] }));
  await rejects(loadMarketplace(tmp), 'bytes-mismatch');
  withManifest(Object.assign({}, man, { format: 'other/1' }));
  await rejects(loadMarketplace(tmp), 'bad-format');
  fs.writeFileSync(path.join(tmp, 'fhir/manifest.json'), '{nope');
  await rejects(loadMarketplace(tmp), 'bad-json');
  fs.writeFileSync(path.join(tmp, 'fhir/manifest.json'), good);
  const idxGood = fs.readFileSync(path.join(tmp, 'index.json'));
  fs.writeFileSync(path.join(tmp, 'index.json'), JSON.stringify({ format: 'ccis-market/1', entries: [{ path: 'artefacts/demo/0.1.0.json', checksum: 'md5:zz' }] }));
  await rejects(loadMarketplace(tmp), 'bad-entry');
  fs.writeFileSync(path.join(tmp, 'index.json'), idxGood);
  await assert.rejects(loadMarketplace(path.join(tmp, 'nope')), MarketplaceError);   // no such clone
  await assert.rejects(loadMarketplace({ kind: 'ftp' }), MarketplaceError);

  // 6. http source (local test server; no internet needed)
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\/base\//, '');
    const p = path.join(tmp, rel);
    if (!req.url.startsWith('/base/') || !fs.existsSync(p) || !fs.statSync(p).isFile()) { res.statusCode = 404; return res.end('no'); }
    res.end(fs.readFileSync(p));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/base/`;
  try {
    const hp = await loadMarketplace({ kind: 'http', baseUrl: base });
    assert.ok(hp.verification.ok && hp.verification.counts.fhirFiles === 2);
    assert.strictEqual(hp.readFhirJson('fhir/case/pathways/p1.json').id, 'p1');
    fs.writeFileSync(path.join(tmp, 'fhir/case/pathways/p1.json'), '{"id":"pX"}\n');
    await rejects(loadMarketplace({ kind: 'http', baseUrl: base }), 'sha-mismatch');
    restore('fhir/case/pathways/p1.json', f1);
    fs.unlinkSync(path.join(tmp, 'index.json'));
    await rejects(loadMarketplace({ kind: 'http', baseUrl: base }), 'missing');
    restore('index.json', idxGood);
    await assert.rejects(loadMarketplace({ kind: 'http', baseUrl: `http://127.0.0.1:${server.address().port}/wrong/` }), MarketplaceError);
    await rejects(loadMarketplace({ kind: 'http', baseUrl: base }, { maxBytes: 10 }), 'too-large');
  } finally { server.close(); }

  fs.rmSync(tmp, { recursive: true, force: true });

  // 7. the real cloned Marketplace (plan check): VCC_MARKETPLACE_DIR, or a sibling clone
  const candidates = [process.env.VCC_MARKETPLACE_DIR, path.join(__dirname, '..', '..', '..', 'Vibe-Rounds---Marketplace'), path.join(__dirname, '..', '..', 'cache', 'Vibe-Rounds---Marketplace')].filter(Boolean);
  const real = candidates.find(d => fs.existsSync(path.join(d, 'fhir', 'manifest.json')));
  let realNote;
  if (real) {
    const r = await loadMarketplace(real);
    assert.ok(r.verification.ok);
    assert.strictEqual(r.verification.counts.fhirFiles, r.manifest.files.length);
    assert.strictEqual(r.verification.counts.artefacts, r.index.entries.length);
    realNote = `real clone verified: ${r.verification.counts.fhirFiles} FHIR files, ${r.verification.counts.artefacts} artefacts (${real})`;
  } else realNote = 'real clone NOT FOUND, skipped (set VCC_MARKETPLACE_DIR to a clone of Vibe-Rounds---Marketplace)';
  console.log(`reader.js selftest: ok (local, tamper, http, bad-input cases). ${realNote}`);
};
if (require.main === module && process.argv.includes('--selftest')) module.exports.selftest().catch(e => { console.error(e); process.exit(1); });
