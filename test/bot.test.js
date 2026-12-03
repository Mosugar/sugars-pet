import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFeed, cleanGoogleNews, stripHtml, parseHackerNews } from '../src/parse.js';
import { selectItems, matchesKeywords, isSameStory, pickTopStory, catchUpWindow } from '../src/select.js';
import { buildMessage, shorten, sendBrief, buildWeeklyLegacy } from '../src/discord.js';
import { buildComponentsMessage, buildWeeklyMessage, countComponents, textLength, readingMinutes, IS_COMPONENTS_V2 } from '../src/components.js';
import { findOgImage, fillImages } from '../src/images.js';
import { curateWithClaude, recapWithClaude } from '../src/claude.js';
import { guessTag } from '../src/tags.js';
import { envNumber } from '../src/env.js';
import { updateHealth, brokenFeeds, healthAlert } from '../src/health.js';
import { recordWeek, lastWeek, pickWeekly } from '../src/weekly.js';
import { setLanguage } from '../src/i18n.js';
import { isPostingTime, parisOffset } from '../src/schedule.js';
import { KEYCAPS, voteOrder, shownNumbers, addVoteReactions, readVotes, updateLikes, tasteHint } from '../src/votes.js';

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

// ---- Components V2 layout ----

const v2Items = () => [
  { title: 'Top model launch', link: 'https://ex.com/top', source: 'OpenAI', category: 'ai', why: 'Cheaper and faster for agents.', date: new Date(recent), image: 'https://ex.com/top.png', hn: { url: 'https://news.ycombinator.com/item?id=7', points: 500, comments: 120 } },
  { title: 'Dev tool update', link: 'https://ex.com/dev', source: 'GitHub Blog', category: 'dev', why: 'Faster CI.', date: new Date(recent), image: 'https://ex.com/dev.png' },
  { title: 'Industry news', link: 'https://ex.com/news', source: 'The Verge', category: 'news', summary: 'A story.', date: new Date(recent) },
  { title: 'Show HN: A thing', link: 'https://ex.com/hn', source: 'Hacker News', category: 'hn', summary: 'should not show', hn: { url: 'https://news.ycombinator.com/item?id=8', points: 321, comments: 45 } },
];
const flat = (cs) => cs.flatMap((c) => [c, ...flat(c.components ?? []), ...(c.accessory ? [c.accessory] : [])]);
const allText = (msg) => flat(msg.components).filter((c) => c.type === 10).map((c) => c.content).join('\n');

