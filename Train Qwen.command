#!/bin/zsh
cd "${0:A:h}" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
echo 'Turnwise · Local Qwen3-8B training'
.mlx/bin/python finetune.py status || exit 1
echo '1  Test the setup with disposable synthetic examples'
echo '2  Train a new adapter on approved examples for one epoch'
echo '3  Open the training editor'
echo 'Return to exit'
read 'choice?Choose a number: '
case "$choice" in
  1) .mlx/bin/python finetune.py smoke ;;
  2) .mlx/bin/python finetune.py train ;;
  3) if ! curl -fsS http://127.0.0.1:8765/status >/dev/null 2>&1; then
       open 'Start Coach.command'
       for i in {1..30}; do curl -fsS http://127.0.0.1:8765/status >/dev/null 2>&1 && break; sleep 1; done
     fi
     open http://127.0.0.1:8765/training ;;
  *) exit 0 ;;
esac
read '?Press Return to close. '
