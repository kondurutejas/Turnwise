#!/bin/bash
cd "$(dirname "$0")"
npx wrangler dev --config wrangler.jsonc --port 8799 --ip 127.0.0.1 >/dev/null 2>&1 &
server=$!; trap 'kill $server' EXIT
for _ in $(seq 60); do curl -s -o /dev/null http://127.0.0.1:8799 && break; sleep 0.5; done
node run.mjs dev & a=$!; node run.mjs fresh & b=$!; node sentences.mjs & c=$!
bad=0; for p in $a $b $c; do wait $p || bad=1; done; exit $bad
