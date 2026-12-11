'use strict';
// Check a case file, route (S3.09b). POST /api/case-file/check: one FHIR Bundle in, { success, result, specs } out, result as slice-check.js `checkModules`,
// specs (S7.09c3) as spec-check.js `checkSpecs`: which analytics specs the file can feed (ready, partial, missing, refused)
// (which installed disease modules suit this one patient; cohort results need many patients, so this only shows which modules APPLY).
//   limitBody(app)   mounted in server.js right before the global body parser: this route's body is read with its own small limit (2 MB), not the 10 GB import limit
//   register(app, { env })   the route. Signed in (app:access, the gate runs first), one patient per file, a Bundle only.
// Nothing is written: no database is touched, nothing from the file is logged, and the audit rule (security.js, case.file_check) records only that a check was made.
// Draft slices answer only when SLICES_DEMO=true; otherwise a check says "no matching profile" for everything (draft relations are hidden).
// Error answers are fixed text, never the content of the file.
// Self-test: node --test case-file-routes.test.js

const express = require('express');
const { checkModules } = require('./slice-check');
const { checkSpecs } = require('./spec-check');

const MAX_BYTES = 2 * 1024 * 1024;
const PATH = '/api/case-file/check';

const REFUSALS = {
  'not-a-bundle': [400, 'NOT_A_BUNDLE', 'Send one FHIR Bundle as the request body.'],
  'many-patients': [400, 'MANY_PATIENTS', 'The file holds more than one patient. Check one patient at a time.']
};

function limitBody(app) {
  const parse = express.json({ limit: MAX_BYTES });
  app.use('/api/case-file', (req, res, next) => parse(req, res, err => {
    if (!err) return next();
    if (err.type === 'entity.too.large') return res.status(413).json({ success: false, code: 'TOO_LARGE', error: `The file is larger than ${MAX_BYTES / 1024 / 1024} MB.` });
    return res.status(400).json({ success: false, code: 'BAD_JSON', error: 'The file is not valid JSON.' });
  }));
}

function register(app, { env = process.env } = {}) {
  app.post(PATH, (req, res) => {
    let result, specs;
    const demo = String(env.SLICES_DEMO).toLowerCase() === 'true';
    try { result = checkModules(req.body, { demo }); specs = checkSpecs(req.body, { demo }); }
    catch (e) {
      const r = REFUSALS[e && e.code];
      if (r) return res.status(r[0]).json({ success: false, code: r[1], error: r[2] });
      return res.status(400).json({ success: false, code: 'NOT_READABLE', error: 'The file could not be read as a case.' });
    }
    res.json({ success: true, result, specs });
  });
}

module.exports = { MAX_BYTES, PATH, limitBody, register };
