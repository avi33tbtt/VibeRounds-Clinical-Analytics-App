'use strict';
// Request size limits and listen address (S8.15g5, security findings 12 and 13). PROTOTYPE. Synthetic data only. Not for clinical use.
//   jsonParser(env)   one middleware that picks the JSON limit per route: IMPORT_MAX_BYTES (default 512mb) for the file imports
//                     (POST /api/import-fhir, POST /api/snomed/hierarchy/load), SESSION_MAX_BYTES (100mb, the saved-session cap)
//                     for saved sessions, JSON_MAX_BYTES (default 6mb) for everything else.
//   listenHost(env)   HOST if set, else 0.0.0.0 on Render (RENDER is set), else 127.0.0.1.
// Self-test: node --test http-limits.test.js

const express = require('express');

const IMPORT_ROUTES = new Set(['/api/import-fhir', '/api/snomed/hierarchy/load', '/api/codedict/load']);
const isSession = (req) => (req.method === 'POST' || req.method === 'PUT') && /^\/api\/sessions(\/|$)/.test(req.path);

function jsonParser(env = process.env) {
  const small = express.json({ limit: env.JSON_MAX_BYTES || '6mb' });
  const imports = express.json({ limit: env.IMPORT_MAX_BYTES || '512mb' });
  const sessions = express.json({ limit: '100mb' });
  return (req, res, next) => (req.method === 'POST' && IMPORT_ROUTES.has(req.path) ? imports : isSession(req) ? sessions : small)(req, res, next);
}

const listenHost = (env = process.env) => (env.HOST && env.HOST.trim()) || (env.RENDER ? '0.0.0.0' : '127.0.0.1');

module.exports = { IMPORT_ROUTES, jsonParser, listenHost };
