# Turnwise

Turnwise is an AI coach for conversations at work. Employees in sales, support and engineering start a session on their iPhone. Turnwise finds helpful moments and things to improve in what they say, and gives them points and advice.

It works with English, Telugu, and a mix of both. I built it at Elevate Box.

The hard part is privacy. A microphone at work also hears family calls and personal talk, so every piece of speech is checked before anyone can hear it or score it.

## How it works

```mermaid
flowchart TD
    A[iPhone app sends a short piece of speech] --> B[AI turns it into text]
    B --> C{Is it about work?}
    C -->|Work| D[A manager can hear it, and it can earn points]
    C -->|Private| E[Withheld and not scored]
    C -->|Unclear| F[Held back until later words make it clear]
    E ~~~ G["<br/><br/><br/>"]
    style G fill:none,stroke:none
```

1. **The employee starts a session.** The app shows when the microphone is on and when a manager is listening. Leaving the app ends the session.
2. **Speech becomes text.** Live speech gets a fast first reading. If that doesn't settle it, a second reading in Telugu helps.
3. **Each piece is sorted** as work, private or unclear. A word list also looks for personal topics. It can only block speech, never let it through.
4. **Work speech is scored** against [12 rules](worker/src/rules.json), such as "Took ownership" and "Clear explanation". The AI must quote the exact words behind each point.
5. **Points are only taken away with proof.** Turnwise must find the advice, word for word, in a book the company has added. If it can't, nothing is deducted.

Employees can question any point, and a manager can remove it. Managers only see their own department.

## Privacy

- **If something goes wrong, the audio stays off.** This covers errors, unclear words and speech that was only partly understood.
- **Turnwise doesn't save audio or transcripts.** It stores accounts, points, session times, book passages and a list of manager activity, which includes who listened to whom.
- **Private talk affects what comes next.** It clears the recent work context, so a private sentence split by a pause is easier to catch.

### What it can get wrong

- The AI can miss something private, or hold back real work talk.
- To check speech, Cloudflare's AI has to process all of it, including personal talk. Employees should end the session before a personal conversation.
- Points are for coaching. They haven't been tested as a fair measure of anyone's performance.
- Everyone who may be recorded, including customers and people nearby, should know and agree first.

## Built with

| Part | Tools |
|---|---|
| Employee app | Flutter |
| Manager dashboard | HTML, CSS and JavaScript |
| Server and storage | Cloudflare Workers and Durable Objects with SQLite |
| Speech to text | Deepgram Nova-3 and Whisper large-v3-turbo |
| Privacy checks and scoring | Gemma 4 26B |
| Finding advice in books | BGE-M3 embeddings |

## Run the tests

You need Node.js. These tests use stand-ins for the AI, so they are free and don't need a Cloudflare account.

```sh
git clone https://github.com/kondurutejas/Turnwise.git
cd Turnwise/worker
npm install
node --test test/line.test.mjs
bash test/scoring/run.sh
```

They cover the privacy checks and the scoring. `npm test` also checks sign-in, manager access and live connections, but you need to sign in to Cloudflare first with `npx wrangler login`.

## Find your way around

| Folder or file | What's inside |
|---|---|
| [`worker/src`](worker/src) | The server: [privacy checks](worker/src/line.js), [AI calls](worker/src/ai.js) and [AI instructions](worker/src/prompts.js) |
| [`worker/public`](worker/public) | The manager dashboard |
| [`mobile`](mobile) | The employee app |
| [`CLOUD.md`](CLOUD.md) | Daily use, limits and publishing changes |
| [`LOCAL.md`](LOCAL.md) | Notes for the first version, which ran on a Mac |
