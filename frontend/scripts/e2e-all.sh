#!/usr/bin/env bash
# Run every end-to-end suite in parallel, each against its own freshly seeded backend + database.
# Usage: npm run test:e2e:all        (extra args are passed to Playwright, e.g. --project=desktop)
set -uo pipefail
cd "$(dirname "$0")/.."

run() { # name db api_port web_port paths...
  local name=$1 db=$2 api=$3 web=$4; shift 4
  E2E_DB=$db E2E_API_PORT=$api E2E_WEB_PORT=$web npx playwright test "$@" ${EXTRA[@]+"${EXTRA[@]}"} \
    > "test-results/e2e-$name.log" 2>&1
  local code=$?
  printf "%-18s %s\n" "$name" "$(grep -E '^\s+[0-9]+ (passed|failed|flaky|skipped)' "test-results/e2e-$name.log" | xargs)"
  return $code
}

EXTRA=("$@")
mkdir -p test-results
run student+auth    pathwise_e2e         8001 4173 e2e/student e2e/auth.spec.ts & p1=$!
run admin           pathwise_e2e_admin   8002 4174 e2e/admin & p2=$!
run faculty-author  pathwise_e2e_faculty 8003 4175 e2e/faculty-authoring & p3=$!
run faculty-insight pathwise_e2e_insights 8004 4176 e2e/faculty-insights & p4=$!

status=0
for p in $p1 $p2 $p3 $p4; do wait "$p" || status=1; done
[ $status -eq 0 ] && echo "ALL SUITES PASSED" || echo "SOME SUITES FAILED (logs in frontend/test-results/e2e-*.log)"
exit $status
