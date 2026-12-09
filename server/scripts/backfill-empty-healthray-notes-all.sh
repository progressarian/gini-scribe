#!/usr/bin/env bash
set -u
cd "$(dirname "$0")/.."

WAIT_MIN="${WAIT_MIN:-30}"

while true; do
  node scripts/backfill-empty-healthray-notes.mjs --apply --limit 100000 "$@"
  code=$?
  case $code in
    0)
      echo "All done."
      exit 0
      ;;
    2 | 3)
      echo "$(date '+%F %T') stopped early (code $code) — waiting ${WAIT_MIN} min, then continuing."
      sleep $((WAIT_MIN * 60))
      ;;
    *)
      echo "Script failed (code $code) — not retrying. Check the output above."
      exit $code
      ;;
  esac
done
