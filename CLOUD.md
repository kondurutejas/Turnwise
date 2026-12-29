# Turnwise in the cloud

Turnwise runs on Cloudflare. This Mac, NetBird, LiveKit and Ollama are not needed for daily use.

- **Dashboard:** https://turnwise.kondurutejas.workers.dev (any browser)
- **Employee app:** Turnwise on the iPhone. There is no server address to enter.

## Daily use

1. The employee opens Turnwise, signs in and taps to start a session. The app must stay open on screen. Leaving it ends the session.
2. A manager or admin signs in to the dashboard. Employees in a session show **Online**.
3. Click **Listen**. Only speech cleared as work is played, a few seconds late. Otherwise it shows **Private audio**.
4. Points appear by themselves. Points are only deducted when a book under **Books & settings** supports it.
5. Employees can ask for a check of any point they disagree with. Managers can remove points.

Everyone being recorded, including customers and colleagues nearby, should know about it and agree first.

## What is stored

Accounts, points, session minutes, book passages and an activity list. Audio and transcripts are never saved. Audio is processed by AI models on Cloudflare.

## Free limit

The free plan gives 10,000 AI units a day. Turnwise stops at 9,800, then audio and scoring pause until 5:30 AM India time. Nothing is charged. By estimate this is about 20 minutes of non-stop English speech a day while someone listens live (the first 13 minutes or so with the fast reader, then a slower one), or 1 hour 20 minutes (Telugu) to 2 hours 20 minutes (English) when nobody listens, shared by the whole team. Silence uses none. After 80% of the day's units, live speech moves to a cheaper, slower reader. **Books & settings** shows the current use.

All-day use by a team needs the paid Cloudflare plan and a higher `DAILY_NEURONS` in `worker/wrangler.jsonc`.

## Changing it

```sh
cd worker
npm install
npm test
npx wrangler deploy
```

Reinstall the iPhone app with **Install Turnwise on iPhone.command**, with the phone unlocked and connected by USB.
