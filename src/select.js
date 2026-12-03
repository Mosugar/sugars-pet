import { KEYWORDS } from './feeds.js';

const normalizeUrl = (url) => {
  try {
    const u = new URL(url);
    u.hash = '';
    for (const p of [...u.searchParams.keys()]) if (p.startsWith('utm_')) u.searchParams.delete(p);
    return u.toString().replace(/\/$/, '');
  } catch {
    return url;
  }
};

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Short keywords must match as whole words ("ai" should not match "said").
function hasWord(hay, keyword) {
  const kw = keyword.toLowerCase();
  if (kw.trim().length <= 3) return new RegExp(`\\b${escapeRegExp(kw.trim())}\\b`).test(hay);
  return hay.includes(kw);
}

const haystack = (item) => ` ${item.title} ${item.summary ?? ''} `.toLowerCase();

export const matchesKeywords = (item) => KEYWORDS.some((k) => hasWord(haystack(item), k));

// "/brief topic rust compiler": every word of the topic must start a word in the
// story, so "rust" finds "Rusty" but not "trust".
export const matchesTopic = (item, topic) =>
  topic
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(w)}`, 'u').test(haystack(item)));

const STOPWORDS = new Set(['a', 'an', 'the', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'with', 'is', 'are', 'its', 'how', 'why', 'what', 'new']);

const titleWords = (title) =>
  new Set(
    title
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, '')
      .split(/\s+/)
      .filter((w) => w && !STOPWORDS.has(w)),
  );

// Same story if the links match, or if (nearly) every word of the shorter title
// is in the longer one: "ty 1.0" vs "Ty 1.0: Fast Python type checker".
export function isSameStory(a, b) {
  if (a.key === b.key) return true;
  const wa = titleWords(a.title);
  const wb = titleWords(b.title);
  const shorter = Math.min(wa.size, wb.size);
  if (shorter < 2) return false;
  let shared = 0;
  for (const w of wa) if (wb.has(w)) shared++;
  return shared / shorter >= 0.8;
}

const isHnPost = (i) => i.category === 'hn';

// Merge duplicates across sources (entries are { item, feed }). The non-HN version
// wins and inherits the HN stats; `aliases` keeps the dropped key so it is
// remembered as seen too.
function mergeDuplicates(entries) {
  const out = [];
  for (const entry of entries) {
    const idx = out.findIndex((o) => isSameStory(o.item, entry.item));
    if (idx === -1) {
      out.push(entry);
      continue;
    }
    const kept = out[idx];
    const [winner, loser] = isHnPost(kept.item) && !isHnPost(entry.item) ? [entry, kept] : [kept, entry];
    out[idx] = {
      feed: winner.feed,
      item: {
        ...winner.item,
        hn: winner.item.hn ?? loser.item.hn,
        aliases: [...(winner.item.aliases ?? []), loser.item.key, ...(loser.item.aliases ?? [])].filter((k) => k !== winner.item.key),
      },
    };
  }
  return out;
}

/**
 * The story to feature: Claude's first pick when Claude curated the list,
 * otherwise the HN story with the most points, otherwise the newest AI-labs item.
 */
export function pickTopStory(items, { curated = false } = {}) {
  if (!items.length) return null;
  if (curated) return items[0];
  const mostPoints = items.filter((i) => i.hn).sort((a, b) => b.hn.points - a.hn.points)[0];
  const newestAi = items.filter((i) => i.category === 'ai').sort((a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0))[0];
  return mostPoints ?? newestAi ?? items[0];
}

/**
 * Keep fresh, unseen, relevant items, merge cross-source duplicates, then
 * respect each feed's maxItems (sorted by date, or by HN points with sort: 'points').
 * Items without a date are accepted only if never seen before.
 */
export function selectItems(feedResults, { seen, now = new Date(), windowHours = 30, topic = '' }) {
  const cutoff = now.getTime() - windowHours * 3600 * 1000;
  const seenSet = new Set(seen);

  const fresh = feedResults.flatMap(({ feed, items }) =>
    items
      .filter((i) => i.title && i.link)
      .map((i) => ({ ...i, key: normalizeUrl(i.link), category: feed.category }))
      .filter((i) => !seenSet.has(i.key))
      .filter((i) => (i.date ? i.date.getTime() >= cutoff && i.date.getTime() <= now.getTime() + 3600e3 : true))
      .filter((i) => (feed.filter ? matchesKeywords(i) : true))
      .filter((i) => (topic ? matchesTopic(i, topic) : true))
      .map((item) => ({ item, feed })),
  );
  const merged = mergeDuplicates(fresh);

  const byDate = (a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0);
  const byPoints = (a, b) => (b.hn?.points ?? 0) - (a.hn?.points ?? 0);

  return feedResults.flatMap(({ feed }) =>
    merged
      .filter((m) => m.feed === feed)
      .map((m) => m.item)
      .sort(feed.sort === 'points' ? byPoints : byDate)
      .slice(0, feed.maxItems ?? 2),
  );
}

// After a missed run (GitHub sometimes skips scheduled jobs), look back to the
// last successful post instead of losing those days, up to a week.
export function catchUpWindow(windowHours, lastRun, now = Date.now()) {
  const last = Date.parse(lastRun ?? '');
  if (!Number.isFinite(last)) return windowHours;
  const since = Math.ceil((now - last) / 3600e3) + 1;
  return Math.min(168, Math.max(windowHours, since));
}
