// S8.15g5b (finding 18): the FHIR fetch refuses names that lead to a private network. No database; DNS is faked.
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
process.env.EHR_BASE_URL = 'http://127.0.0.1:9';
const { pure } = require('./knowledge').fhirConnect || require('./knowledge');
const { isPrivateAddress: priv, guardResolved, makeClient } = pure;

const U = s => new URL(s);
const dnsTo = (...addrs) => async () => addrs.map(address => ({ address, family: address.includes(':') ? 6 : 4 }));

test('isPrivateAddress: private, loopback, link-local, shared, multicast and mapped forms are private; public ones are not', () => {
  for (const a of ['10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '127.0.0.2', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '198.18.0.1', '::1', '::', 'fd12::1', 'fe80::1', 'ff02::1', '::ffff:10.0.0.1', '::ffff:7f00:1', '::ffff:c0a8:101', 'not-an-ip'])
    assert.strictEqual(priv(a), true, a);
  for (const a of ['8.8.8.8', '172.15.0.1', '172.32.0.1', '100.63.0.1', '100.128.0.1', '192.169.0.1', '2606:4700::1111', '::ffff:8.8.8.8'])
    assert.strictEqual(priv(a), false, a);
});

test('guardResolved: public names pass; names resolving to a private address, or any one of several, are refused', async () => {
  await guardResolved(U('https://fhir.example.org/r4'), 'URL', { lookup: dnsTo('93.184.216.34'), allowed: [] });
  for (const bad of [['10.0.0.5'], ['93.184.216.34', '192.168.0.9'], ['127.0.0.1'], ['169.254.169.254'], ['fd00::1'], []])
    await assert.rejects(guardResolved(U('https://fhir.example.org/r4'), 'URL', { lookup: dnsTo(...bad), allowed: [] }), e => e.status === 400 && /private-network/.test(e.message), JSON.stringify(bad));
  await assert.rejects(guardResolved(U('https://10.1.1.1/r4'), 'URL', { lookup: dnsTo(), allowed: [] }), e => e.status === 400);
  await assert.rejects(guardResolved(U('https://[fd00::1]/r4'), 'URL', { lookup: dnsTo(), allowed: [] }), e => e.status === 400);
  await assert.rejects(guardResolved(U('https://nowhere.example/r4'), 'URL', { lookup: async () => { throw new Error('ENOTFOUND'); }, allowed: [] }), e => e.status === 502);
});

test('guardResolved: EHR_ALLOWED_HOSTS and a loopback name the person typed stay allowed', async () => {
  await guardResolved(U('https://fhir.hospital.lan/r4'), 'URL', { lookup: dnsTo('10.0.0.5'), allowed: ['fhir.hospital.lan'] });
  for (const h of ['http://localhost:9/x', 'http://127.0.0.1:9/x', 'http://[::1]:9/x']) await guardResolved(U(h), 'URL', { lookup: dnsTo('10.0.0.5'), allowed: [] });
});

test('a client does not follow a redirect to a private address, and sends no credentials to another origin', async () => {
  const seen = [];
  const target = http.createServer((req, res) => { seen.push({ host: 'target', auth: req.headers.authorization }); res.end('{}'); });
  await new Promise(r => target.listen(0, '127.0.0.1', r));
  const tport = target.address().port;
  // the redirecting server is on loopback (allowed as typed); it points at a private-network address the guard must refuse
  const hop = http.createServer((req, res) => {
    if (req.url.startsWith('/to-private')) { res.writeHead(302, { Location: 'https://10.255.255.1:81/secret' }); return res.end(); }
    if (req.url.startsWith('/to-meta')) { res.writeHead(302, { Location: 'http://169.254.169.254/latest' }); return res.end(); }
    if (req.url.startsWith('/loop')) { res.writeHead(302, { Location: '/loop' }); return res.end(); }
    if (req.url.startsWith('/to-loopback')) { res.writeHead(302, { Location: `http://127.0.0.1:${tport}/ok` }); return res.end(); }
    res.end('{}');
  });
  await new Promise(r => hop.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${hop.address().port}`;
  try {
    const c = makeClient({ baseUrl: base + '/fhir', auth: { type: 'bearer', token: 'secret-token' } });
    await assert.rejects(c.request(base + '/to-private'), e => e.status === 400 && /private-network/.test(e.message));
    await assert.rejects(c.request(base + '/to-meta'), e => e.status === 400 && /https|blocked/.test(e.message));
    await assert.rejects(c.request(base + '/loop'), e => e.status === 502 && /redirects/.test(e.message));
    const r = await c.request(base + '/to-loopback');   // a loopback target the person's own server names is allowed, but without the token
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(seen, [{ host: 'target', auth: undefined }]);
    assert.strictEqual((await c.request(base + '/fhir/Patient')).status, 200);
  } finally { hop.close(); target.close(); }
});
