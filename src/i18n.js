// Everything the brief says, in each supported language. BRIEF_LANG picks one
// (default English); Claude is asked to write its own text in the same language.

const STRINGS = {
  en: {
    locale: 'en-GB',
    language: 'English',
    morningBrief: 'Morning brief',
    defaultHeadline: 'Today in AI & dev',
    stories: (n) => `${n} ${n === 1 ? 'story' : 'stories'}`,
    minRead: (n) => `${n} min read`,
    top: 'Top',
    inThirtySeconds: 'In 30 seconds',
    topStory: 'Top story',
    readArticle: 'Read article',
    hnDiscussion: 'HN discussion',
    onHn: (n) => `${n} on HN`,
    tryIt: 'Try it today',
    from: 'From',
    sources: (n, total) => `${total && total !== n ? `${n}/${total}` : n} sources`,
    curated: 'Curated by Claude',
    reactHint: 'React 🔥 on your favorite',
    voteHint: "Vote with your favorite's number",
    weekInReview: 'Week in review',
    defaultTheme: 'The week in AI & dev',
    worthRemembering: (n) => `${n} ${n === 1 ? 'story' : 'stories'} worth remembering`,
    readFirst: 'Read the #1 story',
    seeYou: 'See you tomorrow morning',
    topicHeadline: (q) => `What's new about ${q}`,
    nothingAbout: (q) => `Nothing about **${q}** in my sources over the last 3 days.`,
    briefTitle: 'AI & dev brief',
    points: 'points',
    comments: 'comments',
    discussion: 'discussion',
    feedsDown: (n) => `Feed${n > 1 ? 's' : ''} down`,
    since: 'since',
    andMore: (n) => `and ${n} more`,
    sections: { ai: 'AI labs & models', dev: 'Dev & tools', news: 'Tech news', hn: 'Trending on Hacker News' },
    tags: {
      model: 'Model', launch: 'Launch', tool: 'Tool', 'open-source': 'Open source',
      research: 'Research', security: 'Security', business: 'Business', policy: 'Policy',
    },
  },
  fr: {
    locale: 'fr-FR',
    language: 'French',
    morningBrief: 'Le brief du matin',
    defaultHeadline: "Aujourd'hui dans l'IA et le dev",
    stories: (n) => `${n} ${n === 1 ? 'article' : 'articles'}`,
    minRead: (n) => `${n} min de lecture`,
    top: 'À la une',
    inThirtySeconds: 'En 30 secondes',
    topStory: 'À la une',
    readArticle: "Lire l'article",
    hnDiscussion: 'Discussion HN',
    onHn: (n) => `${n} sur HN`,
    tryIt: "À tester aujourd'hui",
    from: 'Source',
    sources: (n, total) => `${total && total !== n ? `${n}/${total}` : n} sources`,
    curated: 'Sélection par Claude',
    reactHint: 'Réagissez 🔥 sur votre préféré',
    voteHint: 'Votez avec le numéro de votre préféré',
    weekInReview: 'La semaine en bref',
    defaultTheme: "La semaine dans l'IA et le dev",
    worthRemembering: (n) => `${n} ${n === 1 ? 'article à retenir' : 'articles à retenir'}`,
    readFirst: 'Lire le n°1',
    seeYou: 'À demain matin',
    topicHeadline: (q) => `Quoi de neuf sur ${q}`,
    nothingAbout: (q) => `Rien sur **${q}** dans mes sources ces 3 derniers jours.`,
    briefTitle: 'Brief IA & dev',
    points: 'points',
    comments: 'commentaires',
    discussion: 'discussion',
    feedsDown: (n) => (n > 1 ? 'Sources en panne' : 'Source en panne'),
    since: 'depuis',
    andMore: (n) => `et ${n} de plus`,
    sections: { ai: 'Labos IA & modèles', dev: 'Dev & outils', news: 'Actu tech', hn: 'Tendances Hacker News' },
    tags: {
      model: 'Modèle', launch: 'Lancement', tool: 'Outil', 'open-source': 'Open source',
      research: 'Recherche', security: 'Sécurité', business: 'Business', policy: 'Régulation',
    },
  },
};

export const LANGUAGES = Object.keys(STRINGS);

function pick(lang) {
  const code = String(lang ?? '').trim().toLowerCase().slice(0, 2);
  if (code && !STRINGS[code]) console.warn(`⚠ BRIEF_LANG="${lang}" is not supported (${LANGUAGES.join(', ')}) — using English`);
  return STRINGS[code] ?? STRINGS.en;
}

let current = pick(process.env.BRIEF_LANG);

/** The strings for the current language. */
export const t = () => current;

// For tests, and for a run that wants a different language than BRIEF_LANG.
export function setLanguage(lang) {
  current = pick(lang);
}

export const formatDate = (date, options) => date.toLocaleDateString(current.locale, { timeZone: 'Europe/Paris', ...options });
