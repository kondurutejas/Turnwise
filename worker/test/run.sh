#!/bin/bash
# Starts a throwaway local server with an empty database and runs every test.
set -u
cd "$(dirname "$0")/.."
export SETUP_KEY=$(openssl rand -hex 24) BASE=http://127.0.0.1:8798 WRANGLER_SEND_METRICS=false
state=$(mktemp -d)
npx wrangler dev --port 8798 --ip 127.0.0.1 --persist-to "$state" --var "SETUP_KEY:$SETUP_KEY" >"$state/log" 2>&1 &
server=$!
trap 'kill $server 2>/dev/null; wait $server 2>/dev/null; rm -rf "$state"' EXIT
for _ in $(seq 60); do curl -s -o /dev/null $BASE && break; sleep 0.5; done
node --test --test-concurrency=1 test/*.test.mjs
status=$?
[ $status = 0 ] || grep -iE "error|exception" "$state/log" | head -20
exit $status