test('V2 payload: cover, top story, sections, HN list and footer', () => {
  const items = v2Items();
  const msg = buildComponentsMessage(items, { headline: 'Big model day', top: items[0], date: now, sourceCount: 12 });
  assert.equal(msg.flags, IS_COMPONENTS_V2);
  assert.equal(msg.flags, 32768);
  assert.equal(msg.content, undefined);
  assert.equal(msg.embeds, undefined);

  const [cover, topCard] = msg.components;
  assert.equal(cover.accent_color, 0xf0b232);
  assert.match(cover.components[0].content, /^-# ☀️ Morning brief · Wednesday 2 December\n## Big model day\n-# 4 stories · 2 min read · Top: Top model launch$/);

  assert.match(topCard.components[0].content, /⭐ Top story\n### \[Top model launch\]\(https:\/\/ex\.com\/top\)\nCheaper and faster/);
  assert.equal(topCard.components[1].type, 12);
  assert.equal(topCard.components[1].items[0].media.url, 'https://ex.com/top.png');
  assert.match(topCard.components[2].content, /OpenAI · 🔺 500 on HN · <t:\d+:R>/);
  assert.deepEqual(topCard.components[3].components.map((b) => [b.style, b.label, b.url]), [
    [5, 'Read article', 'https://ex.com/top'],
    [5, 'HN discussion', 'https://news.ycombinator.com/item?id=7'],
  ]);

  // no AI card: the only AI story is the top story
  assert.deepEqual(msg.components.filter((c) => c.type === 17).map((c) => c.accent_color), [0xf0b232, 0xa855f7, 0x10b981, 0x3b82f6, 0xf97316]);
  const devCard = msg.components[2];
  assert.equal(devCard.components[1].type, 9);
  assert.deepEqual(devCard.components[1].accessory, { type: 11, media: { url: 'https://ex.com/dev.png' }, description: 'Dev tool update' });
  assert.match(devCard.components[1].components[0].content, /Faster CI\.\n-# GitHub Blog · <t:\d+:R>/);
  assert.equal(msg.components[3].components[1].type, 10); // no image: plain text, no thumbnail

  const hnCard = msg.components[4];
  assert.match(hnCard.components[0].content, /🔥 Trending on Hacker News\n- \[Show HN: A thing\]\(https:\/\/ex\.com\/hn\) · \[🔺 321 · 💬 45\]\(https:\/\/news\.ycombinator\.com\/item\?id=8\)$/);
  assert.doesNotMatch(allText(msg), /should not show/);

  assert.equal(msg.components.at(-1).content, "-# Sugar's Pet 🐾 · 12 sources · React 🔥 on your favorite");
  assert.match(msg.avatar_url, /^https:\/\/.+sugars-pet-avatar\.png$/);
});

test('V2 without buttons puts the links in markdown instead', () => {
  const items = v2Items();
  const msg = buildComponentsMessage(items, { top: items[0], date: now, buttons: false });
  assert.ok(!flat(msg.components).some((c) => c.type === 1 || c.type === 2));
  assert.match(msg.components[1].components.at(-1).content, /\[Read article\]\(https:\/\/ex\.com\/top\) · \[HN discussion\]\(https:\/\/news\.ycombinator\.com\/item\?id=7\)/);
});

test('V2 stays inside Discord limits with 40 long stories', () => {
  const longUrl = (i) => `https://news.google.com/rss/articles/${'X'.repeat(300)}${i}`;
  const items = Array.from({ length: 40 }, (_, i) => ({
    title: `Story ${i} `.repeat(30), link: longUrl(i), source: 'Src', summary: 'Long words here. '.repeat(40),
    why: i % 2 ? 'Why it matters, at length. '.repeat(8) : '', category: ['ai', 'dev', 'news', 'hn'][i % 4],
    date: new Date(recent), image: `https://ex.com/${i}.png`, hn: { url: `https://news.ycombinator.com/item?id=${i}`, points: i, comments: i },
  }));
  const msg = buildComponentsMessage(items, { headline: 'H'.repeat(400), top: items[0], date: now });
  assert.ok(countComponents(msg.components) <= 40, `${countComponents(msg.components)} components`);
  assert.ok(textLength(msg.components) <= 4000, `${textLength(msg.components)} chars`);
  for (const c of flat(msg.components)) {
    if (c.type === 2) assert.ok(c.label.length <= 80 && c.url.length <= 512);
    if (c.type === 9) assert.ok(c.components.length <= 3);
  }

  const shown = 1 + (allText(msg).match(/^\*\*\[/gm) ?? []).length + (allText(msg).match(/^- \[/gm) ?? []).length;
  assert.ok(shown < 40);
  assert.match(msg.components[0].components[0].content, new RegExp(`\\n-# ${shown} stories · ${readingMinutes(shown)} min read`));
});

test('reading time is about 20 seconds per story, rounded up', () => {
  assert.equal(readingMinutes(1), 1);
  assert.equal(readingMinutes(3), 1);
  assert.equal(readingMinutes(4), 2);
  assert.equal(readingMinutes(10), 4);
});

test('top story: Claude first pick, else most HN points, else newest AI item', () => {
  const ai1 = { title: 'old ai', category: 'ai', date: new Date('2026-12-01T01:00:00Z') };
  const ai2 = { title: 'new ai', category: 'ai', date: new Date('2026-12-01T05:00:00Z') };
  const hn1 = { title: 'hn small', category: 'hn', hn: { points: 200 } };
  const hn2 = { title: 'hn big', category: 'news', hn: { points: 900 } };
  assert.equal(pickTopStory([ai1, hn1, hn2], { curated: true }), ai1);
  assert.equal(pickTopStory([ai1, hn1, hn2]), hn2);
  assert.equal(pickTopStory([ai1, ai2]), ai2);
  assert.equal(pickTopStory([]), null);
});

// ---- Sending with fallback ----

function mockFetch(t, statuses) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(init.body) });
    const status = statuses[calls.length - 1];
    return { ok: status < 300, status, text: async () => 'nope', json: async () => ({}) };
  });
  return calls;
}

const sendInputs = () => {
  const items = v2Items();
  const opts = { top: items[0], date: now };
  return {
    v2: buildComponentsMessage(items, opts),
    v2Links: buildComponentsMessage(items, { ...opts, buttons: false }),
    legacy: buildMessage(items, { date: now }),
  };
};

