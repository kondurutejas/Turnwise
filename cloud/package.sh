#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
COPYFILE_DISABLE=1 tar czf turnwise-cloud.tar.gz admin.py admin.js admin.html admin_livekit.bundle.js cloud_models.py cloud_server.py employee_api.py engine.py library.py listening.py livekit_audio.py livekit_config.py privacy.py rules.json transcription.py requirements.txt training/privacy.tsv train_privacy_cloud.py cloud/install.sh cloud/turnwise.service
