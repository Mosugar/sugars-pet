// Optional: if ANTHROPIC_API_KEY is set, Claude picks the most useful stories
// for a developer audience and writes a short "why it matters" for each.
// Without a key the bot still works and uses the feed summaries instead.

const MODEL = process.env.CLAUDE_MODEL || 'claude-haiku-5-5';

const SYSTEM = `You curate a daily AI & software-dev news brief for a Discord server of young developers and students (full stack: JS/TS, React, Java/Spring, PHP/Laravel, mobile).
Pick what is genuinely useful or important: new models and tools they can use, big launches, practical dev changes, security issues, notable open-source releases. Skip fluff, funding gossip and duplicates.
For each pick write ONE short sentence (max 22 words) on why it matters to a developer, in plain English, no hype, no emojis.
Also write a one-sentence "headline" summarising the day.
Answer with JSON only: {"headline": "...", "picks": [{"id": <number>, "why": "..."}]}`;

export async function curateWithClaude(items, { apiKey = process.env.ANTHROPIC_API_KEY, maxPicks = 10 } = {}) {
  if (!apiKey || items.length === 0) return null;

  const list = items.map((i, id) => ({
    id,
    source: i.source,
    section: i.category,
    title: i.title,
    summary: i.summary.slice(0, 280),
    ...(i.hn && { hn_points: i.hn.points }),
  }));

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 1500,
      system: SYSTEM,
      messages: [
        {
          role: 'user',
          content: `Pick at most ${maxPicks} stories from this list, best first:\n${JSON.stringify(list)}`,
        },
      ],
    }),
    signal: AbortSignal.timeout(60_000),
  });

  if (!res.ok) throw new Error(`Claude API ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  const raw = data.content?.map((c) => c.text ?? '').join('') ?? '';
  const json = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));

  const usedIds = new Set();
  const picks = (json.picks ?? [])
    .filter((p) => {
      if (!Number.isInteger(p.id) || !items[p.id] || usedIds.has(p.id)) return false;
      usedIds.add(p.id);
      return true;
    })
    .slice(0, maxPicks)
    .map((p) => ({ ...items[p.id], why: String(p.why ?? '').trim() }));

  return { headline: String(json.headline ?? '').trim(), items: picks };
}
