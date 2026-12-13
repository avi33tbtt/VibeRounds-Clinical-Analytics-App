'use strict';
// db-readonly.sql sets default privileges, so every table the app makes later is readable by vibe_readonly. These hold secrets or one
// person's saved work and are read only with the owner connection, so they are closed again right after the app creates them.
const SENSITIVE_TABLES = ['users', 'sessions', 'audit_log', 'app_settings', 'saved_sessions', 'pattern_runs', 'pattern_queries'];
// Safe to run any number of times, and does nothing when the role or a table does not exist.
const LOCK_READONLY_SQL = `
DO $$
DECLARE t text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vibe_readonly') THEN
    FOREACH t IN ARRAY ARRAY[${SENSITIVE_TABLES.map((x) => `'${x}'`).join(', ')}] LOOP
      IF to_regclass('public.' || t) IS NOT NULL THEN EXECUTE format('REVOKE ALL ON public.%I FROM vibe_readonly', t); END IF;
    END LOOP;
  END IF;
END $$;`;
module.exports = { SENSITIVE_TABLES, LOCK_READONLY_SQL };
