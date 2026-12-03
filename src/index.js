import fs from 'node:fs/promises';
import { FEEDS, CATEGORIES } from './feeds.js';
import { parseFeed, cleanGoogleNews, parseHackerNews } from './parse.js';
import { selectItems, pickTopStory, catchUpWindow } from './select.js';
import { curateWithClaude, recapWithClaude } from './claude.js';
import { buildMessage, sendBrief, postToDiscord, buildWeeklyLegacy, escapeMd } from './discord.js';
import { buildComponentsMessage, buildWeeklyMessage, countComponents, textLength } from './components.js';
import { fillImages } from './images.js';
import { envNumber } from './env.js';
import { guessTag } from './tags.js';
import { updateHealth, brokenFeeds, healthAlert } from './health.js';
import { recordWeek, lastWeek, pickWeekly } from './weekly.js';
import { t, formatDate } from './i18n.js';
import { isPostingTime } from './schedule.js';
import { voteOrder, shownNumbers, addVoteReactions, readVotes, updateLikes, tasteHint } from './votes.js';

const SEEN_PATH = new URL('../data/seen.json', import.meta.url);
const STATE_PATH = new URL('../data/state.json', import.meta.url);
const WEEK_PATH = new URL('../data/week.json', import.meta.url);
const PREVIEW_PATH = new URL('../preview.json', import.meta.url);
const WEBHOOK = process.env.DISCORD_WEBHOOK_URL?.trim();
// Optional private channel for maintenance alerts; without it they go in the brief's footer.
const ADMIN_WEBHOOK = process.env.ADMIN_WEBHOOK_URL?.trim();
// Optional: a bot in the server, so readers can vote with number reactions (src/votes.js).
const BOT_TOKEN = process.env.DISCORD_BOT_TOKEN?.trim();
const DRY_RUN_FLAG = process.argv.includes('--dry-run');
// Without a webhook we only dry-run locally; in CI a missing secret is an error (see main).
const DRY_RUN = DRY_RUN_FLAG || !WEBHOOK;
const PREVIEW = process.argv.includes('--preview');
const WEEKLY = process.argv.includes('--weekly');
// Set by /brief topic <query>: a one-off brief that doesn't touch the daily memory.
const TOPIC = (process.env.TOPIC ?? '').trim().slice(0, 50);
const TOPIC_WINDOW_HOURS = 72;
const WINDOW_HOURS = envNumber('WINDOW_HOURS', 30, { min: 1, max: 168 });
const MAX_ITEMS = envNumber('MAX_ITEMS', 10, { min: 1, max: 25, integer: true });
const KEEP_SEEN = 1500;

async function readJson(path, fallback) {
  try {
    return JSON.parse(await fs.readFile(path, 'utf8'));
  } catch {
    return fallback;
  }
}

