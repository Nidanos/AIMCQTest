-- Tells drizzle-kit that migrations/0000_baseline.sql is already in this database,
-- so `npm run db:migrate` won't try to create the tables again.
-- Run once, on Neon only, after script/compare-schema.sh says "Same structure."
-- See MIGRATIONS.md. Adds one row in drizzle.__drizzle_migrations; touches no app table.
--
-- The hash is sha256 of migrations/0000_baseline.sql and created_at is its "when" in
-- migrations/meta/_journal.json. CI checks both still match those files.
BEGIN;
CREATE SCHEMA IF NOT EXISTS drizzle;
CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (
  id SERIAL PRIMARY KEY,
  hash text NOT NULL,
  created_at bigint
);
INSERT INTO drizzle.__drizzle_migrations (hash, created_at)
SELECT '72baa159570a37807223b5d7b671d0a682e9ca3ba0849de57d270c6601c6e6c7', 1797969319304
WHERE NOT EXISTS (SELECT 1 FROM drizzle.__drizzle_migrations);
COMMIT;
