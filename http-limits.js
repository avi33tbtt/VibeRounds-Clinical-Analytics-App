'use strict';
// Request size limits and listen address (S8.15g5, security findings 12 and 13). PROTOTYPE. Synthetic data only. Not for clinical use.
//   jsonParser(env)   one middleware that picks the JSON limit per route: IMPORT_MAX_BYTES (default 512mb) for the file imports
//                     (POST /api/import-fhir, POST /api/snomed/hierarchy/load), SESSION_MAX_BYTES (100mb, the saved-session cap)
//                     for saved sessions, 16kb for POST /api/pbuilder/ask and 1mb for the other Pattern Builder routes (P13), JSON_MAX_BYTES (default 6mb) for everything else.
//   listenHost(env)   HOST if set, else 0.0.0.0 on Render (RENDER is set), else 127.0.0.1.
// Self-test: node --test http-limits.test.js

const express = require('express');

// Pattern Builder (P13): the English box takes 500 characters, so its body is small; the other builder routes carry one query model
// (an imported query file is at most 256 KB). Bigger bodies are refused with 413 before anything is parsed further.
const PBUILDER_ASK = '/api/pbuilder/ask';
const isBuilder = (req) => req.method !== 'GET' && /^\/api\/pbuilder\//.test(req.path);
const IMPORT_ROUTES = new Set(['/api/import-fhir', '/api/snomed/hierarchy/load', '/api/codedict/load']);
const isSession = (req) => (req.method === 'POST' || req.method === 'PUT') && /^\/api\/sessions(\/|$)/.test(req.path);

function jsonParser(env = process.env) {
  const small = express.json({ limit: env.JSON_MAX_BYTES || '6mb' });
  const imports = express.json({ limit: env.IMPORT_MAX_BYTES || '512mb' });
  const sessions = express.json({ limit: '100mb' });
  const ask = express.json({ limit: env.PBUILDER_ASK_MAX_BYTES || '16kb' });
  const builder = express.json({ limit: env.PBUILDER_MAX_BYTES || '1mb' });
  return (req, res, next) => (req.method === 'POST' && IMPORT_ROUTES.has(req.path) ? imports : isSession(req) ? sessions : req.method === 'POST' && req.path === PBUILDER_ASK ? ask : isBuilder(req) ? builder : small)(req, res, next);
}

const listenHost = (env = process.env) => (env.HOST && env.HOST.trim()) || (env.RENDER ? '0.0.0.0' : '127.0.0.1');

module.exports = { PBUILDER_ASK, IMPORT_ROUTES, jsonParser, listenHost };
