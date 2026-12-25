#!/usr/bin/env bash
# Applies new migrations to the database the live app uses. Run it before merging a change that adds one.
# The address comes from Cloud Run's own setting and is never printed. Needs gcloud, signed in.
set -euo pipefail
cd "$(dirname "$0")/.."

settings="$(gcloud run services describe aimcqtest --region asia-southeast1 --project nidanos-apps --format=json)"
address="$(grep -A1 '"name": "DATABASE_URL"' <<<"$settings" | sed -n 's/.*"value": "\(postgres[^"]*\)".*/\1/p')"
[ -n "$address" ] || { echo "Could not read the live address."; exit 1; }
export DATABASE_URL="${address/-pooler/}" # migrations need Neon's direct address

npm run db:migrate
echo "Migrations here: $(grep -c '"tag"' migrations/meta/_journal.json). Applied on the live database:"
psql "$DATABASE_URL" -Atc "select count(*) from drizzle.__drizzle_migrations"
