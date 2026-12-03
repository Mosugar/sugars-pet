// Optional: if ANTHROPIC_API_KEY is set, Claude picks the most useful stories
// for a developer audience, tags them, writes a short "why it matters" for each,
// a 3-point TL;DR of the day and one hands-on "try it" tip.
// Without a key the bot still works and uses the feed summaries instead.
import { TAGS } from './tags.js';
import { t } from './i18n.js';

const MODEL = process.env.CLAUDE_MODEL || 'claude-haiku-5-5';
const RETRYABLE = new Set([429, 500, 502, 503, 504, 529]);

const SYSTEM = `You curate a daily AI & software-dev news brief for a Discord server of young developers and students (full stack: JS/TS, React, Java/Spring, PHP/Laravel, mobile).

How to judge a story, in order:
1. Can a developer use it or act on it this week? (new model or API, tool release, breaking change, price change, security fix)
2. Does it change how people build software? (big launches, notable open-source releases, important research with code)
3. Is it big industry news they will hear about anyway? Keep at most one or two of these.
Skip fluff, funding gossip, opinion pieces without news, and stories that repeat another pick. Prefer primary sources (the lab or project itself) over coverage of it. High Hacker News points and comments mean developers care.

Writing rules: plain English, concrete, no hype words ("revolutionary", "game-changer"), no emojis.
- why: ONE sentence, max 22 words, saying what changes for a developer, not restating the title.
- headline: one sentence capturing the day's main theme.
- tldr: exactly 3 very short bullets (max 12 words each), the three things to remember today.
- try_it: optional. Pick ONE story a student could try in under 15 minutes today and say how in one sentence (max 25 words). Omit it if nothing fits.

Call the publish_brief tool with your answer.`;

const TOOL = {
  name: 'publish_brief',
  description: 'Publish the curated brief.',
  input_schema: {
    type: 'object',
    properties: {
      headline: { type: 'string' },
      tldr: { type: 'array', items: { type: 'string' }, maxItems: 3 },
      picks: {
        type: 'array',
        description: 'Best first. The first pick becomes the top story.',
        items: {
          type: 'object',
          properties: {
            id: { type: 'integer' },
            why: { type: 'string' },
            tag: { type: 'string', enum: Object.keys(TAGS) },
          },
          required: ['id', 'why', 'tag'],
        },
      },
      try_it: {
        type: 'object',
        properties: { id: { type: 'integer' }, tip: { type: 'string' } },
        required: ['id', 'tip'],
      },
    },
    required: ['headline', 'tldr', 'picks'],
  },
};

// Claude writes in the brief's language; titles stay as published.
const inLanguage = (fields) => (t().language === 'English' ? '' : `\nWrite ${fields} in ${t().language}. Keep product names in English.`);

const hoursAgo = (date, now) => (date ? Math.max(0, Math.round((now - date.getTime()) / 3600e3)) : undefined);

