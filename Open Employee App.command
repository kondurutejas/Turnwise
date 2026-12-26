#!/bin/zsh
set -e
cd "${0:A:h}"
export PATH="$PWD/.tools/flutter/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
export FLUTTER_SUPPRESS_ANALYTICS=true COCOAPODS_DISABLE_STATS=true
if ! nc -z 127.0.0.1 8767; then
  open "$PWD/Start Coach.command"
  for n in {1..30}; do
    if nc -z 127.0.0.1 8767; then break; fi
    sleep 1
  done
  nc -z 127.0.0.1 8767 || { echo "Start Ollama and Start Coach.command first."; exit 1; }
fi
phone=$(xcrun simctl list devices available -j | .venv/bin/python -c '
import json,sys
phones=[p for runtime,devices in json.load(sys.stdin)["devices"].items() if ".iOS-" in runtime for p in devices if "iPhone" in p["name"]]
if not phones: sys.exit("Install an iPhone simulator in Xcode.")
print(max(phones,key=lambda p:(p["state"]=="Booted",p["name"]=="iPhone 18 Pro"))["udid"])')
xcrun simctl bootstatus "$phone" -b
if [[ -d "$(xcode-select -p)/../Applications/DeviceHub.app" ]]; then
  open "$(xcode-select -p)/../Applications/DeviceHub.app"
else
  open -a Simulator --args -CurrentDeviceUDID "$phone"
fi
cd mobile
app=build/ios/iphonesimulator/Runner.app
if [[ ! -d "$app" || lib/main.dart -nt "$app" || lib/api.dart -nt "$app" || pubspec.yaml -nt "$app" ]]; then
  flutter build ios --simulator --debug
fi
xcrun simctl install "$phone" "$app"
xcrun simctl launch --terminate-running-process "$phone" dev.turnwise.turnwiseEmployee