test('sendBrief posts V2 with ?with_components=true and returns the message', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(init.body) });
    return { ok: true, status: 200, json: async () => ({ id: '42', channel_id: '7' }) };
  });
  assert.deepEqual(await sendBrief('https://discord.com/api/webhooks/1/abc', sendInputs()), { format: 'components', message: { id: '42', channel_id: '7' } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://discord.com/api/webhooks/1/abc?wait=true&with_components=true');
  assert.equal(calls[0].body.flags, 32768);
});

test('sendBrief falls back to V2 without buttons, then to embeds', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const calls = mockFetch(t, [400, 400, 204]);
  assert.equal((await sendBrief('https://discord.com/api/webhooks/1/abc', sendInputs())).format, 'embeds');
  assert.equal(calls.length, 3);
  assert.ok(flat(calls[0].body.components).some((c) => c.type === 1));
  assert.ok(!flat(calls[1].body.components).some((c) => c.type === 1));
  assert.equal(calls[2].url, 'https://discord.com/api/webhooks/1/abc?wait=true');
  assert.ok(calls[2].body.embeds.length > 0);
  assert.equal(calls[2].body.flags, undefined);
});

test('sendBrief does not fall back when the webhook itself is broken', async (t) => {
  const calls = mockFetch(t, [404]);
  await assert.rejects(sendBrief('https://discord.com/api/webhooks/1/abc', sendInputs()), /404/);
  assert.equal(calls.length, 1);
});

// ---- Images ----

const imageFeed = (inner) => `<rss xmlns:media="http://search.yahoo.com/mrss/" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><item><title>T</title><link>https://ex.com/t</link>${inner}</item></channel></rss>`;

test('images come from media:content, media:thumbnail, enclosure or the first <img>', () => {
  const img = (inner) => parseFeed(imageFeed(inner), 'S')[0].image;
  assert.equal(img('<media:content url="https://ex.com/m.jpg" medium="image"/>'), 'https://ex.com/m.jpg');
  assert.equal(img('<media:content url="https://ex.com/v.mp4" type="video/mp4"/><media:thumbnail url="https://ex.com/th.jpg"/>'), 'https://ex.com/th.jpg');
  assert.equal(img('<enclosure url="https://ex.com/e.webp" type="image/webp" length="0"/>'), 'https://ex.com/e.webp');
  assert.equal(
    img('<content:encoded><![CDATA[<img src="https://ex.com/pixel.gif" width="1" height="1"><p>x</p><img src="https://ex.com/a.jpg?quality=90&#038;w=1">]]></content:encoded>'),
    'https://ex.com/a.jpg?quality=90&w=1',
  );
  assert.equal(img('<media:content url="http://ex.com/insecure.jpg" medium="image"/>'), undefined);
  assert.equal(img(''), undefined);

  const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>A</title><link href="https://ex.com/a"/><link rel="enclosure" type="image/png" href="https://ex.com/a.png"/></entry></feed>`;
  assert.equal(parseFeed(atom, 'S')[0].image, 'https://ex.com/a.png');
});

test('og:image is found in any attribute order, resolved, and must be https', () => {
  assert.equal(findOgImage('<meta content="https://ex.com/og.png" property="og:image">', 'https://ex.com/p'), 'https://ex.com/og.png');
  assert.equal(findOgImage('<meta property="og:image" content="/img/og.png?a=1&amp;b=2" />', 'https://ex.com/p'), 'https://ex.com/img/og.png?a=1&b=2');
  assert.equal(findOgImage('<meta name="twitter:image" content="https://ex.com/tw.png">', 'https://ex.com/p'), 'https://ex.com/tw.png');
  assert.equal(findOgImage('<meta property="og:image" content="http://ex.com/og.png">', 'https://ex.com/p'), null);
  assert.equal(findOgImage('<p>no meta</p>', 'https://ex.com/p'), null);
});

test('fillImages: top story first, at most 5 fetches, never throws', async (t) => {
  const fetched = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    fetched.push(url);
    if (url.includes('broken')) throw new Error('network down');
    return { ok: true, url, headers: new Headers({ 'content-type': 'text/html' }), text: async () => `<meta property="og:image" content="${url}.png">` };
  });
  const items = [
    { link: 'https://ex.com/has', image: 'https://ex.com/has.png', category: 'ai' },
    { link: 'https://news.google.com/rss/articles/x', category: 'ai' },
    { link: 'https://ex.com/broken', category: 'ai' },
    ...Array.from({ length: 6 }, (_, i) => ({ link: `https://ex.com/${i}`, category: 'dev' })),
    { link: 'https://ex.com/hn-only', category: 'hn' },
    { link: 'https://ex.com/top', category: 'news' },
  ];
  const top = items.at(-1);
  await fillImages(items, { top });
  assert.equal(fetched.length, 5);
  assert.equal(fetched[0], 'https://ex.com/top');
  assert.ok(!fetched.some((u) => u.includes('google') || u.includes('hn-only') || u.endsWith('/has')));
  assert.equal(top.image, 'https://ex.com/top.png');
  assert.equal(items[2].image, undefined);
  assert.equal(items[3].image, 'https://ex.com/0.png');
});

