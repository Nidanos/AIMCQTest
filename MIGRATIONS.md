# Database migrations

From pass 2 on, every change to the database goes through `migrations/`.
`migrations/0000_baseline.sql` is the whole schema as `shared/schema.ts` describes it today.
A new, empty database is built with `npm run db:migrate`, and CI does exactly that on every pull request.

## One time: tell Neon it already has the baseline

Neon was built with `drizzle-kit push`, before these migrations existed. Until you do this,
`npm run db:migrate` against Neon would try to create every table again and fail.

You need `pg_dump` and `psql` at least as new as Neon's Postgres version, and the Neon direct
connection string (not the `-pooler` one).

1. Take a fresh backup first (the restore drill).
2. Build a scratch database from the migrations alone, on your machine:

   ```
   createdb aq_from_migrations
   DATABASE_URL=postgresql://localhost/aq_from_migrations npm run db:migrate
   ```

3. Compare Neon with it. This only reads structure, no rows:

   ```
   script/compare-schema.sh "$NEON_URL" postgresql://localhost/aq_from_migrations
   ```

   It should print `Same structure.`
   If it shows a diff, stop. Neon and the baseline disagree, and marking it applied would hide that.
   Lines starting `-` exist only on Neon. A likely one is the `sessions` table, if
   connect-pg-simple created it before drizzle did. Keep the output; the fix is a small migration.
4. Mark the baseline as applied on Neon. This adds drizzle's bookkeeping table and one row; it
   touches no app table and is safe to run twice:

   ```
   psql "$NEON_URL" -f script/mark-baseline-applied.sql
   ```

5. Check: `DATABASE_URL="$NEON_URL" npm run db:migrate` should finish without creating anything.

## Every change after that

1. Edit `shared/schema.ts`.
2. `npm run db:generate -- --name add_something` writes `migrations/0001_add_something.sql`.
   No database is needed for this step.
3. Read the SQL. If it drops or rewrites a column that has data, change it by hand first.
4. Open the pull request. CI builds a fresh database from all migrations, fails if `schema.ts`
   changed without a migration, and runs the database tests against it.
5. Before merging (merging deploys), apply it to Neon: `bash script/migrate-live.sh`. The two numbers it prints must match.

Never run `npm run db:push` against Neon again. It changes the database without leaving a migration,
so the migrations would stop describing production.

## Tests

- `npm test` runs the unit tests (grading, the checks on AI replies, SSO ticket exchange, security helpers). No database.
- `npx tsx --env-file .env script/try-ai.ts` prints questions, marks and an interview question from the real AI service.
- `npm run test:db` runs the database tests (submitting once, marking, interviews):

  ```
  createdb aq_test
  DATABASE_URL=postgresql://localhost/aq_test npm run db:migrate
  TEST_DATABASE_URL=postgresql://localhost/aq_test npm run test:db
  ```

  They delete every row, so they refuse any database that isn't on localhost.
