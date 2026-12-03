// Sunday recap: every daily brief appends its stories to data/week.json, and
// the weekly run picks the 5 that mattered most (Claude, or HN points as a fallback).

const KEEP_DAYS = 8;

export function recordWeek(prev = [], items, now = new Date()) {
  const cutoff = now.getTime() - KEEP_DAYS * 24 * 3600e3;
  const added = items.map((i) => ({
    title: i.title,
    link: i.link,
    source: i.source,
    ...(i.tag && { tag: i.tag }),
    ...(i.why && { why: i.why }),
    ...(i.hn && { points: i.hn.points }),
    postedAt: now.toISOString(),
  }));
  const links = new Set(added.map((e) => e.link));
  return [...prev.filter((e) => !links.has(e.link) && Date.parse(e.postedAt) >= cutoff), ...added];
}

// Stories posted in the last 7 days.
export const lastWeek = (entries, now = new Date()) => entries.filter((e) => now - new Date(e.postedAt) <= 7 * 24 * 3600e3);

/**
 * Fallback without Claude: most HN points first, then the other stories in
 * posting order, at most one per tag until every tag has had a turn.
 */
export function pickWeekly(entries, max = 5) {
  const ranked = [...entries].sort((a, b) => (b.points ?? -1) - (a.points ?? -1));
  const out = [];
  const tags = new Set();
  for (const e of ranked) {
    if (out.length < max && !tags.has(e.tag ?? e.link)) {
      out.push(e);
      tags.add(e.tag ?? e.link);
    }
  }
  for (const e of ranked) if (out.length < max && !out.includes(e)) out.push(e);
  return out;
}