test('Google News summaries that only repeat the title are dropped', () => {
  const it = cleanGoogleNews({ title: 'Claude update - The Verge', summary: 'Claude update The Verge', source: 'G' });
  assert.equal(it.summary, '');
});

test('Claude answers through the tool: tags, TL;DR and a try-it tip on a picked story', async (t) => {
  const bodies = [];
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    return {
      ok: true,
      json: async () => ({
        content: [{
          type: 'tool_use',
          name: 'publish_brief',
          input: {
            headline: 'H',
            tldr: ['one', 'two', 'three', 'four'],
            picks: [{ id: 1, why: 'b', tag: 'tool' }, { id: 0, why: 'a', tag: 'made-up' }],
            try_it: { id: 1, tip: 'npm i it' },
          },
        }],
      }),
    };
  });
  const items = [
    { title: 'A', link: 'https://ex.com/a', source: 'S', category: 'ai', summary: '', date: new Date(Date.now() - 3 * 3600e3) },
    { title: 'B', link: 'https://ex.com/b', source: 'S', category: 'dev', summary: '', hn: { points: 9, comments: 4 } },
  ];
  const res = await curateWithClaude(items, { apiKey: 'test' });
  assert.equal(bodies[0].tool_choice.name, 'publish_brief');
  assert.deepEqual(JSON.parse(bodies[0].messages[0].content.split('\n')[1]).map((i) => [i.hours_ago, i.hn_comments]), [[3, undefined], [undefined, 4]]);
  assert.deepEqual(res.items.map((i) => [i.title, i.tag]), [['B', 'tool'], ['A', undefined]]);
  assert.deepEqual(res.tldr, ['one', 'two', 'three']);
  assert.equal(res.tryIt.item, res.items[0]);
  assert.equal(res.tryIt.tip, 'npm i it');
});

test('a try-it tip pointing at a story Claude did not pick is dropped', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => ({
    ok: true,
    json: async () => ({ content: [{ type: 'tool_use', input: { headline: 'H', tldr: [], picks: [{ id: 0, why: 'a', tag: 'model' }], try_it: { id: 1, tip: 'x' } } }] }),
  }));
  const items = [
    { title: 'A', link: 'https://ex.com/a', source: 'S', category: 'ai', summary: '' },
    { title: 'B', link: 'https://ex.com/b', source: 'S', category: 'ai', summary: '' },
  ];
  const res = await curateWithClaude(items, { apiKey: 'test' });
  assert.equal(res.tryIt, null);
});

