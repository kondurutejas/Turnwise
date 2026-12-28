> This describes the older version that needed the Mac. See the [cloud guide](../CLOUD.md) for the current app.

# Turnwise Employee · Phase 7

## Try it on this Mac

1. Start Ollama. Double-click **Open Employee App.command** in the Turnwise folder. It starts the coach if needed and opens the simulated iPhone. In Device Hub select the booted iPhone if the display is hidden. Leave the coach running.
2. Use the pilot ID and password in the local file **mobile_state/Pilot login.txt**. Keep that file private. Use separate accounts for real employees.
3. Tap **Start work session**. The timer starts with the microphone off. Paste this fictional example into the conversation field.

   ```text
   Customer: I need a laptop for my office.
   Employee: What is your budget and which features matter most to you?
   ```

4. Tap **Review & save feedback**. The Mac screens the text, evaluates work conversations and updates today’s scores and practice tips. Check the feedback tab. The current day follows the Mac clock. Reviews survive sign-out and a server restart.
5. For speech, choose English, Telugu or mixed. Tap **Record work excerpt** only with everyone's permission. Allow microphone access and use **Stop & check** before two minutes. The clip goes to the Mac for transcription and screening. Check the speaker assignments, skip irrelevant turns, correct the text and review it. Automatic labels and privacy screening can make mistakes.
6. **Pause for privacy** discards the local draft. Resume manually. **End session** stops the timer. Sign out before switching employees.

## Add employees

From Terminal in the Turnwise folder, run the following and enter a new 12–128 character passphrase twice.

```sh
.venv/bin/python employee_api.py emp02 "Anika" Support
```

Choose Sales, Support or Engineering. IDs accept 2–40 lowercase letters, digits, dots, underscores or hyphens. The app has no public registration. Session tokens live in memory for up to eight hours. Restarting the coach clears sessions. The timer is for the active session only.

## Android debug build

Start the coach. Start an Android emulator or connect your own Android phone over USB with USB debugging enabled and approve this Mac on the phone. From Turnwise run the following with just one device connected.

```sh
adb="$HOME/Library/Android/sdk/platform-tools/adb"
"$adb" devices
"$adb" reverse tcp:8767 tcp:8767
"$adb" install -r mobile/build/app/outputs/flutter-apk/app-debug.apk
```

Open Turnwise on the device. Repeat the reverse command after reconnecting. Remove it when finished with `"$adb" reverse --remove tcp:8767`. If multiple devices appear, add `-s SERIAL` immediately after `"$adb"` for each device-specific command.

## Privacy and deployment limits

The employee service listens on 127.0.0.1 port 8767. Use this local pilot on trusted devices. [Remote employees](../REMOTE.md) use the private NetBird interface with pinned HTTPS. For the signed physical iPhone build, follow the [USB installation and cellular test](../REMOTE.md#test-on-the-paired-iphone-16-pro). Do not expose the loopback API to a network.

The app captures foreground excerpts only. Backgrounding requests a privacy pause. At the two-minute limit the app discards the clip. Pausing cannot recall bytes already sent or erase a completed review. If a connection fails, check the Mac and use Sync. The Mac privacy switch blocks processing but does not remotely control the phone microphone.

The employee database in mobile_state stores accounts, salted password hashes, review times, rule names, points and practice tips. It does not archive clips or transcripts. Review records have no automatic expiry. Admin status is shared across the Mac and reports the latest screening state without audio or conversation text. Feedback is machine-generated and requires human review. Submissions do not retrain the model.

## Rebuild on this Mac

```sh
export PATH="$PWD/.tools/flutter/bin:$PATH"
export ANDROID_HOME="$HOME/Library/Android/sdk"
export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
cd mobile
flutter pub get
flutter test
flutter build ios --simulator --debug
flutter build apk --debug
```
