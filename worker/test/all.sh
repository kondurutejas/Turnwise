#!/bin/bash
# Runs both groups at the same time: about 25 seconds. No AI cost.
cd "$(dirname "$0")"
out=$(mktemp); trap 'rm -f "$out"' EXIT
./run.sh >"$out" 2>&1 & first=$!
./scoring/run.sh; second=$?
wait $first; one=$?
cat "$out"
[ $one = 0 ] && [ $second = 0 ]