test('V2 shows tags, the TL;DR, the try-it card and the curation footer', () => {
  const items = v2Items().map((i, n) => ({ ...i, tag: ['model', 'tool', 'security', 'launch'][n] }));
  const msg = buildComponentsMessage(items, {
    headline: 'H', tldr: ['First thing', 'Second thing'], tryIt: { item: items[1], tip: 'Run npx it.' },
    top: items[0], date: now, sourceCount: 11, sourceTotal: 12, curated: true,
  });
  const cover = msg.components[0].components[0].content;
  assert.match(cover, /-# \d+ stories · \d+ min read\n\*\*In 30 seconds\*\*\n- First thing\n- Second thing$/);
  assert.doesNotMatch(cover, /Top:/);
  assert.match(msg.components[1].components[2].content, /^-# 🤖 Model · OpenAI · 🔺 500 on HN/);
  const tryCard = msg.components[2];
  assert.equal(tryCard.accent_color, 0x22c55e);
  assert.match(tryCard.components[0].content, /^### 🎓 Try it today\nRun npx it\.\n-# From: \[Dev tool update\]\(https:\/\/ex\.com\/dev\)$/);
  assert.match(allText(msg), /🧰 Tool · GitHub Blog/);
  assert.equal(msg.components.at(-1).content, "-# Sugar's Pet 🐾 · 11/12 sources · Curated by Claude · React 🔥 on your favorite");
});

test('guessTag reads the title only', () => {
  assert.equal(guessTag({ title: 'Critical vulnerability in OpenSSH', summary: 'A new model' }), 'security');
  assert.equal(guessTag({ title: 'Introducing Gemini 3', summary: '' }), 'model');
  assert.equal(guessTag({ title: 'Acme raises $40M', summary: '' }), 'business');
  assert.equal(guessTag({ title: 'Weekend thoughts', summary: 'We released v2.1 of the CLI' }), undefined);
  assert.equal(guessTag({ title: 'Weekend thoughts', summary: '' }), undefined);
});

test('catch-up window covers missed runs, capped at a week', () => {
  const now = Date.parse('2026-12-03T06:17:00Z');
  assert.equal(catchUpWindow(30, undefined, now), 30);
  assert.equal(catchUpWindow(30, '2026-12-02T06:17:00Z', now), 30);
  assert.equal(catchUpWindow(30, '2026-11-30T06:17:00Z', now), 73);
  assert.equal(catchUpWindow(30, '2026-10-01T00:00:00Z', now), 168);
  assert.equal(catchUpWindow(30, 'garbage', now), 30);
});

test('feed health: failures are remembered until the feed works again', () => {
  const t0 = new Date('2026-12-01T06:17:00Z');
  const t1 = new Date('2026-12-02T06:17:00Z');
  const t2 = new Date('2026-12-03T06:17:00Z');
  let h = updateHealth({}, [{ name: 'A', ok: true }, { name: 'B', ok: false }], t0);
  assert.deepEqual(h, { A: { lastOk: t0.toISOString() }, B: { failingSince: t0.toISOString() } });
  h = updateHealth(h, [{ name: 'A', ok: false }, { name: 'B', ok: false }], t1);
  assert.deepEqual(h.A, { lastOk: t0.toISOString(), failingSince: t1.toISOString() });
  assert.equal(h.B.failingSince, t0.toISOString());

  // B has failed for 48 h, A for 24 h: only B counts as down
  assert.deepEqual(brokenFeeds(h, t2).map((b) => b.name), ['B']);
  assert.match(healthAlert(brokenFeeds(h, t2)), /^⚠ Feed down: B \(since <t:\d+:R>\)$/);
  assert.equal(healthAlert([]), '');

  h = updateHealth(h, [{ name: 'A', ok: true }, { name: 'B', ok: true }], t2);
  assert.deepEqual(brokenFeeds(h, t2), []);
});

test('V2 footer carries the feed alert when there is one', () => {
  const items = v2Items();
  const msg = buildComponentsMessage(items, { top: items[0], date: now, sourceCount: 11, sourceTotal: 12, alert: '⚠ Feed down: OpenAI' });
  assert.match(msg.components.at(-1).content, /\n-# ⚠ Feed down: OpenAI$/);
});

test('feed alert names at most 4 feeds', () => {
  const since = new Date('2026-12-01T00:00:00Z');
  const broken = ['A', 'B', 'C', 'D', 'E', 'F'].map((name) => ({ name, since }));
  assert.match(healthAlert(broken), /^⚠ Feeds down: A .*, D \(since <t:\d+:R>\) and 2 more$/);
});

test('week log keeps 8 days, dedupes links and stores only what the recap needs', () => {
  const day = (n) => new Date(Date.parse('2026-12-01T06:17:00Z') + n * 24 * 3600e3);
  let log = recordWeek([], [{ title: 'Old', link: 'https://ex.com/old', source: 'S', summary: 'x', image: 'i' }], day(0));
  assert.deepEqual(log, [{ title: 'Old', link: 'https://ex.com/old', source: 'S', postedAt: day(0).toISOString() }]);
  log = recordWeek(log, [{ title: 'A', link: 'https://ex.com/a', source: 'S', tag: 'tool', why: 'w', hn: { points: 9 } }], day(2));
  assert.deepEqual(log[1], { title: 'A', link: 'https://ex.com/a', source: 'S', tag: 'tool', why: 'w', points: 9, postedAt: day(2).toISOString() });
  log = recordWeek(log, [{ title: 'A again', link: 'https://ex.com/a', source: 'S' }], day(9));
  assert.deepEqual(log.map((e) => e.title), ['A again']);
  assert.deepEqual(lastWeek(log, day(17)), []);
});

test('weekly fallback: most HN points first, one per tag before repeats', () => {
  const e = (title, tag, points) => ({ title, link: `https://ex.com/${title}`, source: 'S', tag, points });
  const picks = pickWeekly([e('a', 'model', 10), e('b', 'model', 900), e('c', 'tool'), e('d', 'security', 50), e('f', 'tool', 5)], 4);
  assert.deepEqual(picks.map((p) => p.title), ['b', 'd', 'f', 'a']);
});

test('Claude recap keeps valid, unique picks and falls back to the daily note', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => ({
    ok: true,
    json: async () => ({ content: [{ type: 'tool_use', input: { theme: 'Agents everywhere', picks: [{ id: 1, why: '' }, { id: 1, why: 'x' }, { id: 7, why: 'y' }, { id: 0, why: 'Big.' }] } }] }),
  }));
  const entries = [
    { title: 'A', link: 'https://ex.com/a', source: 'S' },
    { title: 'B', link: 'https://ex.com/b', source: 'S', why: 'daily note' },
  ];
  const res = await recapWithClaude(entries, { apiKey: 'test' });
  assert.equal(res.theme, 'Agents everywhere');
  assert.deepEqual(res.items.map((i) => [i.title, i.why]), [['B', 'daily note'], ['A', 'Big.']]);
});

test('weekly message: cover with the date range, medals, then numbers', () => {
  const items = ['A', 'B', 'C', 'D'].map((t, n) => ({ title: t, link: `https://ex.com/${t}`, source: 'S', tag: 'tool', why: `why ${t}`, ...(n === 0 && { points: 99 }) }));
  const msg = buildWeeklyMessage(items, { theme: 'Agents everywhere', date: new Date('2026-12-06T17:00:00Z') });
  assert.equal(msg.flags, IS_COMPONENTS_V2);
  assert.equal(msg.components[0].components[0].content, '-# 🗓️ Week in review · 30 November – 6 December\n## Agents everywhere\n-# 4 stories worth remembering');
  const list = msg.components[1].components;
  assert.match(list[0].content, /^🥇 \*\*\[A\]\(https:\/\/ex\.com\/A\)\*\*\nwhy A\n-# 🧰 Tool · S · 🔺 99 on HN$/);
  assert.match(list[3].content, /^\*\*4\.\*\* \*\*\[D\]/);
  assert.equal(list[4].components[0].url, 'https://ex.com/A');
  assert.ok(!buildWeeklyMessage(items, { buttons: false }).components[1].components.some((c) => c.type === 1));
  assert.ok(buildWeeklyLegacy(items, { theme: 'T' }).content.length <= 2000);
});

test('sendBrief opens a thread when the webhook belongs to a Forum channel', async (t) => {
  t.mock.method(console, 'log', () => {});
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    const ok = Boolean(body.thread_name);
    const text = JSON.stringify({ message: 'Webhooks posted to forum channels must have a thread_name or thread_id', code: 220001 });
    return { ok, status: ok ? 204 : 400, text: async () => text, json: async () => ({}) };
  });
  const { format } = await sendBrief('https://discord.com/api/webhooks/1/abc', sendInputs(), { threadName: `☀️ Thu 3 Dec · ${'Long headline '.repeat(10)}` });
  assert.equal(format, 'components in a new thread');
  assert.equal(calls.length, 2); // no pointless layout fallbacks in between
  assert.equal(calls[0].thread_name, undefined);
  assert.ok(calls[1].thread_name.startsWith('☀️ Thu 3 Dec · Long headline') && calls[1].thread_name.length <= 100);
});

test('sendBrief without a thread name does not retry a Forum rejection', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => ({ ok: false, status: 400, text: async () => '{"code": 220001, "message": "needs thread_name"}' }));
  await assert.rejects(sendBrief('https://discord.com/api/webhooks/1/abc', sendInputs()), /220001/);
});

