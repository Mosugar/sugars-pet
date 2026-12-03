# Sugar's Pet 🐾

[![Tests](https://github.com/Mosugar/sugars-pet/actions/workflows/test.yml/badge.svg)](https://github.com/Mosugar/sugars-pet/actions/workflows/test.yml) [![Daily brief](https://github.com/Mosugar/sugars-pet/actions/workflows/daily-brief.yml/badge.svg)](https://github.com/Mosugar/sugars-pet/actions/workflows/daily-brief.yml)

<img src="sugars-pet-avatar.png" alt="Sugar's Pet" width="96" align="right">

A small Discord bot that posts a **daily AI & software-dev news brief** to a channel, every morning, for free.

It reads a dozen trusted sources (OpenAI, Google DeepMind, Hugging Face, Anthropic/Claude news, GitHub, Simon Willison, Vercel, Cloudflare, The Verge, TechCrunch, Hacker News), keeps only fresh and relevant stories, and, when a Claude API key is set, asks Claude to pick the most useful ones for developers, tag them, explain **why each one matters** in a single sentence, sum up the day in 3 bullets and suggest one thing to **try today**.

```
┃ ☀️ Morning brief · Wednesday 2 December
┃ ## Headline of the day written by Claude
┃ 10 stories · 4 min read
┃ In 30 seconds
┃ - three takeaways of the day

┃ ⭐ Top story — title, why it matters, large image
┃ 🤖 Model · OpenAI · 🔺 640 on HN · 2 hours ago   [Read article] [HN discussion]

┃ 🎓 Try it today — one hands-on tip, under 15 minutes

┃ 🧠 AI labs & models / 🛠️ Dev & tools / 📰 Tech news
┃ Title — why it matters — 🧰 Tool · source · time   [thumbnail]

┃ 🔥 Trending on Hacker News
┃ - Title · 🔺 709 · 💬 313

Sugar's Pet 🐾 · 12 sources · Curated by Claude · React 🔥 on your favorite
```

## How it works

| Step | File |
|---|---|
| Fetch all feeds in parallel (RSS 2.0, Atom, RDF) | `src/index.js`, `src/parse.js` |
| Keep stories since the last post (30 h, or longer after a missed run, up to a week), skip anything already posted, filter Hacker News by keywords, drop duplicate stories | `src/select.js` |
| Optional: Claude ranks the candidates (usable this week > changes how we build > big industry news), using source, age and HN points and comments, then answers through a schema-checked tool call: picks, tags, "why it matters", a 3-bullet TL;DR and a "try it" tip. Retries if the API is busy | `src/claude.js` |
| Tag each story (🤖 Model, 🚀 Launch, 🧰 Tool, 📦 Open source, 🔬 Research, 🔒 Security, 💼 Business, ⚖️ Policy); without Claude, tags are guessed from the title | `src/tags.js` |
| Pick the top story, find images (feed first, then up to 5 `og:image` lookups) | `src/select.js`, `src/images.js` |
| Build a Components V2 message (cards, thumbnails, buttons) within Discord limits and post it through the webhook; if Discord rejects it, retry without buttons, then with classic embeds | `src/components.js`, `src/discord.js` |
| Answer `/brief` slash commands and start the workflow on demand | `worker/` |
| Remember posted links in `data/seen.json` and the last post time in `data/state.json` (committed by the workflow). Stories that were not picked can still come back the next day | `.github/workflows/daily-brief.yml` |

Every **Sunday evening** it also posts a **week in review**: the 5 stories that mattered most that week (picked by Claude, or by Hacker News points and topic variety without it), with the week's main theme. Posted stories are logged in `data/week.json` (`src/weekly.js`).

No server to host: **GitHub Actions** runs it every day at 07:17 Paris time, summer and winter. If a feed is down, the others still go out. If Claude is unavailable, the bot falls back to a balanced pick from each section.

## Setup

1. Push this folder to a new GitHub repo (e.g. `Mosugar/sugars-pet`).
2. In Discord: channel settings → **Integrations → Webhooks → New webhook** → copy the URL. A **Forum** channel works too: every brief then opens its own thread (`☀️ Thu 3 Dec · headline`), detected automatically.
3. In GitHub: repo **Settings → Secrets and variables → Actions → New repository secret**
   - `DISCORD_WEBHOOK_URL` = the webhook URL (required)
   - `ANTHROPIC_API_KEY` = a Claude API key from console.anthropic.com (optional, for the smart summaries)
   - `ADMIN_WEBHOOK_URL` = a webhook for a private channel (optional). When a source has been failing for more than 36 h, the alert goes there instead of in the brief's footer
4. **Actions** tab → *Daily AI & dev brief* → **Run workflow** to test it right away (choose *weekly* to post the recap).

## Run locally

```bash
npm install
npm test          # unit tests (parsing, selection, Discord limits)
npm run dry       # prints the message instead of posting it
npm run preview   # writes the message to preview.json instead of posting it
node src/index.js --dry-run --weekly   # the Sunday recap
DISCORD_WEBHOOK_URL=... npm start
```

Options (environment variables): `WINDOW_HOURS` (default 30, 1–168), `MAX_ITEMS` (default 10, max 25), `CLAUDE_MODEL` (default `claude-haiku-5-5`), `AVATAR_URL` (defaults to `sugars-pet-avatar.png` in this repo), `BRIEF_LANG` (`en` or `fr`).

## Reader votes (optional)

Give the bot a real Discord bot account and readers can vote: stories are numbered 1️⃣–🔟, the bot adds those reactions under the brief so voting is one click, and the next morning it counts them. Votes build a score per topic and source that fades by 20% a day, and Claude gets it as a tie-breaker ("readers liked security and Cloudflare lately"). It never replaces importance (`src/votes.js`).

1. [Discord Developer Portal](https://discord.com/developers/applications) → **New Application** → **Bot** → **Reset Token** → copy it.
2. **OAuth2 → URL Generator**: scope `bot`, permissions *View Channel*, *Read Message History*, *Add Reactions* → open the URL and add the bot to your server.
3. Add the token as the `DISCORD_BOT_TOKEN` repository secret.

## Slash commands (optional)

`/brief now`, `/brief week` and `/brief topic rust` from Discord. A tiny free **Cloudflare Worker** (`worker/`) checks Discord's signature, replies privately, and starts the GitHub workflow, so there is still no server to run. Topic briefs look at the last 3 days and don't change what the daily brief remembers. The command needs *Manage Messages* by default (change it in Server Settings → Integrations).

1. Use the same Discord application as for votes. Copy its **Application ID** and **Public Key** (General Information).
2. Create a GitHub [fine-grained token](https://github.com/settings/personal-access-tokens) for this repo only, with **Actions: Read and write**.
3. Deploy the worker:
   ```bash
   cd worker
   npx wrangler deploy
   npx wrangler secret put DISCORD_PUBLIC_KEY
   npx wrangler secret put GITHUB_TOKEN
   ```
4. Paste the worker's URL in the Developer Portal → **Interactions Endpoint URL**.
5. Register the command once: `DISCORD_APP_ID=… DISCORD_BOT_TOKEN=… node worker/register.js`

## Customise

**Language:** set a repository *variable* (Settings → Secrets and variables → Actions → **Variables**) `BRIEF_LANG=fr` and the whole brief is in French, from the layout to Claude's summaries. Supported: `en` (default), `fr`. To add one, copy the `en` block in `src/i18n.js`.

Add or remove sources in `src/feeds.js`: each feed has a `category` (section), a `maxItems` cap and an optional keyword `filter`.

## Tech

Node.js 22+ (native `fetch`, `node:test`), one dependency (`fast-xml-parser`), GitHub Actions cron, Discord webhooks, Anthropic Messages API.

MIT © Mohamed Sekkar
