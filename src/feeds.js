// Sources Sugar's Pet reads every morning.
// category -> which section of the brief the item lands in
// maxItems -> how many items this feed may contribute per brief
// filter   -> true = only keep items whose title/summary match KEYWORDS
// sort     -> 'points' = rank by Hacker News points instead of date

import { t } from './i18n.js';

// `title` is read at render time so it follows BRIEF_LANG.
const section = (key, emoji, color) => ({
  color,
  get title() {
    return `${emoji} ${t().sections[key]}`;
  },
});

export const CATEGORIES = {
  ai: section('ai', '🧠', 0x8b5cf6),
  dev: section('dev', '🛠️', 0x10b981),
  news: section('news', '📰', 0x3b82f6),
  hn: section('hn', '🔥', 0xf97316),
};

export const FEEDS = [
  // AI labs
  { name: 'OpenAI', url: 'https://openai.com/news/rss.xml', category: 'ai', maxItems: 2 },
  { name: 'Google DeepMind', url: 'https://deepmind.google/blog/rss.xml', category: 'ai', maxItems: 2 },
  { name: 'Google AI', url: 'https://blog.google/technology/ai/rss/', category: 'ai', maxItems: 1 },
  { name: 'Hugging Face', url: 'https://huggingface.co/blog/feed.xml', category: 'ai', maxItems: 2 },
  {
    name: 'Anthropic / Claude',
    url: 'https://news.google.com/rss/search?q=%28Anthropic+OR+%22Claude+AI%22+OR+%22Claude+Code%22%29+when%3A2d&hl=en-US&gl=US&ceid=US%3Aen',
    category: 'ai',
    maxItems: 2,
  },

  // Dev & tools
  { name: 'GitHub Blog', url: 'https://github.blog/feed/', category: 'dev', maxItems: 2 },
  { name: 'Simon Willison', url: 'https://simonwillison.net/atom/everything/', category: 'dev', maxItems: 2 },
  { name: 'Vercel', url: 'https://vercel.com/atom', category: 'dev', maxItems: 1 },
  { name: 'Cloudflare', url: 'https://blog.cloudflare.com/rss/', category: 'dev', maxItems: 1 },

  // Tech news (AI focused)
  { name: 'The Verge', url: 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml', category: 'news', maxItems: 2 },
  { name: 'TechCrunch', url: 'https://techcrunch.com/category/artificial-intelligence/feed/', category: 'news', maxItems: 2 },

  // Community
  { name: 'Hacker News', url: 'https://hnrss.org/frontpage?points=150', category: 'hn', maxItems: 4, filter: true, sort: 'points' },
];

// Used for feeds with `filter: true` (mainly Hacker News) so only AI/dev stories get through.
export const KEYWORDS = [
  'ai', 'llm', 'gpt', 'claude', 'anthropic', 'openai', 'gemini', 'mistral', 'llama', 'deepseek',
  'ai model', 'language model', 'llms', 'agent', 'agents', 'mcp', 'copilot', 'cursor', 'prompt', 'inference', 'transformer',
  'machine learning', 'neural', 'diffusion', 'rag', 'embedding',
  'javascript', 'typescript', 'node.js', 'nodejs', 'react', 'next.js', 'nextjs', 'java', 'spring', 'kotlin',
  'php', 'laravel', 'python', 'rust', 'golang', 'wasm', 'webassembly', 'sql', 'postgres', 'database',
  'github', 'open source', 'open-source', 'linux', 'docker', 'kubernetes', 'cloudflare', 'vercel',
  'compiler', 'programming', 'developer', 'browser', 'security', 'vulnerability',
];
