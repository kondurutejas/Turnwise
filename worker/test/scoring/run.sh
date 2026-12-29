#!/bin/bash
# Real server with a stand-in AI. Uses none of the free allowance.
cd "$(dirname "$0")"
export SETUP_KEY=$(openssl rand -hex 24) BASE=http://127.0.0.1:8797 WRANGLER_SEND_METRICS=false
state=$(mktemp -d)
npx wrangler dev --config wrangler.jsonc --port 8797 --inspector-port 9297 --ip 127.0.0.1 --persist-to "$state" --var "SETUP_KEY:$SETUP_KEY" >"$state/log" 2>&1 &
server=$!
trap 'kill $server 2>/dev/null; wait $server 2>/dev/null; rm -rf "$state"' EXIT
for _ in $(seq 60); do curl -s -o /dev/null $BASE && break; sleep 0.5; done
node --test --test-force-exit --test-timeout=45000 scoring.test.mjs
status=$?
[ $status = 0 ] || grep -iE "error|exception" "$state/log" | head -20
exit $status
