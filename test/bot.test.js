import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFeed, cleanGoogleNews, stripHtml, parseHackerNews } from '../src/parse.js';
import { selectItems, matchesKeywords, isSameStory } from '../src/select.js';
import { buildMessage, shorten } from '../src/discord.js';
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

const HN_RSS = `<?xml version="1.0"?><rss version="2.0"><channel><title>HN</title>
<item><title>Low points story</title><description><![CDATA[
<p>Article URL: <a href="https://ex.com/low">https://ex.com/low</a></p>
<p>Comments URL: <a href="https://news.ycombinator.com/item?id=1">https://news.ycombinator.com/item?id=1</a></p>
<p>Points: 153</p>
<p># Comments: 53</p>
]]></description><pubDate>${recent}</pubDate><link>https://ex.com/low</link></item>
<item><title>Ask HN: High points question</title><description><![CDATA[
<p>What tools do you use?</p>
<hr>
<p>Comments URL: <a href="https://news.ycombinator.com/item?id=2">https://news.ycombinator.com/item?id=2</a></p>
<p>Points: 709</p>
<p># Comments: 313</p>
]]></description><pubDate>${recent}</pubDate><link>https://news.ycombinator.com/item?id=2</link></item>
</channel></rss>`;

const hnFeed = { name: 'Hacker News', category: 'hn', maxItems: 4, sort: 'points' };
const newsFeed = { name: 'The Verge', category: 'news', maxItems: 2 };
const hnItems = () => parseFeed(HN_RSS, 'Hacker News').map(parseHackerNews);

test('Hacker News descriptions become points, comments and a discussion link', () => {
  const [link, ask] = hnItems();
  assert.deepEqual(link.hn, { url: 'https://news.ycombinator.com/item?id=1', points: 153, comments: 53 });
  assert.equal(link.link, 'https://ex.com/low');
  assert.equal(link.summary, '');
  assert.equal(ask.summary, 'What tools do you use?');

  const msg = buildMessage([{ ...link, category: 'hn' }], { date: now });
  const desc = msg.embeds[0].description;
  assert.match(desc, /🔺 153 points · 53 comments · \[discussion\]\(https:\/\/news\.ycombinator\.com\/item\?id=1\)/);
  assert.doesNotMatch(desc, /Article URL|Comments URL/);
});

test('Hacker News items are sorted by points', () => {
  const picked = selectItems([{ feed: hnFeed, items: hnItems() }], { seen: [], now });
  assert.deepEqual(picked.map((i) => i.hn.points), [709, 153]);
});

test('same article URL on HN and another source keeps the other source with HN points', () => {
  const verge = { title: 'A low points story, reported', link: 'https://ex.com/low?utm_source=rss', date: new Date(recent), summary: '', source: 'The Verge' };
  const picked = selectItems([{ feed: hnFeed, items: hnItems() }, { feed: newsFeed, items: [verge] }], { seen: [], now });
  const story = picked.find((i) => i.key === 'https://ex.com/low');
  assert.equal(picked.filter((i) => i.key === 'https://ex.com/low').length, 1);
  assert.equal(story.source, 'The Verge');
  assert.equal(story.category, 'news');
  assert.equal(story.hn.points, 153);
});

test('similar titles are merged and the dropped link is remembered', () => {
  const hn = { title: 'ty 1.0', link: 'https://github.com/astral-sh/ty', date: new Date(recent), summary: '', source: 'Hacker News', hn: { url: 'https://news.ycombinator.com/item?id=3', points: 420, comments: 99 } };
  const blog = { title: 'Ty 1.0: Fast Python type checker', link: 'https://astral.sh/blog/ty-1', date: new Date(recent), summary: '', source: 'Astral' };
  const picked = selectItems([{ feed: hnFeed, items: [hn] }, { feed: { ...newsFeed, name: 'Astral' }, items: [blog] }], { seen: [], now });
  assert.equal(picked.length, 1);
  assert.equal(picked[0].source, 'Astral');
  assert.equal(picked[0].hn.points, 420);
  assert.deepEqual(picked[0].aliases, ['https://github.com/astral-sh/ty']);
});

test('different stories with a shared word are not merged', () => {
  assert.ok(!isSameStory({ key: 'a', title: 'GPT-5 released' }, { key: 'b', title: 'GPT-5 pricing changes' }));
  assert.ok(!isSameStory({ key: 'a', title: 'OpenAI' }, { key: 'b', title: 'OpenAI ships agents' }));
});

test('WordPress "appeared first on" boilerplate is removed', () => {
  const rss = `<rss><channel><item><title>T</title><link>https://ex.com/t</link><description>Big launch today. The post Big launch appeared first on TechCrunch.</description></item></channel></rss>`;
  assert.equal(parseFeed(rss, 'TC')[0].summary, 'Big launch today.');
});

test('summaries are cut at a sentence end, or at a whole word', () => {
  const sentences = 'First sentence is here. Second sentence goes on and on and on.';
  assert.equal(shorten(sentences, 40, { sentence: true }), 'First sentence is here.');
  const words = 'one two three four five six seven eight nine ten';
  const out = shorten(words, 20, { sentence: true });
  assert.equal(out, 'one two three four…');
  assert.ok(out.length <= 20);
  assert.equal(shorten('short', 20), 'short');
});

test('HN bodies that are only links are dropped', () => {
  const item = parseHackerNews({
    title: 'Amazon Ergo', link: 'https://ex.com/ergo', source: 'HN',
    summary: 'https://techcrunch.com/2026/12/01/amazon-releases-... https://huggingface.co/x, https://huggingface.co/y Comments URL: https://news.ycombinator.com/item?id=9 Points: 709 # Comments: 313',
  });
  assert.equal(item.summary, '');
  assert.equal(item.hn.points, 709);
});
