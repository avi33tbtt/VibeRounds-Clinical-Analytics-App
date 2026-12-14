// ehr-source-read.js: S27.03c2: one canonical patient read from a registry source, through the shared adapter, with the FHIR connector's own sign-in and URL guards (knowledge.js fhirConnect).
// PROTOTYPE. Synthetic data only. Not for clinical use. Reads only: nothing is stored or imported. interop/ holds pinned copies from the EMR repo (interop/PROVENANCE.json).
'use strict';

const { readPatient } = require('./interop/adapter');
const SOURCES = { 'vibe-emr': require('./interop/vibe-emr.json'), hapi: require('./interop/hapi.json') };

// connection: the same object /api/ehr/* takes ({ baseUrl, auth }). baseUrl is required here: no silent default server.
async function readFromSource(connection, sourceId, patientId) {
  if (!Object.hasOwn(SOURCES, sourceId)) throw new Error(`unknown source "${String(sourceId).slice(0, 40)}" (known: ${Object.keys(SOURCES).join(', ')})`);
  if (!connection || !connection.baseUrl) throw new Error('connection.baseUrl is required');
  const client = require('./knowledge').fhirConnect.pure.makeClient(connection);
  return readPatient(SOURCES[sourceId], patientId, { base: client.base, fetch: (url) => client.request(url) });
}

module.exports = { readFromSource };