test('BRIEF_LANG=fr translates the layout and asks Claude to write in French', async (t) => {
  t.after(() => setLanguage('en'));
  setLanguage('fr');
  const items = v2Items().map((i) => ({ ...i, tag: 'tool' }));
  const msg = buildComponentsMessage(items, { tldr: ['Un', 'Deux'], tryIt: { item: items[1], tip: 'Essayez.' }, top: items[0], date: now, sourceCount: 12, curated: true });
  const all = allText(msg);
  assert.match(all, /^-# ☀️ Le brief du matin · mercredi 2 décembre\n## Aujourd'hui dans l'IA et le dev\n-# 4 articles · 2 min de lecture\n\*\*En 30 secondes\*\*/);
  assert.match(all, /⭐ À la une/);
  assert.match(all, /🧰 Outil · OpenAI · 🔺 500 sur HN/);
  assert.match(all, /### 🛠️ Dev & outils/);
  assert.match(all, /### 🎓 À tester aujourd'hui\nEssayez\.\n-# Source: /);
  assert.match(all, /Sélection par Claude · Réagissez 🔥/);
  assert.equal(flat(msg.components).find((c) => c.type === 2).label, "Lire l'article");
  assert.match(buildMessage(items, { date: now }).content, /Brief IA & dev — mercredi 2 décembre/);

  const bodies = [];
  t.mock.method(globalThis, 'fetch', async (_u, init) => {
    bodies.push(JSON.parse(init.body));
    return { ok: true, json: async () => ({ content: [{ type: 'tool_use', input: { headline: 'H', tldr: [], picks: [] } }] }) };
  });
  await curateWithClaude([{ title: 'A', link: 'https://ex.com/a', source: 'S', summary: '' }], { apiKey: 'k' });
  assert.match(bodies[0].messages[0].content, /Write the headline, tldr, every why and the tip in French\./);
});

test('unknown BRIEF_LANG falls back to English with a warning', (t) => {
  t.after(() => setLanguage('en'));
  const warn = t.mock.method(console, 'warn', () => {});
  setLanguage('xx');
  assert.equal(warn.mock.callCount(), 1);
  assert.match(buildComponentsMessage(v2Items(), { date: now }).components[0].components[0].content, /Morning brief/);
});

test('daylight saving: exactly one daily cron posts, even when GitHub starts it late', () => {
  const winter = new Date('2026-12-03T06:40:00Z');
  const summer = new Date('2026-07-03T05:55:00Z');
  assert.equal(parisOffset(winter), 1);
  assert.equal(parisOffset(summer), 2);
  assert.deepEqual([isPostingTime('17 5 * * *', winter), isPostingTime('17 6 * * *', winter)], [false, true]);
  assert.deepEqual([isPostingTime('17 5 * * *', summer), isPostingTime('17 6 * * *', summer)], [true, false]);
  // late start: the 06:17 winter run only begins at 07:30 UTC, it still posts
  assert.equal(isPostingTime('17 6 * * *', new Date('2026-12-03T07:30:00Z')), true);
  // DST switch day (29 March 2026, clocks change at 01:00 UTC)
  assert.equal(isPostingTime('17 5 * * *', new Date('2026-03-29T05:17:00Z')), true);
  // manual runs and the weekly cron are never filtered
  assert.equal(isPostingTime('', winter), true);
  assert.equal(isPostingTime(undefined, winter), true);
  assert.equal(isPostingTime('0 17 * * 0', winter), true);
});

test('votes: stories are numbered in reading order and the footer asks for a number', () => {
  const items = v2Items();
  const order = voteOrder([items[3], items[2], items[1], items[0]], items[0]);
  assert.deepEqual(order.map((i) => i.title), ['Top model launch', 'Dev tool update', 'Industry news', 'Show HN: A thing']);
  const numbers = new Map(order.map((item, i) => [item, i + 1]));
  const msg = buildComponentsMessage(items, { top: items[0], date: now, numbers });
  const all = allText(msg);
  assert.match(all, /### 1️⃣ \[Top model launch\]/);
  assert.match(all, /^2️⃣ \*\*\[Dev tool update\]/m);
  assert.match(all, /^- 4️⃣ \[Show HN: A thing\]/m);
  assert.match(msg.components.at(-1).content, /Vote with your favorite's number$/);
  assert.doesNotMatch(allText(buildComponentsMessage(items, { top: items[0], date: now })), /1️⃣/);
  assert.deepEqual(shownNumbers(numbers, msg), [1, 2, 3, 4]);
  assert.deepEqual(shownNumbers(numbers, { components: [{ type: 10, content: '1️⃣ only' }] }), [1]);
  assert.equal(voteOrder(Array.from({ length: 14 }, (_, i) => ({ category: 'ai', title: `${i}` })), null).length, 10);
});

test('votes: the bot adds the number reactions, then reads them back without its own', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([init.method, String(url), init.headers.authorization]);
    if (init.method === 'PUT') return { ok: true, status: 204 };
    return {
      ok: true,
      status: 200,
      json: async () => ({ reactions: [{ emoji: { name: '1️⃣' }, count: 4, me: true }, { emoji: { name: '🔥' }, count: 9 }, { emoji: { name: '3️⃣' }, count: 1, me: false }] }),
    };
  });
  await addVoteReactions('tok', { channel_id: '7', id: '42' }, [1, 2, 3], { delayMs: 0 });
  assert.deepEqual(calls.map((c) => c[0]), ['PUT', 'PUT', 'PUT']);
  assert.equal(calls[1][1], `https://discord.com/api/v10/channels/7/messages/42/reactions/${encodeURIComponent('2️⃣')}/@me`);
  assert.equal(calls[0][2], 'Bot tok');
  assert.deepEqual(await readVotes('tok', { channelId: '7', messageId: '42' }), { '1️⃣': 3, '3️⃣': 1 });
});

test('votes: scores fade by 20% a day and turn into a hint for Claude', () => {
  const stories = [{ n: 1, tag: 'security', source: 'Cloudflare' }, { n: 2, source: 'Simon Willison' }, { n: 3, tag: 'tool', source: 'GitHub Blog' }];
  let likes = updateLikes(undefined, stories, { [KEYCAPS[0]]: 3, [KEYCAPS[1]]: 1 });
  assert.deepEqual(likes, { tags: { security: 3 }, sources: { Cloudflare: 3, 'Simon Willison': 1 } });
  likes = updateLikes(likes, stories, { [KEYCAPS[2]]: 2 });
  assert.deepEqual(likes, { tags: { security: 2.4, tool: 2 }, sources: { Cloudflare: 2.4, 'Simon Willison': 0.8, 'GitHub Blog': 2 } });
  assert.match(tasteHint(likes), /topics: security, tool; sources: Cloudflare, GitHub Blog, Simon Willison\. .*never drop an important story/);
  assert.equal(tasteHint(undefined), '');
  assert.deepEqual(updateLikes({ tags: { old: 0.1 }, sources: {} }, [], {}), { tags: {}, sources: {} });
});

test('topic briefs keep only stories with every word of the topic', () => {
  const feed = { name: 'F', category: 'dev', maxItems: 5 };
  const date = new Date(recent);
  const items = [
    { title: 'Rust 2.0 ships a new compiler', link: 'https://ex.com/1', summary: '', date },
    { title: 'Trust and safety at scale', link: 'https://ex.com/2', summary: '', date },
    { title: 'Go 1.30', link: 'https://ex.com/3', summary: 'Faster than Rust, with a new compiler', date },
    { title: 'Rust in the kernel', link: 'https://ex.com/4', summary: '', date },
    { title: 'Node.js 26 is out', link: 'https://ex.com/5', summary: '', date },
  ];
  const pick = (topic) => selectItems([{ feed, items }], { seen: [], now, topic }).map((i) => i.link.slice(-1));
  assert.deepEqual(pick('rust'), ['1', '3', '4']);
  assert.deepEqual(pick('Rust  compiler'), ['1', '3']);
  assert.deepEqual(pick('node.js'), ['5']);
  assert.equal(pick('').length, 5);
});

test('sendBrief with only a plain message still opens a thread in a Forum channel', async (t) => {
  t.mock.method(console, 'log', () => {});
  const bodies = [];
  t.mock.method(globalThis, 'fetch', async (_u, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    return body.thread_name
      ? { ok: true, status: 200, json: async () => ({ id: '1' }) }
      : { ok: false, status: 400, text: async () => '{"code": 220001}' };
  });
  const { format } = await sendBrief('https://discord.com/api/webhooks/1/abc', { legacy: { content: 'hi' } }, { threadName: '🔎 rust' });
  assert.equal(format, 'embeds in a new thread');
  assert.deepEqual(bodies.map((b) => b.thread_name), [undefined, '🔎 rust']);
});
