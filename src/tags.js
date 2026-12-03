// Story tags shown as a small badge on each story. Claude picks one per story;
// without Claude, guessTag() picks one from keywords in the title.
import { t } from './i18n.js';

// `label` is read at render time so it follows BRIEF_LANG.
const tag = (key, emoji) => ({
  get label() {
    return `${emoji} ${t().tags[key]}`;
  },
});

export const TAGS = {
  model: tag('model', '🤖'),
  launch: tag('launch', '🚀'),
  tool: tag('tool', '🧰'),
  'open-source': tag('open-source', '📦'),
  research: tag('research', '🔬'),
  security: tag('security', '🔒'),
  business: tag('business', '💼'),
  policy: tag('policy', '⚖️'),
};

// First match wins, so the more specific tags come first.
const RULES = [
  ['security', /\b(vulnerabilit\w*|exploit\w*|cve-\d|breach\w*|malware|attack\w*|security|patch(es|ed)?)\b/],
  ['policy', /\b(regulat\w*|lawsuit|court|eu ai act|senate|congress|ban(s|ned)?|copyright|policy)\b/],
  ['business', /\b(funding|raises?|raised|valuation|acqui\w*|ipo|layoffs?|revenue|deal|partnership)\b/],
  ['open-source', /\b(open[- ]source[sd]?|open[- ]weights?|github\.com|mit licen[cs]e|apache 2)\b/],
  ['research', /\b(paper|research|study|benchmark|arxiv|dataset)\b/],
  ['model', /\b(gpt-?\d|claude|gemini|llama|mistral|deepseek|qwen|model)\b/],
  ['tool', /\b(sdk|api|cli|library|framework|extension|plugin|ide|editor|compiler|runtime)\b/],
  ['launch', /\b(launch\w*|introduc\w*|announc\w*|releas\w*|now available|unveil\w*|ships?|rolls? out|v?\d+\.\d+)\b/],
];

// Title only: summaries mention too many things and give wrong badges.
export const guessTag = (item) => RULES.find(([, re]) => re.test(item.title.toLowerCase()))?.[0];

export const tagLabel = (item) => (item.tag && TAGS[item.tag]?.label) || '';
