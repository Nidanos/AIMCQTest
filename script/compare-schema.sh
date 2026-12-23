#!/usr/bin/env bash
# Compares the structure (tables, columns, keys, indexes) of two PostgreSQL databases.
# Reads only: it runs pg_dump --schema-only on both and diffs the result. No rows are read.
#
#   script/compare-schema.sh "$NEON_DIRECT_URL" "postgresql://localhost/aq_from_migrations"
#
# Exit 0 and "Same structure." when they match, 1 with a diff when they don't.
set -euo pipefail

if [ $# -ne 2 ]; then
  echo "usage: $0 <database-url-a> <database-url-b>" >&2
  exit 2
fi

dump() {
  # Leaves out drizzle's own bookkeeping schema, owners, grants and comments,
  # which differ between hosts without meaning anything for the app.
  pg_dump --schema-only --no-owner --no-privileges --no-comments \
    --exclude-schema=drizzle "$1" \
    | grep -v -E '^(--|SET |SELECT pg_catalog\.set_config|\\(un)?restrict )' \
    | sed '/^$/d'
}

a=$(mktemp) b=$(mktemp)
trap 'rm -f "$a" "$b"' EXIT
dump "$1" >"$a"
dump "$2" >"$b"

if diff -u "$a" "$b"; then
  echo "Same structure."
else
  echo "The two databases differ (lines starting - are only in the first, + only in the second)." >&2
  exit 1
fi
