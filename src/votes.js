// Optional reader votes. With DISCORD_BOT_TOKEN set, stories are numbered
// 1️⃣–🔟, the bot adds those reactions so voting is one click, and the next run
// reads the counts. Votes build a slowly fading score per tag and source that
// Claude gets as a hint. Webhooks can't read reactions, hence the bot token.

import { CATEGORIES } from './feeds.js';

export const KEYCAPS = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣', '🔟'];
const API = 'https://discord.com/api/v10';
const DECAY = 0.8; // each day, older votes count a bit less

// Stories in the order they appear in the brief: top story, sections, then HN.
export function voteOrder(items, top) {
  const rest = items.filter((i) => i !== top);
  const order = Object.keys(CATEGORIES).flatMap((c) => rest.filter((i) => i.category === c));
  return [top, ...order].filter(Boolean).slice(0, KEYCAPS.length);
}

async function discord(token, method, path) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { authorization: `Bot ${token}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Discord API ${res.status} on ${path.split('/').slice(0, 3).join('/')}`);
  return res.status === 204 ? null : res.json();
}

// The numbers that made it into the posted layout (a story that didn't fit has none).
export const shownNumbers = (numbers, payload) => {
  const text = JSON.stringify(payload.components);
  return [...numbers.values()].filter((n) => text.includes(KEYCAPS[n - 1]));
};

// Add the number reactions under the brief. Discord allows about 4 reactions a second.
export async function addVoteReactions(token, { channel_id: channel, id }, shown, { delayMs = 300 } = {}) {
  for (const emoji of shown.map((n) => KEYCAPS[n - 1])) {
    await discord(token, 'PUT', `/channels/${channel}/messages/${id}/reactions/${encodeURIComponent(emoji)}/@me`);
    await new Promise((r) => setTimeout(r, delayMs));
  }
}

// { '1️⃣': 3, … } for yesterday's brief, not counting the bot's own reaction.
export async function readVotes(token, { channelId, messageId }) {
  const message = await discord(token, 'GET', `/channels/${channelId}/messages/${messageId}`);
  return Object.fromEntries(
    (message.reactions ?? [])
      .filter((r) => KEYCAPS.includes(r.emoji?.name))
      .map((r) => [r.emoji.name, Math.max(0, r.count - (r.me ? 1 : 0))]),
  );
}

const round = (n) => Math.round(n * 100) / 100;

/**
 * Fade the old scores, then add yesterday's votes to the tag and source of each
 * voted story. Scores under 0.1 are dropped so the file stays small.
 */
export function updateLikes(likes = {}, stories, votes) {
  const next = { tags: {}, sources: {} };
  for (const kind of ['tags', 'sources']) {
    for (const [k, v] of Object.entries(likes[kind] ?? {})) next[kind][k] = v * DECAY;
  }
  for (const s of stories) {
    const n = votes[KEYCAPS[s.n - 1]] ?? 0;
    if (!n) continue;
    if (s.tag) next.tags[s.tag] = (next.tags[s.tag] ?? 0) + n;
    next.sources[s.source] = (next.sources[s.source] ?? 0) + n;
  }
  for (const kind of ['tags', 'sources']) {
    next[kind] = Object.fromEntries(
      Object.entries(next[kind])
        .filter(([, v]) => v >= 0.1)
        .map(([k, v]) => [k, round(v)]),
    );
  }
  return next;
}

// One line for Claude, or '' when there is nothing to say.
export function tasteHint(likes) {
  const top = (scores) =>
    Object.entries(scores ?? {})
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([k]) => k);
  const tags = top(likes?.tags);
  const sources = top(likes?.sources);
  if (!tags.length && !sources.length) return '';
  const parts = [tags.length && `topics: ${tags.join(', ')}`, sources.length && `sources: ${sources.join(', ')}`].filter(Boolean);
  return `Readers have recently voted most for ${parts.join('; ')}. When two stories are equally important, prefer these; never drop an important story for it.`;
}