async function fetchFeed(feed) {
  const res = await fetch(feed.url, {
    headers: { 'user-agent': "SugarsPet/1.0 (+https://github.com/Mosugar/sugars-pet)", accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  let items = parseFeed(await res.text(), feed.name);
  if (feed.url.includes('news.google.com')) items = items.map(cleanGoogleNews);
  if (feed.url.includes('hnrss.org')) items = items.map(parseHackerNews);
  return items;
}

// Balanced fallback when Claude is not available: round-robin across sections.
function balance(items, max) {
  const order = Object.keys(CATEGORIES);
  const buckets = order.map((c) => items.filter((i) => i.category === c));
  const out = [];
  while (out.length < max && buckets.some((b) => b.length)) {
    for (const b of buckets) if (b.length && out.length < max) out.push(b.shift());
  }
  return out;
}

// "Thu 3 Dec": short enough to leave room for the headline in a thread title.
const parisDay = (date) => formatDate(date, { weekday: 'short', day: 'numeric', month: 'short' });
const writeJson = (path, data) => fs.writeFile(path, `${JSON.stringify(data, null, 2)}\n`);
const saveState = (state) => writeJson(STATE_PATH, state);

async function output(payload) {
  const size = `${countComponents(payload.components)} components, ${textLength(payload.components)} text chars`;
  if (PREVIEW) {
    await writeJson(PREVIEW_PATH, payload);
    console.log(`\nPreview written to preview.json (${size}). Nothing was posted.`);
  } else {
    console.log(`\n--- DRY RUN (no webhook set or --dry-run) · ${size} ---`);
    console.log(JSON.stringify(payload, null, 2));
  }
}

async function weekly() {
  const entries = lastWeek(await readJson(WEEK_PATH, []));
  if (!entries.length) {
    console.log('No stories posted this week — no recap sent.');
    return;
  }
  let theme = '';
  let picks = null;
  try {
    const recap = await recapWithClaude(entries);
    if (recap?.items.length) ({ theme, items: picks } = recap);
  } catch (err) {
    console.warn(`Claude recap skipped: ${err.message}`);
  }
  picks ??= pickWeekly(entries);
  console.log(`Weekly recap: ${picks.length} of ${entries.length} stories`);

  const v2 = buildWeeklyMessage(picks, { theme });
  if (DRY_RUN) return output(v2);
  const v2Links = buildWeeklyMessage(picks, { theme, buttons: false });
  const threadName = `🗓️ ${t().weekInReview} · ${parisDay(new Date())}`;
  const { format } = await sendBrief(WEBHOOK, { v2, v2Links, legacy: buildWeeklyLegacy(picks, { theme }) }, { threadName });
  console.log(`Posted the weekly recap as ${format}`);
}

async function main() {
  if (!WEBHOOK && process.env.CI && !DRY_RUN_FLAG) {
    console.error(
      '✗ DISCORD_WEBHOOK_URL is not set. Add it in GitHub: repo Settings → Secrets and variables → Actions → New repository secret.',
    );
    process.exit(1);
  }
  if (!isPostingTime(process.env.SCHEDULE)) {
    console.log(`Skipping the ${process.env.SCHEDULE} run: the other daily cron is 07:17 in Paris today.`);
    return;
  }
  if (WEEKLY) return weekly();

  const results = await Promise.allSettled(FEEDS.map(fetchFeed));
  const feedResults = [];
  results.forEach((r, idx) => {
    const feed = FEEDS[idx];
    if (r.status === 'fulfilled') {
      console.log(`✓ ${feed.name}: ${r.value.length} items`);
      feedResults.push({ feed, items: r.value });
    } else {
      console.warn(`✗ ${feed.name}: ${r.reason?.message ?? r.reason}`);
    }
  });

  if (!feedResults.length) throw new Error('Every feed failed — check network access.');

  const seen = await readJson(SEEN_PATH, []);
  const state = await readJson(STATE_PATH, {});
  const feeds = updateHealth(state.feeds, results.map((r, i) => ({ name: FEEDS[i].name, ok: r.status === 'fulfilled' })));
  const alert = healthAlert(brokenFeeds(feeds));
  if (alert) console.warn(alert);

  // Count yesterday's votes once, then forget that message.
  let { likes, lastBrief } = state;
  if (BOT_TOKEN && lastBrief && !DRY_RUN && !TOPIC) {
    try {
      const votes = await readVotes(BOT_TOKEN, lastBrief);
      likes = updateLikes(likes, lastBrief.stories, votes);
      lastBrief = undefined;
      console.log(`Votes on the last brief: ${JSON.stringify(votes)}`);
    } catch (err) {
      console.warn(`Votes not read: ${err.message}`);
    }
  }
  const taste = TOPIC ? `The reader asked for news about "${TOPIC}": only pick stories that are really about it.` : tasteHint(likes);
  const windowHours = TOPIC ? TOPIC_WINDOW_HOURS : catchUpWindow(WINDOW_HOURS, state.lastRun);
  if (windowHours !== WINDOW_HOURS) console.log(`Looking back ${windowHours} h`);
  const candidates = selectItems(feedResults, { seen: TOPIC ? [] : seen, windowHours, topic: TOPIC });
  console.log(`${candidates.length} fresh candidates${TOPIC ? ` about "${TOPIC}"` : ''}`);
  if (!candidates.length && TOPIC) {
    console.log(`Nothing about "${TOPIC}".`);
    // Through sendBrief, so it also works in a Forum channel.
    const legacy = { username: "Sugar's Pet", content: `🐾 ${t().nothingAbout(escapeMd(TOPIC))}`, allowed_mentions: { parse: [] } };
    if (!DRY_RUN) await sendBrief(WEBHOOK, { legacy }, { threadName: `🔎 ${TOPIC}` });
    return;
  }
  if (!candidates.length) {
    console.log('Nothing new today — no message sent.');
    if (!DRY_RUN) await saveState({ ...state, feeds, likes, lastBrief });
    return;
  }

  let headline = '';
  let tldr = [];
  let tryIt = null;
  let chosen = null;
  let curated = false;
  if (!process.env.ANTHROPIC_API_KEY) console.warn('⚠ ANTHROPIC_API_KEY is not set: posting without Claude curation');
  try {
    const picks = await curateWithClaude(candidates, { maxPicks: MAX_ITEMS, taste });
    if (picks?.items.length) {
      ({ headline, tldr, tryIt } = picks);
      chosen = picks.items;
      curated = true;
      console.log(`Claude picked ${chosen.length} stories`);
    }
  } catch (err) {
    console.warn(`Claude curation skipped: ${err.message}`);
  }
  chosen ??= balance(candidates, MAX_ITEMS);
  for (const item of chosen) item.tag ??= guessTag(item);

  const top = pickTopStory(chosen, { curated });
  await fillImages(chosen, { top });
  console.log(`Top story: ${top.title} · images: ${chosen.filter((i) => i.image).length}/${chosen.length}`);

  headline ||= TOPIC && t().topicHeadline(TOPIC);
  const numbers = BOT_TOKEN && !TOPIC ? new Map(voteOrder(chosen, top).map((item, i) => [item, i + 1])) : null;
  const options = {
    numbers,
    headline,
    tldr,
    tryIt,
    top,
    curated,
    sourceCount: feedResults.length,
    sourceTotal: FEEDS.length,
    alert: ADMIN_WEBHOOK ? '' : alert,
  };
  const v2 = buildComponentsMessage(chosen, options);
  const v2Links = buildComponentsMessage(chosen, { ...options, buttons: false });
  const legacy = buildMessage(chosen, { headline });

  if (DRY_RUN) return output(v2);

  const threadName = `☀️ ${parisDay(new Date())} · ${headline || t().briefTitle}`;
  const { format, message } = await sendBrief(WEBHOOK, { v2, v2Links, legacy }, { threadName });
  console.log(`Posted ${chosen.length} stories to Discord as ${format}`);
  if (TOPIC) return; // one-off: tomorrow's brief may still use these stories

  // Remember what was posted. Stories that were not picked stay eligible while
  // they are inside the window, so a quiet day can still surface them tomorrow.
  const keys = chosen.flatMap((i) => [i.key, ...(i.aliases ?? [])]);
  const updated = [...new Set([...keys, ...seen])].slice(0, KEEP_SEEN);
  await writeJson(SEEN_PATH, updated);
  await writeJson(WEEK_PATH, recordWeek(await readJson(WEEK_PATH, []), chosen));
  // The embeds layout has no numbers, so votes only work on the components layouts.
  if (numbers && message?.id && format.startsWith('components')) {
    try {
      const shown = shownNumbers(numbers, format === 'components' ? v2 : v2Links);
      await addVoteReactions(BOT_TOKEN, message, shown);
      const stories = [...numbers]
        .filter(([, n]) => shown.includes(n))
        .map(([item, n]) => ({ n, source: item.source, ...(item.tag && { tag: item.tag }) }));
      lastBrief = { channelId: message.channel_id, messageId: message.id, stories };
    } catch (err) {
      console.warn(`Vote reactions not added: ${err.message}`);
    }
  }
  await saveState({ ...state, lastRun: new Date().toISOString(), feeds, likes, lastBrief });

  if (alert && ADMIN_WEBHOOK) {
    await postToDiscord(ADMIN_WEBHOOK, { username: "Sugar's Pet", content: alert, allowed_mentions: { parse: [] } }).catch((err) =>
      console.warn(`Admin alert not sent: ${err.message}`),
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
