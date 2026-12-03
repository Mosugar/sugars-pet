import { t } from './i18n.js';

// Track when each feed last worked, so a source that has been broken for days
// is reported instead of silently missing from every brief.

const DOWN_AFTER_HOURS = 36; // one missed morning can be a hiccup; two is a problem

/**
 * New health map after a run. `results` is [{ name, ok }]. A feed that works
 * clears its failure; a feed that fails keeps the time it first failed.
 */
export function updateHealth(prev = {}, results, now = new Date()) {
  const next = {};
  for (const { name, ok } of results) {
    const old = prev[name] ?? {};
    next[name] = ok
      ? { lastOk: now.toISOString() }
      : { ...(old.lastOk && { lastOk: old.lastOk }), failingSince: old.failingSince ?? now.toISOString() };
  }
  return next;
}

// Feeds failing for at least DOWN_AFTER_HOURS, oldest failure first.
export function brokenFeeds(health, now = new Date(), hours = DOWN_AFTER_HOURS) {
  return Object.entries(health)
    .filter(([, h]) => h.failingSince && now - new Date(h.failingSince) >= hours * 3600e3)
    .map(([name, h]) => ({ name, since: new Date(h.failingSince) }))
    .sort((a, b) => a.since - b.since);
}

export function healthAlert(broken) {
  if (!broken.length) return '';
  // At most 4 names, so a bad network day can't flood the footer or cut a timestamp in half.
  const shown = broken.slice(0, 4).map((b) => `${b.name} (${t().since} <t:${Math.floor(b.since.getTime() / 1000)}:R>)`);
  const more = broken.length > shown.length ? ` ${t().andMore(broken.length - shown.length)}` : '';
  return `⚠ ${t().feedsDown(broken.length)}: ${shown.join(', ')}${more}`;
}
