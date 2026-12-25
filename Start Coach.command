#!/bin/zsh
cd "${0:A:h}" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
ollama list >/dev/null || exit 1
if curl -fsS http://127.0.0.1:8765/status | grep -q qwen3; then
  open http://127.0.0.1:8765
else
  .venv/bin/python app.py --open
fi
