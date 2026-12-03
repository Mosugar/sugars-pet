// Discord Components V2 layout for the brief:
// cover card → top story card → one card per section → HN list → footer.
import { CATEGORIES } from './feeds.js';
import { shorten, escapeMd, safeUrl, AVATAR_URL } from './discord.js';
import { tagLabel } from './tags.js';

export const IS_COMPONENTS_V2 = 1 << 15;

// Discord limits for a V2 message. Nested components count toward the 40.
export const LIMITS = { components: 40, text: 4000, buttonLabel: 80, buttonUrl: 512 };

const TYPE = { ACTION_ROW: 1, BUTTON: 2, SECTION: 9, TEXT: 10, THUMBNAIL: 11, MEDIA_GALLERY: 12, CONTAINER: 17 };
const LINK_BUTTON = 5;
const COVER_COLOR = 0xf0b232;
const TOP_COLOR = 0xa855f7;
const TRY_COLOR = 0x22c55e;

const text = (content) => ({ type: TYPE.TEXT, content });
const relativeTime = (date) => (date ? `<t:${Math.floor(date.getTime() / 1000)}:R>` : '');
const stories = (n) => `${n} ${n === 1 ? 'story' : 'stories'}`;

// About 20 seconds per story, rounded up to the next minute.
export const readingMinutes = (stories) => Math.max(1, Math.ceil((stories * 20) / 60));

export function countComponents(components) {
  return components.reduce(
    (n, c) => n + 1 + countComponents(c.components ?? []) + (c.accessory ? countComponents([c.accessory]) : 0),
    0,
  );
}

export function textLength(components) {
  return components.reduce(
    (n, c) => n + (c.type === TYPE.TEXT ? c.content.length : 0) + textLength(c.components ?? []),
    0,
  );
}

function metaLine(item) {
  const hn = item.hn && `🔺 ${item.hn.points} on HN`;
  return [tagLabel(item), escapeMd(item.source), hn, relativeTime(item.date)].filter(Boolean).join(' · ');
}

function blurb(item, max) {
  const s = item.why || shorten(item.summary || '', max, { sentence: true });
  return s ? escapeMd(s) : '';
}

function storyText(item) {
  return [`**[${escapeMd(shorten(item.title, 120))}](${safeUrl(item.link)})**`, blurb(item, 140), `-# ${metaLine(item)}`]
    .filter(Boolean)
    .join('\n');
}

function hnLine(item) {
  const title = `[${escapeMd(shorten(item.title, 90))}](${safeUrl(item.link)})`;
  if (!item.hn) return `- ${title}`;
  return `- ${title} · [🔺 ${item.hn.points} · 💬 ${item.hn.comments}](${safeUrl(item.hn.url)})`;
}

function topStoryCard(top, { buttons }) {
  const links = [
    { label: 'Read article', url: top.link },
    top.hn && { label: 'HN discussion', url: top.hn.url },
  ].filter(Boolean);
  const asButtons = buttons ? links.filter((l) => l.url.length <= LIMITS.buttonUrl) : [];
  const asMarkdown = links.filter((l) => !asButtons.includes(l));

  const why = blurb(top, 200);
  const meta = [metaLine(top), ...asMarkdown.map((l) => `[${l.label}](${safeUrl(l.url)})`)].join(' · ');
  const parts = [text(`-# ⭐ Top story\n### [${escapeMd(shorten(top.title, 150))}](${safeUrl(top.link)})${why ? `\n${why}` : ''}`)];
  if (top.image) parts.push({ type: TYPE.MEDIA_GALLERY, items: [{ media: { url: top.image }, description: shorten(top.title, 200) }] });
  parts.push(text(`-# ${meta}`));
  if (asButtons.length) {
    parts.push({
      type: TYPE.ACTION_ROW,
      components: asButtons.map((l) => ({ type: TYPE.BUTTON, style: LINK_BUTTON, label: l.label.slice(0, LIMITS.buttonLabel), url: l.url })),
    });
  }
  return { type: TYPE.CONTAINER, accent_color: TOP_COLOR, components: parts };
}

function tryItCard({ item, tip }) {
  const from = `[${escapeMd(shorten(item.title, 80))}](${safeUrl(item.link)})`;
  return {
    type: TYPE.CONTAINER,
    accent_color: TRY_COLOR,
    components: [text(`### 🎓 Try it today\n${escapeMd(shorten(tip, 300))}\n-# From: ${from}`)],
  };
}

function footerText({ sourceCount, sourceTotal, curated }) {
  const sources = sourceTotal && sourceTotal !== sourceCount ? `${sourceCount}/${sourceTotal} sources` : `${sourceCount} sources`;
  return ["-# Sugar's Pet 🐾", sources, curated && 'Curated by Claude', 'React 🔥 on your favorite'].filter(Boolean).join(' · ');
}

/**
 * Build the V2 payload. Stories are added in layout order while they fit in
 * Discord's component and text budgets; a story that does not fit with its
 * thumbnail is tried without it, then skipped.
 */
