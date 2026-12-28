#!/bin/zsh
set -eu
cd "${0:A:h}"
export FLUTTER_SUPPRESS_ANALYTICS=true COCOAPODS_DISABLE_STATS=true
export PATH="$PWD/.tools/flutter/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
info=$(mktemp -d)
trap 'rm -f "$info/phones.json"; rmdir "$info"' EXIT
xcrun devicectl list devices --json-output "$info/phones.json" >/dev/null
phone=$(.venv/bin/python - "$info/phones.json" <<'PY'
import json,sys
devices=json.load(open(sys.argv[1]))["result"]["devices"]
phones=[d for d in devices if d["hardwareProperties"].get("reality")=="physical"
        and d["hardwareProperties"].get("productType","").startswith("iPhone")
        and d["connectionProperties"].get("pairingState")=="paired"
        and d["connectionProperties"].get("transportType")=="wired"]
if len(phones)!=1:
    sys.exit("Connect exactly one unlocked iPhone by USB, trust this Mac and try again.")
print(phones[0]["identifier"])
PY
)
cd mobile
app=build/ios/iphoneos/Runner.app
if [[ ! -d "$app" || lib/main.dart -nt "$app" || lib/api.dart -nt "$app" || lib/speech_blocks.dart -nt "$app" || pubspec.yaml -nt "$app" ]]; then
  flutter build ios --release
fi
codesign --verify --deep --strict "$app"
xcrun devicectl device install app --device "$phone" "$app"
xcrun devicectl device process launch --device "$phone" dev.turnwise.turnwiseEmployee
echo 'Turnwise is installed. Open it and sign in. This Mac can be off afterwards.'
