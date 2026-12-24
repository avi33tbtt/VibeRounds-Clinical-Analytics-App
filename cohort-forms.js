'use strict';
// Installed VCEI forms and the cohort analytics each is connected to. No patient data. GET /api/forms (app:access).
const F = require('./market-forms');

const list = env => F.library(env).map(p => ({ id: p.item.id, draft: p.item.draft, title: p.item.title || p.item.id, module: p.item.links && p.item.links.cohort ? p.item.links.cohort.module : null }));

function register(app, { env = process.env } = {}) {
  app.get('/api/forms', async (req, res) => res.json({ success: true, forms: [...list(env), ...await require('./market-analytics').published(env)] }));
}

module.exports = { register, list };
