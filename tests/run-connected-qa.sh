#!/usr/bin/env bash
# Run all services and the QA browser in one network namespace. No deployment.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
: "${CLEANING_QA_ARTIFACTS:?Choose a private artifact directory outside the repository.}"
: "${CLEANING_QA_STAFF_PASSWORD:?Set via an untracked private environment file.}"
: "${CLEANING_QA_ADMIN_PASSWORD:?Set via an untracked private environment file.}"
test "${CLEANING_QA_MUTATE:-}" = 1 && test "${CLEANING_QA_CONFIRM:-}" = cleaning-plan-manager || {
  echo 'Confirm the new isolated Cleaning Plan project before creating a synthetic scan.' >&2
  exit 1
}
umask 077
mkdir -p "$CLEANING_QA_ARTIFACTS"
artifact="$(cd "$CLEANING_QA_ARTIFACTS" && pwd)"
case "$artifact/" in "$ROOT/"*) echo 'Artifacts must be outside the repository.' >&2; exit 1;; esac
export CLEANING_QA_ARTIFACTS="$artifact"
export CLEANING_QA_API=http://127.0.0.1:4100 CLEANING_QA_DASHBOARD=http://127.0.0.1:5174 CLEANING_QA_MOBILE=http://127.0.0.1:5175
export EXPO_NO_TELEMETRY=1
for url in "$CLEANING_QA_API/health" "$CLEANING_QA_DASHBOARD/" "$CLEANING_QA_MOBILE/"; do
  if curl -s --max-time 1 "$url" >/dev/null; then
    echo 'A required port is already taken; run in an empty loopback environment.' >&2
    exit 1
  fi
done
if [ -z "${CLEANING_QA_WEB_DIST:-}" ]; then
  (cd "$ROOT/mobile" && EXPO_PUBLIC_API_URL="$CLEANING_QA_API" ./node_modules/.bin/expo export --platform web --output-dir "$artifact/mobile-export") >"$artifact/mobile-build.log" 2>&1
  CLEANING_QA_WEB_DIST="$artifact/mobile-export"
fi
test -s "$CLEANING_QA_WEB_DIST/index.html" || { echo 'Missing genuine Expo web export.' >&2; exit 1; }
pids=()
cleanup(){
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
  wait 2>/dev/null || true
}
trap cleanup EXIT
(cd "$ROOT/backend" && HOST=127.0.0.1 PORT=4100 exec node --import tsx src/index.ts) >"$artifact/backend.log" 2>&1 &
pids+=("$!")
(cd "$ROOT/dashboard" && VITE_API_URL="$CLEANING_QA_API" exec node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5174 --strictPort) >"$artifact/dashboard.log" 2>&1 &
pids+=("$!")
(python3 -m http.server 5175 --bind 127.0.0.1 --directory "$CLEANING_QA_WEB_DIST") >"$artifact/mobile-http.log" 2>&1 &
pids+=("$!")
ready(){
  local url="$1"
  for i in {1..50}; do curl -fsS --max-time 2 "$url" >/dev/null 2>&1 && return; sleep 0.4; done
  echo "Not ready: $url (check private service logs)." >&2
  return 1
}
ready "$CLEANING_QA_API/health"
ready "$CLEANING_QA_DASHBOARD/"
ready "$CLEANING_QA_MOBILE/"
cd "$ROOT"
node tests/connected-demo.mts
