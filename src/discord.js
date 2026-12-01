import { CATEGORIES } from './feeds.js';

// Discord limits: 4096 chars per embed description, 10 embeds, 6000 chars per message.
const MAX_DESCRIPTION = 4096;
const MAX_EMBEDS = 10;
const MAX_TOTAL = 6000;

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

const escapeMd = (s) => s.replace(/([\[\]*_`~|])/g, '\\$1');
// Parentheses in a URL would close the markdown link early.
const safeUrl = (url) => url.replace(/\(/g, '%28').replace(/\)/g, '%29');
const footerText = (n) => `Sugar's Pet 🐾 · ${n} ${n === 1 ? 'story' : 'stories'}`;

function line(item) {
  const blurb = item.why || shorten(item.summary || '', 160, { sentence: true });
  const title = escapeMd(shorten(item.title, 120));
  const hn = item.hn
    ? `\n🔺 ${item.hn.points} points · ${item.hn.comments} comments · [discussion](${safeUrl(item.hn.url)})`
    : '';
  return `**[${title}](${safeUrl(item.link)})**\n${blurb ? `${escapeMd(blurb)} ` : ''}*— ${escapeMd(item.source)}*${hn}`;
}

export function buildMessage(items, { headline = '', date = new Date() } = {}) {
  const day = date.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Paris' });
  const content = [`☀️ **AI & dev brief — ${day}**`, headline && `> ${headline}`].filter(Boolean).join('\n');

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

  return { username: "Sugar's Pet", content, embeds, allowed_mentions: { parse: [] } };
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
  if (!res.ok) throw new Error(`Discord webhook ${res.status}: ${(await res.text()).slice(0, 300)}`);
}
