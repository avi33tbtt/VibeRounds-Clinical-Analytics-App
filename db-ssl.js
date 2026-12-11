'use strict';
// Database TLS options (S8.15g6a, security finding 15). PROTOTYPE. Synthetic data only. Not for clinical use.
//   sslOption(env, useSsl)  false without TLS; else the server certificate IS checked. DB_SSL_CA (PEM text or a file path) adds a
//                           certificate authority; DB_SSL_INSECURE=true turns the check off (warned at start-up).
// Self-test: node --test http-headers.test.js

const fs = require('fs');

function sslOption(env, useSsl) {
  if (!useSsl) return false;
  const o = { rejectUnauthorized: String(env.DB_SSL_INSECURE).toLowerCase() !== 'true' };
  const ca = (env.DB_SSL_CA || '').trim();
  if (ca) o.ca = ca.includes('BEGIN CERTIFICATE') ? ca : fs.readFileSync(ca, 'utf8');
  return o;
}

module.exports = { sslOption };
