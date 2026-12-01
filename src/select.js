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

export function matchesKeywords(item) {
  const hay = ` ${item.title} ${item.summary} `.toLowerCase();
  return KEYWORDS.some((k) => {
    const kw = k.toLowerCase();
    // short keywords must match as whole words ("ai" should not match "said")
    if (kw.trim().length <= 3) return new RegExp(`\\b${kw.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(hay);
    return hay.includes(kw);
  });
}

/**
 * Keep fresh, unseen, relevant items, respecting each feed's maxItems.
 * Items without a date are accepted only if never seen before.
 */
export function selectItems(feedResults, { seen, now = new Date(), windowHours = 30 }) {
  const cutoff = now.getTime() - windowHours * 3600 * 1000;
  const seenSet = new Set(seen);
  const pickedKeys = new Set();
  const picked = [];

  for (const { feed, items } of feedResults) {
    const fresh = items
      .filter((i) => i.title && i.link)
      .map((i) => ({ ...i, key: normalizeUrl(i.link), category: feed.category }))
      .filter((i) => !seenSet.has(i.key) && !pickedKeys.has(i.key))
      .filter((i) => (i.date ? i.date.getTime() >= cutoff && i.date.getTime() <= now.getTime() + 3600e3 : true))
      .filter((i) => (feed.filter ? matchesKeywords(i) : true))
      .sort((a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0))
      .slice(0, feed.maxItems ?? 2);

    for (const i of fresh) {
      pickedKeys.add(i.key);
      picked.push(i);
    }
  }

  // drop near-duplicate titles (same story from two outlets)
  const out = [];
  const titleKeys = new Set();
  for (const i of picked) {
    const tk = i.title.toLowerCase().replace(/[^a-z0-9 ]/g, '').split(' ').filter((w) => w.length > 3).slice(0, 6).join(' ');
    if (tk && titleKeys.has(tk)) continue;
    titleKeys.add(tk);
    out.push(i);
  }
  return out;
}
