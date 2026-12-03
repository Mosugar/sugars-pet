import { CATEGORIES } from './feeds.js';
import { t, formatDate } from './i18n.js';

// Discord limits: 4096 chars per embed description, 10 embeds, 6000 chars per message.
const MAX_DESCRIPTION = 4096;
const MAX_EMBEDS = 10;
const MAX_TOTAL = 6000;

export const AVATAR_URL =
  process.env.AVATAR_URL?.trim() || 'https://raw.githubusercontent.com/Mosugar/sugars-pet/main/sugars-pet-avatar.png';

// Shorten to at most n chars: at the end of a sentence if one ends in the second
// half, otherwise at the last whole word (with "…").
export function shorten(s, n, { sentence = false } = {}) {
  if (s.length <= n) return s;
  const cut = s.slice(0, n);
  if (sentence) {
    const ends = [...cut.matchAll(/[.!?](?=\s|$)/g)];
    const end = ends.at(-1)?.index;
    if (end >= n / 2) return cut.slice(0, end + 1);
  }
  const head = cut.slice(0, n - 1);
  const space = head.lastIndexOf(' ');
  return `${(space > 0 ? head.slice(0, space) : head).replace(/[\s,;:–-]+$/, '')}…`;
}

export const escapeMd = (s) => s.replace(/([\[\]*_`~|])/g, '\\$1');
// Parentheses in a URL would close the markdown link early.
export const safeUrl = (url) => url.replace(/\(/g, '%28').replace(/\)/g, '%29');
const footerText = (n) => `Sugar's Pet 🐾 · ${t().stories(n)}`;

function line(item) {
  const blurb = item.why || shorten(item.summary || '', 160, { sentence: true });
  const title = escapeMd(shorten(item.title, 120));
  const hn = item.hn
    ? `\n🔺 ${item.hn.points} ${t().points} · ${item.hn.comments} ${t().comments} · [${t().discussion}](${safeUrl(item.hn.url)})`
    : '';
  return `**[${title}](${safeUrl(item.link)})**\n${blurb ? `${escapeMd(blurb)} ` : ''}*— ${escapeMd(item.source)}*${hn}`;
}

export function buildMessage(items, { headline = '', date = new Date() } = {}) {
  const day = formatDate(date, { weekday: 'long', day: 'numeric', month: 'long' });
  const content = [`☀️ **${t().briefTitle} — ${day}**`, headline && `> ${headline}`].filter(Boolean).join('\n');

  // Reserve room for the longest footer we could need (the count only shrinks).
  let total = content.length + footerText(items.length).length;
  let shown = 0;
  let full = false;
  const embeds = [];

  for (const [key, cat] of Object.entries(CATEGORIES)) {
    if (full || embeds.length === MAX_EMBEDS) break;
    const inCat = items.filter((i) => i.category === key);
    let description = '';
    let count = 0;
    for (const it of inCat) {
      const next = (description ? '\n\n' : '') + line(it);
      if (description.length + next.length > MAX_DESCRIPTION) break;
      if (total + cat.title.length + description.length + next.length > MAX_TOTAL) {
        full = true;
        break;
      }
      description += next;
      count++;
    }
    if (!description) continue;
    total += cat.title.length + description.length;
    shown += count;
    embeds.push({ title: cat.title, color: cat.color, description });
  }

  if (embeds.length) {
    embeds[embeds.length - 1].footer = { text: footerText(shown) };
    embeds[embeds.length - 1].timestamp = date.toISOString();
  }

  return { username: "Sugar's Pet", avatar_url: AVATAR_URL, content, embeds, allowed_mentions: { parse: [] } };
}

export async function postToDiscord(webhookUrl, payload, attempt = 1) {
  const res = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 429 && attempt <= 3) {
    const body = await res.json().catch(() => ({}));
    await new Promise((r) => setTimeout(r, Math.ceil((body.retry_after ?? 2) * 1000)));
    return postToDiscord(webhookUrl, payload, attempt + 1);
  }
  if (!res.ok) {
    const body = await res.text();
    const err = new Error(`Discord webhook ${res.status}: ${body.slice(0, 300)}`);
    err.status = res.status;
    try {
      err.code = JSON.parse(body).code;
    } catch {}
    throw err;
  }
  // With ?wait=true Discord answers with the message (id, channel_id).
  return res.status === 204 ? null : res.json().catch(() => null);
}

// A 4xx that means "this payload is invalid", as opposed to a broken webhook
// (401/403/404) or rate limiting (429), where another format would not help.
const isPayloadRejection = (err) =>
  err.status >= 400 && err.status < 500 && ![401, 403, 404, 429].includes(err.status) && !needsThread(err);

// Forum channels only accept webhook posts that open a thread (error 220001).
const needsThread = (err) => err.code === 220001 || /thread_name/i.test(err.message);

/**
 * Post the brief, trying Components V2 first, then V2 with markdown links instead
 * of buttons, then the classic embeds, so a brief is never lost because Discord
 * rejected a layout. Returns the accepted format's name and the posted message.
 *
 * In a Forum channel Discord refuses posts without a thread name; the brief is
 * then posted again as a new thread called `threadName`.
 */
export async function sendBrief(webhookUrl, payloads, { threadName = '' } = {}) {
  try {
    return await sendLayouts(webhookUrl, payloads);
  } catch (err) {
    if (!threadName || !needsThread(err)) throw err;
    console.log('This is a Forum channel: posting the brief as a new thread');
    const name = shorten(threadName, 100);
    const threaded = Object.fromEntries(Object.entries(payloads).map(([k, p]) => [k, p && { ...p, thread_name: name }]));
    const sent = await sendLayouts(webhookUrl, threaded);
    return { ...sent, format: `${sent.format} in a new thread` };
  }
}

async function sendLayouts(webhookUrl, { v2, v2Links, legacy }) {
  const plainUrl = new URL(webhookUrl);
  plainUrl.searchParams.set('wait', 'true');
  const componentsUrl = new URL(plainUrl);
  componentsUrl.searchParams.set('with_components', 'true');

  const attempts = [
    ['components', componentsUrl.href, v2],
    ['components without buttons', componentsUrl.href, JSON.stringify(v2Links) === JSON.stringify(v2) ? null : v2Links],
    ['embeds', plainUrl.href, legacy],
  ].filter(([, , payload]) => payload);

  for (const [i, [format, url, payload]] of attempts.entries()) {
    try {
      return { format, message: await postToDiscord(url, payload) };
    } catch (err) {
      if (i === attempts.length - 1 || !isPayloadRejection(err)) throw err;
      console.warn(`Discord rejected the ${format} layout (${err.message}); trying ${attempts[i + 1][0]}`);
    }
  }
}

// Plain-text weekly recap for when Discord rejects the Components V2 layout.
export function buildWeeklyLegacy(items, { theme = '' } = {}) {
  const lines = items.map((e, n) => `**${n + 1}. [${escapeMd(shorten(e.title, 100))}](<${safeUrl(e.link)}>)**${e.why ? `\n${escapeMd(shorten(e.why, 160))}` : ''}`);
  const content = shorten([`🗓️ **${t().weekInReview}**${theme ? ` — ${escapeMd(theme)}` : ''}`, ...lines].join('\n\n'), 2000);
  return { username: "Sugar's Pet", avatar_url: AVATAR_URL, content, allowed_mentions: { parse: [] } };
}
