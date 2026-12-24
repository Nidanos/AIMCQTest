# Restoring the AIMCQTest database

Use this when production data is lost or damaged. Never restore over the live database: restore into a
new, empty one, check it, then point the app at it. That way a bad restore costs you nothing.

A backup holds everything up to the night it was made. Anything saved after that is not in it.

This repository is public, so it has no connection strings, links or names. Who can open the backups and
who holds the key is in `RESTORE.md` in the private GradPlacifyr repository.

## Before you start

- `psql` and `pg_restore` version 18 or newer (`pg_restore --version`), and
  [`age`](https://age-encryption.org). The backups are made with version 18, and an older `pg_restore`
  can refuse them. On Ubuntu, `age` is `sudo apt install age`.
- The Neon project, the Cloud Run service `aimcqtest`, the Google Drive backups and the age private key.
- A clone of this repository with `npm ci` done, for step 4.

If the damage is recent, look at Neon's own restore first, because it can be quicker and lose less.
It rewinds a whole branch, so every other database on that branch goes back in time too.

## 1. Get a backup and decrypt it

A nightly job in the private `backups` repository saves one file per database to Google Drive, in
`Backups/daily/`, and keeps 30 days. Files are named `aimcqtest-YYYYMMDD-HHMM.dump.age`, in UTC.

If the live database still opens and you only need a safe copy of it now, run that repository's
"Nightly backups" workflow by hand first.

Download the newest file from before the damage. In its folder:

```bash
age -d -i /path/to/age-key.txt -o aq.dump aimcqtest-YYYYMMDD-HHMM.dump.age
pg_restore --list aq.dump | grep -c "TABLE DATA"
```

The second line counts the tables saved in the file. It should print 7, or 6 for a file dated
20261223 or earlier. Later migrations that add tables raise it.

## 2. Restore into a new database

In Neon, create an empty database named `aimcqtest_restored`. Copy its connection string with connection
pooling off. This line reads it without showing it or saving it in your shell history:

```bash
read -rs NEW_URL
```

Check it is the new one. This must print `aimcqtest_restored`:

```bash
psql "$NEW_URL" -Atc "select current_database()"
```

Then restore:

```bash
time pg_restore --no-owner --no-privileges --exit-on-error -d "$NEW_URL" aq.dump
```

It should finish with no errors. If it stops partway, delete `aimcqtest_restored`, create it again and
rerun, because `pg_restore` can't continue a half-finished restore.

## 3. Check the data

This counts the rows in every table:

```bash
counts() {
  psql "$1" -Atc "select table_name, (xpath('/row/c/text()', query_to_xml(format('select count(*) c from public.%I', table_name), false, true, '')))[1] from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by 1"
}
counts "$NEW_URL"
psql "$NEW_URL" -Atc "select max(started_at) from test_attempts"
```

- `users`, `tests`, `questions`, `test_attempts` and `user_answers` should all have rows.
- The date is the last test anyone started. It should be close to the backup's own date.
- If the old database still opens, compare the two. Put its connection string in `OLD_URL` with
  `read -rs OLD_URL`, then run `diff <(counts "$OLD_URL") <(counts "$NEW_URL")`. You should be able to
  explain every difference.

## 4. Bring the structure up to date

A backup can be older than the last migration. From this repository, on `main`:

```bash
psql "$NEW_URL" -f script/mark-baseline-applied.sql
DATABASE_URL="$NEW_URL" npm run db:migrate
```

The first line only matters for files dated 20261223 or earlier, which were made before the baseline was
marked. On newer ones it changes nothing. The second applies any migration the backup doesn't have.

## 5. Switch the app

1. In Google Cloud Console, open Cloud Run, then `aimcqtest`, then its container's environment variables.
2. Find `DATABASE_URL`. Keep the current value somewhere private, so you can switch back.
3. Change only the database name in it to `aimcqtest_restored`, leave the rest as it is, and redeploy.
   If the whole Neon project is gone, use the new database's full connection string instead.
4. Sign in, open an old test and check that its result shows.
5. In the `backups` repository, change the secret `AIMCQTEST_DB_URL` to the restored database and run the
   workflow by hand. Until you do, the nightly job keeps saving the damaged database.
6. If anyone's data was erased on request after the backup was made, erase it again.

Keep the old database until you're sure nothing else is needed from it.

## 6. Clean up

The decrypted file holds student data, so remove it:

```bash
rm aq.dump
unset NEW_URL OLD_URL
```

Your local copy of the age key opens every backup, so it shouldn't stay on a laptop. Before you delete it,
open the password manager and check that the key there is the same one. If this file were the only copy,
deleting it would make every backup unreadable for good. Once you've checked:

```bash
rm /path/to/age-key.txt
```

## Drill log

Do this once a month, up to step 4, into a local database. Write down what you ran and how long step 2 took.

| Date | Source | Result | Restore time |
| --- | --- | --- | --- |
| 24 Dec 2026 | fresh `pg_dump` of production, to a laptop | every row count matched | 0.23 s |
| not done yet | encrypted file from Google Drive | | |