export function buildComponentsMessage(
  items,
  {
    headline = '',
    tldr = [],
    tryIt = null,
    top = items[0],
    date = new Date(),
    sourceCount = new Set(items.map((i) => i.source)).size,
    sourceTotal = 0,
    curated = false,
    alert = '',
    buttons = true,
  } = {},
) {
  const day = date.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Paris' });
  // With a TL;DR the cover lists the day's three takeaways; without one it names the top story.
  const cover = (n) =>
    [
      `-# ☀️ Morning brief · ${day}`,
      `## ${escapeMd(shorten(headline || 'Today in AI & dev', 150))}`,
      `-# ${stories(n)} · ${readingMinutes(n)} min read${top && !tldr.length ? ` · Top: ${escapeMd(shorten(top.title, 50))}` : ''}`,
      ...(tldr.length ? ['**In 30 seconds**', ...tldr.map((t) => `- ${escapeMd(shorten(t, 120))}`)] : []),
    ].join('\n');
  const footer = text([footerText({ sourceCount, sourceTotal, curated }), alert && `-# ${escapeMd(alert)}`].filter(Boolean).join('\n'));

  let components = 0;
  let chars = 0;
  const fits = (c, t) => components + c <= LIMITS.components && chars + t <= LIMITS.text;
  const spend = (c, t) => {
    components += c;
    chars += t;
  };

  // Fixed parts. The cover is reserved at its longest (the story count only shrinks).
  spend(2, cover(items.length).length);
  spend(1, footer.content.length);
  const body = [];
  let shown = 0;
  if (top) {
    const card = topStoryCard(top, { buttons });
    spend(countComponents([card]), textLength([card]));
    body.push(card);
    shown++;
  }
  if (tryIt && items.includes(tryIt.item)) {
    const card = tryItCard(tryIt);
    spend(countComponents([card]), textLength([card]));
    body.push(card);
  }
  const rest = items.filter((i) => i !== top);

  for (const [key, cat] of Object.entries(CATEGORIES)) {
    if (key === 'hn') continue;
    const header = text(`### ${cat.title}`);
    const parts = [];
    for (const item of rest.filter((i) => i.category === key)) {
      const content = storyText(item);
      const overhead = parts.length ? [0, 0] : [2, header.content.length]; // container + header
      let part = null;
      if (item.image && fits(3 + overhead[0], content.length + overhead[1])) {
        part = {
          type: TYPE.SECTION,
          components: [text(content)],
          accessory: { type: TYPE.THUMBNAIL, media: { url: item.image }, description: shorten(item.title, 200) },
        };
      } else if (fits(1 + overhead[0], content.length + overhead[1])) {
        part = text(content);
      }
      if (!part) continue;
      spend(countComponents([part]) + overhead[0], content.length + overhead[1]);
      parts.push(part);
      shown++;
    }
    if (parts.length) body.push({ type: TYPE.CONTAINER, accent_color: cat.color, components: [header, ...parts] });
  }

  let hnList = `### ${CATEGORIES.hn.title}`;
  let hnCount = 0;
  for (const item of rest.filter((i) => i.category === 'hn')) {
    const next = `${hnList}\n${hnLine(item)}`;
    const [c, t] = hnCount ? [0, next.length - hnList.length] : [2, next.length];
    if (!fits(c, t)) continue;
    spend(c, t);
    hnList = next;
    hnCount++;
  }
  if (hnCount) body.push({ type: TYPE.CONTAINER, accent_color: CATEGORIES.hn.color, components: [text(hnList)] });
  shown += hnCount;

  return {
    username: "Sugar's Pet",
    avatar_url: AVATAR_URL,
    flags: IS_COMPONENTS_V2,
    components: [{ type: TYPE.CONTAINER, accent_color: COVER_COLOR, components: [text(cover(shown))] }, ...body, footer],
    allowed_mentions: { parse: [] },
  };
}

const WEEK_COLOR = 0xeab308;
const MEDALS = ['🥇', '🥈', '🥉'];

function weekRange(date) {
  const fmt = (d) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'Europe/Paris' });
  return `${fmt(new Date(date - 6 * 24 * 3600e3))} – ${fmt(date)}`;
}

/** Sunday recap: a cover with the week's theme, then the picks ranked 1 to 5. */
export function buildWeeklyMessage(items, { theme = '', date = new Date(), buttons = true } = {}) {
  const cover = [
    `-# 🗓️ Week in review · ${weekRange(date)}`,
    `## ${escapeMd(shorten(theme || 'The week in AI & dev', 150))}`,
    `-# ${stories(items.length)} worth remembering`,
  ].join('\n');
  const entries = items.slice(0, 10).map((e, n) => {
    const meta = [tagLabel(e), escapeMd(e.source), e.points && `🔺 ${e.points} on HN`].filter(Boolean).join(' · ');
    const why = e.why ? `\n${escapeMd(shorten(e.why, 200))}` : '';
    return text(`${MEDALS[n] ?? `**${n + 1}.**`} **[${escapeMd(shorten(e.title, 120))}](${safeUrl(e.link)})**${why}\n-# ${meta}`);
  });
  const first = items[0];
  const row = buttons && first && first.link.length <= LIMITS.buttonUrl
    ? [{ type: TYPE.ACTION_ROW, components: [{ type: TYPE.BUTTON, style: LINK_BUTTON, label: 'Read the #1 story', url: first.link }] }]
    : [];
  return {
    username: "Sugar's Pet",
    avatar_url: AVATAR_URL,
    flags: IS_COMPONENTS_V2,
    components: [
      { type: TYPE.CONTAINER, accent_color: WEEK_COLOR, components: [text(cover)] },
      { type: TYPE.CONTAINER, accent_color: WEEK_COLOR, components: [...entries, ...row] },
      text("-# Sugar's Pet 🐾 · See you tomorrow morning"),
    ],
    allowed_mentions: { parse: [] },
  };
}
