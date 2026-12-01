# Sugar's Pet 🐾

A small Discord bot that posts a **daily AI & software-dev news brief** to a channel, every morning, for free.

It reads a dozen trusted sources (OpenAI, Google DeepMind, Hugging Face, Anthropic/Claude news, GitHub, Simon Willison, Vercel, Cloudflare, The Verge, TechCrunch, Hacker News), keeps only fresh and relevant stories, and, when a Claude API key is set, asks Claude to pick the most useful ones for developers and explain **why each one matters** in a single sentence.

```
┃ Morning brief · Wednesday 2 December
┃ ## Headline of the day written by Claude
┃ 10 stories · 4 min read · Top: New model X

┃ ⭐ Top story — title, why it matters, large image
┃ OpenAI · 🔺 640 on HN · 2 hours ago   [Read article] [HN discussion]

┃ 🧠 AI labs & models / 🛠️ Dev & tools / 📰 Tech news
┃ Title — why it matters — source · time            [thumbnail]

┃ 🔥 Trending on Hacker News
┃ - Title · 🔺 709 · 💬 313

Sugar's Pet 🐾 · React 🔥 on your favorite · Sources: 12
```

## How it works

| Step | File |
|---|---|
| Fetch all feeds in parallel (RSS 2.0, Atom, RDF) | `src/index.js`, `src/parse.js` |
| Keep stories from the last 30 h, skip anything already posted, filter Hacker News by keywords, drop duplicate stories | `src/select.js` |
| Optional: Claude picks the top 10 and writes a "why it matters" line | `src/claude.js` |
| Pick the top story, find images (feed first, then up to 5 `og:image` lookups) | `src/select.js`, `src/images.js` |
| Build a Components V2 message (cards, thumbnails, buttons) within Discord limits and post it through the webhook; if Discord rejects it, retry without buttons, then with classic embeds | `src/components.js`, `src/discord.js` |
| Remember posted links in `data/seen.json` (committed by the workflow) | `.github/workflows/daily-brief.yml` |

No server to host: **GitHub Actions** runs it every day at 07:17 Paris time. If a feed is down, the others still go out. If Claude is unavailable, the bot falls back to a balanced pick from each section.

## Setup

1. Push this folder to a new GitHub repo (e.g. `Mosugar/sugars-pet`).
2. In Discord: channel settings → **Integrations → Webhooks → New webhook** → copy the URL.
3. In GitHub: repo **Settings → Secrets and variables → Actions → New repository secret**
   - `DISCORD_WEBHOOK_URL` = the webhook URL (required)
   - `ANTHROPIC_API_KEY` = a Claude API key from console.anthropic.com (optional, for the smart summaries)
4. **Actions** tab → *Daily AI & dev brief* → **Run workflow** to test it right away.

## Run locally

```bash
npm install
npm test          # unit tests (parsing, selection, Discord limits)
npm run dry       # prints the message instead of posting it
npm run preview   # writes the message to preview.json instead of posting it
DISCORD_WEBHOOK_URL=... npm start
```

Options (environment variables): `WINDOW_HOURS` (default 30, 1–168), `MAX_ITEMS` (default 10, max 25), `CLAUDE_MODEL` (default `claude-haiku-5-5`).

## Customise

Add or remove sources in `src/feeds.js`: each feed has a `category` (section), a `maxItems` cap and an optional keyword `filter`.

## Tech

Node.js 20+ (native `fetch`, `node:test`), one dependency (`fast-xml-parser`), GitHub Actions cron, Discord webhooks, Anthropic Messages API.

MIT © Mohamed Sekkar
