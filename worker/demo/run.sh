#!/bin/bash
# Runs the whole demo on this Mac. Ctrl+C stops everything it started.
cd "$(dirname "$0")"; root=$(cd ../.. && pwd); db="$root/mobile_state/demo-db"; login="$root/mobile_state/Demo on Mac login.txt"
export WRANGLER_SEND_METRICS=false SETUP_KEY=$(openssl rand -hex 24)
pids=(); trap 'kill "${pids[@]}" 2>/dev/null; wait' EXIT; trap exit INT TERM
OLLAMA_HOST=127.0.0.1:11500 ollama serve >/dev/null 2>&1 & pids+=($!)
HF_HUB_OFFLINE=1 "$root/.speech/bin/python" -B speech.py & pids+=($!)
npx wrangler dev --config wrangler.jsonc --port 8790 --inspector-port 9290 --ip 127.0.0.1 --persist-to "$db" --var "SETUP_KEY:$SETUP_KEY" >/dev/null 2>&1 & pids+=($!)
until curl -s -o /dev/null http://127.0.0.1:8790 && curl -s -o /dev/null http://127.0.0.1:11500; do sleep 0.5; done
[ -f "$login" ] || node seed.mjs "$login" || exit 1
curl -s http://127.0.0.1:11500/api/chat -d '{"model":"qwen3:8b","think":false,"stream":false,"keep_alive":"2h","options":{"num_ctx":4096},"messages":[{"role":"user","content":"hi"}]}' >/dev/null
echo "Demo ready: http://127.0.0.1:8790"
wait
