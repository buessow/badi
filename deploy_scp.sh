#!/usr/bin/env bash
set -euo pipefail

REMOTE="ubuntu@outabout:badi"

FILES=(
  "server.js"
  "badi.js"
  "load_csv_to_db.js"
  "package.json"
  "package-lock.json"
  "migrations"
  "public"
  ".gitignore"
)

echo "Uploading files to ${REMOTE}..."
scp -r "${FILES[@]}" "${REMOTE}/"
echo "Done."