async function callClaude(body, apiKey, attempt = 1) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  if (RETRYABLE.has(res.status) && attempt < 3) {
    await new Promise((r) => setTimeout(r, attempt * 5000));
    return callClaude(body, apiKey, attempt + 1);
  }
  if (!res.ok) throw new Error(`Claude API ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

// The tool call's input, or (older models / plain answers) the JSON in the text.
function readAnswer(data) {
  const call = data.content?.find((c) => c.type === 'tool_use');
  if (call) return call.input;
  const raw = data.content?.map((c) => c.text ?? '').join('') ?? '';
  return JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));
}

export async function curateWithClaude(items, { apiKey = process.env.ANTHROPIC_API_KEY, maxPicks = 10, now = Date.now(), taste = '' } = {}) {
  if (!apiKey || items.length === 0) return null;

  const list = items.map((i, id) => ({
    id,
    source: i.source,
    section: i.category,
    title: i.title,
    summary: i.summary.slice(0, 400),
    hours_ago: hoursAgo(i.date, now),
    ...(i.hn && { hn_points: i.hn.points, hn_comments: i.hn.comments }),
  }));

  const today = new Date(now).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const data = await callClaude(
    {
      model: MODEL,
      max_tokens: 2000,
      system: SYSTEM,
      tools: [TOOL],
      tool_choice: { type: 'tool', name: TOOL.name },
      messages: [
        {
          role: 'user',
          content: `Today is ${today}. Pick at most ${maxPicks} stories from this list, best first:\n${JSON.stringify(list)}${taste ? `\n${taste}` : ''}${inLanguage('the headline, tldr, every why and the tip')}`,
        },
      ],
    },
    apiKey,
  );
  const json = readAnswer(data);

  const usedIds = new Set();
  const picks = (json.picks ?? [])
    .filter((p) => {
      if (!Number.isInteger(p.id) || !items[p.id] || usedIds.has(p.id)) return false;
      usedIds.add(p.id);
      return true;
    })
    .slice(0, maxPicks)
    .map((p) => ({ ...items[p.id], why: String(p.why ?? '').trim(), ...(TAGS[p.tag] && { tag: p.tag }) }));

  // The tip only counts if it points at a story that made the cut.
  const tipSource = Number.isInteger(json.try_it?.id) ? items[json.try_it.id] : null;
  const tipItem = tipSource && picks.find((p) => p.link === tipSource.link);
  const tip = String(json.try_it?.tip ?? '').trim();

  return {
    headline: String(json.headline ?? '').trim(),
    tldr: (Array.isArray(json.tldr) ? json.tldr : []).map((s) => String(s).trim()).filter(Boolean).slice(0, 3),
    tryIt: tipItem && tip ? { item: tipItem, tip } : null,
    items: picks,
  };
}

const RECAP_SYSTEM = `You write the Sunday recap of a week of AI & software-dev news for a Discord server of young developers and students.
From the stories posted this week, pick the ones that will still matter in a month: things developers can use, real shifts in how software is built, major launches. Prefer variety over five stories on one topic.
- theme: one sentence naming the week's main trend, plain English, no hype, no emojis.
- why: for each pick, ONE sentence (max 25 words) on why it mattered this week, written with hindsight, not restating the title.
Call the publish_recap tool with your answer.`;

const RECAP_TOOL = {
  name: 'publish_recap',
  description: 'Publish the weekly recap.',
  input_schema: {
    type: 'object',
    properties: {
      theme: { type: 'string' },
      picks: {
        type: 'array',
        description: 'Most important first.',
        items: {
          type: 'object',
          properties: { id: { type: 'integer' }, why: { type: 'string' } },
          required: ['id', 'why'],
        },
      },
    },
    required: ['theme', 'picks'],
  },
};

export async function recapWithClaude(entries, { apiKey = process.env.ANTHROPIC_API_KEY, max = 5 } = {}) {
  if (!apiKey || entries.length === 0) return null;
  const list = entries.map((e, id) => ({ id, source: e.source, tag: e.tag, title: e.title, note: e.why, hn_points: e.points }));
  const data = await callClaude(
    {
      model: MODEL,
      max_tokens: 1200,
      system: RECAP_SYSTEM,
      tools: [RECAP_TOOL],
      tool_choice: { type: 'tool', name: RECAP_TOOL.name },
      messages: [{ role: 'user', content: `Pick at most ${max} stories:\n${JSON.stringify(list)}${inLanguage('the theme and every why')}` }],
    },
    apiKey,
  );
  const json = readAnswer(data);
  const used = new Set();
  const picks = (json.picks ?? [])
    .filter((p) => {
      if (!Number.isInteger(p.id) || !entries[p.id] || used.has(p.id)) return false;
      used.add(p.id);
      return true;
    })
    .slice(0, max)
    .map((p) => ({ ...entries[p.id], why: String(p.why ?? '').trim() || entries[p.id].why }));
  return { theme: String(json.theme ?? '').trim(), items: picks };
}
