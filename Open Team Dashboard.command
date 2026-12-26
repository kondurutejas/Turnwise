#!/bin/zsh
set -e
cd "${0:A:h}"
url=http://127.0.0.1:8766
dashboard_ready() {
  curl --max-time 2 -fs "$url/admin.js" | grep -q 'Mac check\|Team overview'
}
if ! dashboard_ready; then
  open "$PWD/Start Coach.command"
  for n in {1..30}; do
    if dashboard_ready; then break; fi
    sleep 1
  done
fi
dashboard_ready || { echo "Start Ollama, then restart Start Coach.command."; exit 1; }
open "$url/"
