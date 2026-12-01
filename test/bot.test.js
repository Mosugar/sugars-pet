import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFeed, cleanGoogleNews, stripHtml } from '../src/parse.js';
import { selectItems, matchesKeywords } from '../src/select.js';
import { buildMessage } from '../src/discord.js';
import { curateWithClaude } from '../src/claude.js';
import { envNumber } from '../src/env.js';

const now = new Date('2026-12-02T06:00:00Z');
const recent = 'Tue, 01 Dec 2026 20:00:00 GMT';
const old = 'Mon, 23 Nov 2026 10:00:00 GMT';

const RSS = `<?xml version="1.0"?><rss version="2.0"><channel><title>X</title>
<item><title><![CDATA[New model <b>released</b>]]></title><link>https://ex.com/a?utm_source=rss</link><pubDate>${recent}</pubDate><description>&lt;p&gt;Faster &amp; cheaper&lt;/p&gt;</description></item>
<item><title>Old post</title><link>https://ex.com/old</link><pubDate>${old}</pubDate></item>
</channel></rss>`;

const ATOM = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Y</title>
<entry><title type="html">Atom entry</title><link rel="alternate" href="https://ex.com/b"/><link rel="self" href="https://ex.com/b.xml"/><published>2026-12-01T21:00:00Z</published><summary>Hello</summary></entry>
</feed>`;

test('parses RSS with CDATA and HTML entities', () => {
  const items = parseFeed(RSS, 'Src');
  assert.equal(items.length, 2);
  assert.equal(items[0].title, 'New model released');
  assert.equal(items[0].summary, 'Faster & cheaper');
  assert.ok(items[0].date instanceof Date);
});

test('parses Atom and picks the alternate link', () => {
  const [item] = parseFeed(ATOM, 'Src');
  assert.equal(item.link, 'https://ex.com/b');
  assert.equal(item.title, 'Atom entry');
});

test('Google News titles move the publisher into the source', () => {
  const it = cleanGoogleNews({ title: 'Anthropic ships Claude update - The Verge', source: 'G' });
  assert.equal(it.title, 'Anthropic ships Claude update');
  assert.equal(it.source, 'The Verge');
});

test('keyword filter matches whole short words only', () => {
  assert.ok(matchesKeywords({ title: 'New AI agent for code', summary: '' }));
  assert.ok(!matchesKeywords({ title: 'He said hello', summary: '' }));
});

test('selection drops old, seen and duplicate items and respects maxItems', () => {
  const feed = { name: 'Src', category: 'ai', maxItems: 5 };
  const items = parseFeed(RSS, 'Src');
  const fr = [{ feed, items }, { feed: { ...feed, name: 'Dup' }, items }];
  let picked = selectItems(fr, { seen: [], now });
  assert.equal(picked.length, 1);
  assert.equal(picked[0].key, 'https://ex.com/a');
  picked = selectItems(fr, { seen: ['https://ex.com/a'], now });
  assert.equal(picked.length, 0);
});

test('builds a Discord payload inside the limits', () => {
  const items = Array.from({ length: 40 }, (_, i) => ({
    title: `Story ${i} `.repeat(20), link: `https://ex.com/${i}`, source: 'Src', summary: 'x'.repeat(500),
    category: ['ai', 'dev', 'news', 'hn'][i % 4],
  }));
  const msg = buildMessage(items, { headline: 'Big day', date: now });
  assert.equal(msg.username, "Sugar's Pet");
  assert.ok(msg.embeds.length <= 10);
  for (const e of msg.embeds) assert.ok(e.description.length <= 4096);
  assert.match(msg.content, /AI & dev brief/);

  const total = msg.content.length
    + msg.embeds.reduce((n, e) => n + e.title.length + e.description.length + (e.footer?.text.length ?? 0), 0);
  assert.ok(total <= 6000, `total ${total} > 6000`);

  const shown = msg.embeds.reduce((n, e) => n + (e.description.match(/\*\*\[/g) ?? []).length, 0);
  assert.ok(shown > 0 && shown < 40);
  assert.equal(msg.embeds.at(-1).footer.text, `Sugar's Pet 🐾 · ${shown} stories`);
});

test('URLs with parentheses keep the markdown link intact', () => {
  const msg = buildMessage(
    [{ title: 'Rust', link: 'https://en.wikipedia.org/wiki/Rust_(programming_language)', source: 'W', summary: '', category: 'dev' }],
    { date: now },
  );
  assert.match(msg.embeds[0].description, /\(https:\/\/en\.wikipedia\.org\/wiki\/Rust_%28programming_language%29\)/);
});

test('duplicate picks from Claude are removed', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({
      content: [{ text: JSON.stringify({ headline: 'H', picks: [{ id: 0, why: 'a' }, { id: 0, why: 'b' }, { id: 1, why: 'c' }] }) }],
    }),
  });
  try {
    const items = [
      { title: 'A', link: 'https://ex.com/a', source: 'S', category: 'ai', summary: '' },
      { title: 'B', link: 'https://ex.com/b', source: 'S', category: 'ai', summary: '' },
    ];
    const res = await curateWithClaude(items, { apiKey: 'test' });
    assert.deepEqual(res.items.map((i) => [i.title, i.why]), [['A', 'a'], ['B', 'c']]);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('"go" as a plain word no longer passes the keyword filter', () => {
  assert.ok(!matchesKeywords({ title: "Let's go to the park", summary: '' }));
});

test('stripHtml decodes entities once, including hex and emoji', () => {
  assert.equal(stripHtml('&amp;lt;'), '&lt;');
  assert.equal(stripHtml('it&#x2019;s'), 'it’s');
  assert.equal(stripHtml('launch &#128640;'), 'launch 🚀');
});

test('invalid WINDOW_HOURS falls back to the default', (t) => {
  t.mock.method(console, 'warn', () => {});
  const prev = process.env.WINDOW_HOURS;
  process.env.WINDOW_HOURS = 'abc';
  try {
    assert.equal(envNumber('WINDOW_HOURS', 30, { min: 1, max: 168 }), 30);
    assert.equal(console.warn.mock.callCount(), 1);
  } finally {
    if (prev === undefined) delete process.env.WINDOW_HOURS;
    else process.env.WINDOW_HOURS = prev;
  }
});
