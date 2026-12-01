import { XMLParser } from 'fast-xml-parser';

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  cdataPropName: false,
  trimValues: true,
});

const asArray = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);

// Pull a plain string out of whatever shape the XML parser produced.
export function text(value) {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (Array.isArray(value)) return text(value[0]);
  if (typeof value === 'object') return text(value['#text'] ?? value['@_href'] ?? '');
  return '';
}

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

// Decode entities in a single pass so "&amp;lt;" becomes "&lt;", not "<".
export function decodeEntities(s) {
  return s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (match, dec, hex, name) => {
    if (name) return NAMED_ENTITIES[name] ?? match;
    const cp = dec ? Number(dec) : parseInt(hex, 16);
    return cp <= 0x10ffff ? String.fromCodePoint(cp) : match;
  });
}

export function stripHtml(html) {
  const stripped = text(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  return decodeEntities(stripped).replace(/\s+/g, ' ').trim();
}

function atomLink(link) {
  const links = asArray(link);
  const alt = links.find((l) => typeof l === 'object' && (!l['@_rel'] || l['@_rel'] === 'alternate'));
  return text(alt ?? links[0]);
}

function toDate(...candidates) {
  for (const c of candidates) {
    const s = text(c);
    if (!s) continue;
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return null;
}

// Parse RSS 2.0 or Atom into a flat list of items.
export function parseFeed(xml, source) {
  const doc = parser.parse(xml);

  if (doc?.rss?.channel) {
    return asArray(doc.rss.channel.item).map((item) => ({
      title: stripHtml(item.title),
      link: text(item.link) || text(item.guid),
      date: toDate(item.pubDate, item['dc:date'], item.published),
      summary: stripHtml(item.description ?? item['content:encoded']),
      source,
    }));
  }

  if (doc?.feed) {
    return asArray(doc.feed.entry).map((entry) => ({
      title: stripHtml(entry.title),
      link: atomLink(entry.link),
      date: toDate(entry.published, entry.updated),
      summary: stripHtml(entry.summary ?? entry.content),
      source,
    }));
  }

  if (doc?.['rdf:RDF']) {
    return asArray(doc['rdf:RDF'].item).map((item) => ({
      title: stripHtml(item.title),
      link: text(item.link),
      date: toDate(item['dc:date']),
      summary: stripHtml(item.description),
      source,
    }));
  }

  throw new Error('Unknown feed format');
}

// Google News titles end with " - Publisher"; move that into the source.
export function cleanGoogleNews(item) {
  const m = item.title.match(/^(.*) - ([^-]{2,60})$/);
  if (!m) return item;
  return { ...item, title: m[1].trim(), source: m[2].trim() };
}
