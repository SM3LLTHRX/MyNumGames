// IDs belong to the editor protocol, independently of any game slug.
const models = Object.freeze(['n0110', 'n0115', 'n0120']);
const editor = (name, route, icon, en, fr) => Object.freeze({
  name, paths: Object.freeze({ en: '/apps/' + route + '/', fr: '/fr/apps/' + route + '/' }),
  icon: '/visuals/' + icon, description: Object.freeze({ en, fr }),
  models, preparation: 'editor', transfer: 'nwa-v1',
});

export const themeAppCatalog = Object.freeze({
  study: editor('NumStudy AI', 'study', 'numstudy-cover.svg', 'Choose chapters for offline revision.', 'Choisis tes chapitres pour réviser hors ligne.'),
  cards: editor('NumCards', 'cards', 'numcards-cover.svg', 'Prepare flashcards from your decks or the library.', 'Prépare des cartes à partir de tes paquets ou de la bibliothèque.'),
  solve: editor('NumSolve', 'numsolve', 'numsolve-cover.png', 'Configure the maths solver for your class.', 'Configure le solveur de maths pour ta classe.'),
  video: editor('NumVideo', 'video', 'numvideo-cover.svg', 'Trim and convert a video clip.', 'Découpe et convertis une vidéo.'),
  maker: editor('NumMaker', 'maker', 'nummaker-cover.svg', 'Build an app from your documents and media.', 'Crée une appli à partir de tes documents et médias.'),
});

// For published tools that explicitly have no calculator export, record a reason here.
const exclusions = Object.freeze({});

export function publishedThemeAppIds(pages) {
  const found = new Map();
  for (const { key, locale, path, noindex } of pages) {
    if (!key.startsWith('apps:') || noindex) continue;
    const id = key.slice(5);
    if (Object.hasOwn(exclusions, id)) continue;
    const app = Object.hasOwn(themeAppCatalog, id) && themeAppCatalog[id];
    if (!app || app.paths[locale] !== path) throw new Error('Declare a theme app adapter or exclusion for ' + key + ' (' + path + ')');
    const locales = found.get(id) ?? new Set();
    locales.add(locale);
    found.set(id, locales);
  }
  for (const [id, locales] of found) if (locales.size !== 2) throw new Error('Missing bilingual routes for theme app ' + id);
  return Object.keys(themeAppCatalog).filter((id) => found.has(id));
}
