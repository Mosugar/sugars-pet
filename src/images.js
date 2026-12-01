import { decodeEntities } from './parse.js';

// Pages that never have a useful og:image for the story itself.
const SKIP_HOSTS = new Set(['news.google.com', 'news.ycombinator.com']);

const httpsUrl = (url, base) => {
  try {
    const u = new URL(url, base);
    return u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
};

// og:image (or twitter:image) from a page's HTML, resolved against the page URL.
export function findOgImage(html, pageUrl) {
  const metas = html.match(/<meta\b[^>]*>/gi) ?? [];
  for (const name of ['og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image']) {
    const prop = new RegExp(`\\b(?:property|name)\\s*=\\s*["']${name.replace(/[.:]/g, '\\$&')}["']`, 'i');
    for (const tag of metas) {
      if (!prop.test(tag)) continue;
      const content = tag.match(/\bcontent\s*=\s*["']([^"']+)["']/i)?.[1];
      const url = content && httpsUrl(decodeEntities(content.trim()), pageUrl);
      if (url) return url;
    }
  }
  return null;
}

async function fetchOgImage(pageUrl, timeoutMs) {
  const res = await fetch(pageUrl, {
    headers: { 'user-agent': 'SugarsPet/1.0 (+https://github.com/Mosugar/sugars-pet)', accept: 'text/html' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok || !(res.headers.get('content-type') ?? '').includes('html')) return null;
  return findOgImage(await res.text(), res.url || pageUrl);
}

/**
 * Fill `image` from the page's og:image for the top story first, then for other
 * items still missing one (not HN list items, which show no image). At most `max`
 * fetches; https only. Never throws: an item just stays without an image.
 * Items are updated in place so the `top` reference stays valid.
 */
export async function fillImages(items, { top = null, max = 5, timeoutMs = 5000 } = {}) {
  const wanted = (i) => i && !i.image && httpsUrl(i.link) && !SKIP_HOSTS.has(new URL(i.link).hostname);
  const queue = [top, ...items.filter((i) => i !== top && i.category !== 'hn')].filter(wanted).slice(0, max);

  await Promise.allSettled(
    queue.map(async (item) => {
      const image = await fetchOgImage(item.link, timeoutMs).catch(() => null);
      if (image) item.image = image;
    }),
  );
}
