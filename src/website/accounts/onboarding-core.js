// NG-ONBOARDING-V2: the optional "Personalize your experience" questions (sign-up step 3 and the account page).
// Pure data and rules, no DOM: shared by onboarding.js (the form), auth.js (demo backend) and the tests.
// The database is the authority (db/numgames/053_onboarding_v2.sql): it says which questions are on
// (numgames.onboarding_fields) and re-checks every value. Keep the lists below equal to the SQL ones
// (website/accounts/test/onboarding.test.mjs compares them).
import { CALCULATORS } from '../catalog/calculators.js';

// Every question, in display order. `on`: the default when the database cannot say (demo mode only); the real
// switch is numgames.onboarding_fields.enabled. Off = prepared but never shown or stored.
export const FIELDS = [
  { id: 'calc_brand', grp: 'calculators', on: true },
  { id: 'main_model', grp: 'calculators', on: true },
  { id: 'other_models', grp: 'calculators', on: true },
  { id: 'favorite_genres', grp: 'games', on: true },
  { id: 'favorite_games', grp: 'games', on: true },
  { id: 'difficulty', grp: 'games', on: true },
  { id: 'multiplayer', grp: 'games', on: true },
  { id: 'school_level', grp: 'profile', on: true },
  { id: 'country', grp: 'profile', on: true },
  { id: 'region', grp: 'profile', on: true },
  { id: 'lang', grp: 'profile', on: true },
  { id: 'heard_from', grp: 'profile', on: true },
  { id: 'python_level', grp: 'profile', on: false },
  { id: 'age_band', grp: 'profile', on: false },
  { id: 'city', grp: 'profile', on: false },
  { id: 'app_types', grp: 'ideas', on: true },
  { id: 'wished_games', grp: 'ideas', on: true },
  { id: 'suggestion', grp: 'ideas', on: false },
];
export const DEFAULT_ENABLED = Object.fromEntries(FIELDS.map(f => [f.id, f.on]));
export const LIST_FIELDS = ['other_models', 'favorite_games', 'favorite_genres', 'wished_games', 'app_types'];
export const LIMITS = { other_models: 8, favorite_games: 5, favorite_genres: 10, wished_games: 3, app_types: 6 };

export const BRANDS = [
  ['numworks', 'NumWorks', 'NumWorks', 'n0120'], ['ti', 'Texas Instruments', 'Texas Instruments', 'ti84pce'],
  ['casio', 'Casio', 'Casio', 'graph90e'], ['hp', 'HP', 'HP', null], ['other', 'Another brand', 'Autre marque', null],
];
export const MODELS = CALCULATORS.map(m => ({ id: m.id, brand: m.brand, name: m.name }));
export const GENRES = [
  ['Arcade', 'Arcade', 'Arcade'], ['Puzzle', 'Puzzle', 'Réflexion'], ['Racing', 'Racing', 'Course'], ['Action', 'Action', 'Action'],
  ['Adventure', 'Adventure', 'Aventure'], ['Strategy', 'Strategy', 'Stratégie'], ['Card', 'Cards', 'Cartes'],
  ['Classic', 'Classics', 'Classiques'], ['Sports', 'Sports', 'Sport'], ['Music', 'Music', 'Musique'],
];
export const DIFFICULTY = [['relaxed', 'Relaxed', 'Tranquille'], ['balanced', 'Balanced', 'Équilibrée'], ['challenge', 'Hard', 'Difficile']];
export const MULTIPLAYER = [['yes', 'Yes!', 'Oui !'], ['maybe', 'Maybe', 'Peut-être'], ['no', 'Not really', 'Pas vraiment']];
export const APP_TYPES = [
  ['revision', 'Revision sheets', 'Fiches de révision'], ['programming', 'Programming & Python', 'Programmation et Python'],
  ['maths_tools', 'Maths tools', 'Outils de maths'], ['creative', 'Drawing & music', 'Dessin et musique'],
  ['video', 'Videos', 'Vidéos'], ['themes', 'Home screen themes', 'Thèmes d’accueil'],
];
// One answer for the class: a year (stored as school_level + grade) or a level without years.
export const CLASSES = [
  ['middle_school', 'Middle school', 'Collège', [['g6', '6e'], ['g5', '5e'], ['g4', '4e'], ['g3', '3e']]],
  ['high_school', 'High school', 'Lycée', [['g10', 'Seconde', 'Seconde'], ['g11', 'Première', 'Première'], ['g12', 'Terminale', 'Terminale']]],
  ['university', 'Higher education', 'Études supérieures', [['y1', 'Year 1', '1re année'], ['y2', 'Year 2', '2e année'], ['y3', 'Year 3', '3e année'], ['y4', 'Year 4+', '4e année et +']]],
  ['other_school', 'Another school', 'Autre établissement', []],
  ['not_in_school', 'Not at school', 'Pas scolarisé', []],
];
export const COUNTRIES = [
  ['FR', 'France', 'France'], ['BE', 'Belgium', 'Belgique'], ['CH', 'Switzerland', 'Suisse'], ['CA', 'Canada', 'Canada'],
  ['LU', 'Luxembourg', 'Luxembourg'], ['RE', 'Réunion', 'La Réunion'], ['MA', 'Morocco', 'Maroc'], ['DZ', 'Algeria', 'Algérie'],
  ['TN', 'Tunisia', 'Tunisie'], ['SN', 'Senegal', 'Sénégal'], ['CI', 'Côte d’Ivoire', 'Côte d’Ivoire'], ['US', 'United States', 'États-Unis'],
  ['GB', 'United Kingdom', 'Royaume-Uni'], ['IE', 'Ireland', 'Irlande'], ['DE', 'Germany', 'Allemagne'], ['ES', 'Spain', 'Espagne'],
  ['PT', 'Portugal', 'Portugal'], ['IT', 'Italy', 'Italie'], ['NL', 'Netherlands', 'Pays-Bas'], ['AU', 'Australia', 'Australie'],
  ['ZZ', 'Another country', 'Autre pays'],
];
export const QUICK_COUNTRIES = ['FR', 'BE', 'CH', 'CA'];
export const REGIONS = [
  ['ara', 'Auvergne-Rhône-Alpes'], ['bfc', 'Bourgogne-Franche-Comté'], ['bre', 'Bretagne'], ['cvl', 'Centre-Val de Loire'],
  ['cor', 'Corse'], ['ges', 'Grand Est'], ['hdf', 'Hauts-de-France'], ['idf', 'Île-de-France'], ['nor', 'Normandie'],
  ['naq', 'Nouvelle-Aquitaine'], ['occ', 'Occitanie'], ['pdl', 'Pays de la Loire'], ['pac', 'Provence-Alpes-Côte d’Azur'],
  ['gp', 'Guadeloupe'], ['gf', 'Guyane'], ['mq', 'Martinique'], ['yt', 'Mayotte'], ['re', 'La Réunion'],
];
export const LANGS = [['fr', 'Français', 'Français'], ['en', 'English', 'English']];
export const HEARD_FROM = [
  ['friend', 'A friend', 'Un ami'], ['teacher', 'A teacher', 'Un professeur'], ['youtube', 'YouTube', 'YouTube'], ['tiktok', 'TikTok', 'TikTok'],
  ['instagram', 'Instagram', 'Instagram'], ['discord', 'Discord', 'Discord'], ['reddit', 'Reddit', 'Reddit'],
  ['search', 'Google / search', 'Google / recherche'], ['numworks_site', 'NumWorks website', 'Site NumWorks'], ['other', 'Somewhere else', 'Ailleurs'],
];

export const label = (list, id, lang) => { const row = list.find(r => r[0] === id); return row ? (lang === 'fr' ? row[2] ?? row[1] : row[1]) : ''; };
export const classOfAnswer = a => a.grade || a.school_level || '';
export function answerClass(code) {
  for (const [level, , , years] of CLASSES) {
    if (code === level && !years.length) return { school_level: level, grade: null };
    if (years.some(y => y[0] === code)) return { school_level: level, grade: code };
  }
  return { school_level: null, grade: null };
}

export function emptyAnswers() {
  return { calc_brand: null, main_model: null, other_models: [], favorite_genres: [], favorite_games: [], difficulty: null, multiplayer: null,
    school_level: null, grade: null, country: null, region: null, lang: null, heard_from: null, app_types: [], wished_games: [] };
}
// Stored answers (from the database) -> form state.
export function fromStored(stored) {
  const a = emptyAnswers();
  if (!stored) return a;
  for (const k of Object.keys(a)) if (stored[k] != null) a[k] = Array.isArray(a[k]) ? [...stored[k]] : stored[k];
  return a;
}

// Same rule as the database: short game titles, no links, emails, handles or long numbers.
export function wishedProblem(text) {
  const t = String(text || '').trim().replace(/\s+/g, ' ');
  if (!t) return '';
  if (t.length < 2 || t.length > 40) return 'length';
  if (/[@<>]/.test(t) || /(https?:|www\.|\.(com|fr|net|org)\b)/i.test(t) || /[0-9]{5,}/.test(t)) return 'format';
  return '';
}

// Form state -> what save_my_onboarding receives: only questions that are on, empty values dropped.
export function toPayload(a, enabled = DEFAULT_ENABLED) {
  const on = id => enabled[id] === true;
  const out = {};
  const put = (k, v) => { if (on(k === 'grade' ? 'school_level' : k) && v != null && v !== '' && !(Array.isArray(v) && !v.length)) out[k] = v; };
  put('calc_brand', a.calc_brand);
  put('main_model', a.main_model);
  put('other_models', (a.other_models || []).filter(m => m !== a.main_model).slice(0, LIMITS.other_models));
  put('favorite_genres', (a.favorite_genres || []).slice(0, LIMITS.favorite_genres));
  put('favorite_games', (a.favorite_games || []).slice(0, LIMITS.favorite_games));
  put('difficulty', a.difficulty);
  put('multiplayer', a.multiplayer);
  put('school_level', a.school_level);
  put('grade', a.grade);
  put('country', a.country);
  if (a.country === 'FR') put('region', a.region);
  put('lang', a.lang);
  put('heard_from', a.heard_from);
  put('app_types', (a.app_types || []).slice(0, LIMITS.app_types));
  put('wished_games', [...new Set((a.wished_games || []).map(w => String(w).trim().replace(/\s+/g, ' ')).filter(w => w && !wishedProblem(w)))]
    .slice(0, LIMITS.wished_games));
  return out;
}
// How many questions have an answer (the class counts once).
export const answeredCount = (a, enabled) => Object.keys(toPayload(a, enabled)).filter(k => k !== 'grade').length;

export const T = {
  en: {
    step: 'Step 3 of 3 · Optional', title: 'You’re almost done!',
    sub: 'Personalize your NumGames experience and help us build the games you’ll love.',
    accountTitle: 'About you', accountSub: 'Optional answers that personalize NumGames. Change them or erase them whenever you like.',
    secCalc: 'Your calculator', secGames: 'What you like to play', secProfile: 'About you', secIdeas: 'Ideas for NumGames',
    secProfileHint: 'Class, country, language', secIdeasHint: 'Apps and games you wish for',
    brand: 'Which brand?', model: 'Which model?', otherModels: 'I have other calculators too', otherModelsHint: 'Pick every one you own.',
    genres: 'Favourite kinds of games', favGames: 'Games you love', favSearch: 'Search a game…', favNone: 'No game found.',
    favMax: 'Up to 5 games.', difficulty: 'Difficulty you like', multiplayer: 'Would you play with friends (multiplayer)?',
    klass: 'Your class', country: 'Country', moreCountries: 'Other countries…', region: 'Region', lang: 'Language', heard: 'How did you find NumGames?',
    apps: 'Apps you’d like on your calculator', wished: 'Games you wish existed', wishedHint: 'Up to 3 game titles. Just titles: no names or personal details.',
    wishedPh: 'A game title', wishedLen: '2 to 40 characters.', wishedFmt: 'A game title only: no links, emails or long numbers.',
    remove: 'Remove', answered: n => n === 0 ? 'No answers yet' : n === 1 ? '1 answer' : `${n} answers`,
    finish: 'Finish setup', skip: 'Skip for now', save: 'Save answers', saved: 'Your answers are saved.', erase: 'Erase my answers',
    eraseAsk: 'Erase all your answers? This can’t be undone.', eraseYes: 'Yes, erase', cancel: 'Cancel', erased: 'Your answers are erased.',
    busy: 'Saving…', failed: 'We couldn’t save your answers. Try again, or skip: your account is ready either way.',
    failedAccount: 'We couldn’t save your answers. Try again.', loadFailed: 'Your answers can’t be loaded right now. Try again later.',
    note: 'Every question is optional and nothing here limits access to games. You can change or erase your answers anytime in Account → Personalize.',
    privacy: 'Privacy Policy', none: 'Not set',
  },
  fr: {
    step: 'Étape 3 sur 3 · Facultatif', title: 'Tu y es presque !',
    sub: 'Personnalise ton expérience NumGames et aide-nous à créer les jeux qui te plaisent.',
    accountTitle: 'À propos de toi', accountSub: 'Des réponses facultatives qui personnalisent NumGames. Modifie-les ou efface-les quand tu veux.',
    secCalc: 'Ta calculatrice', secGames: 'Ce que tu aimes jouer', secProfile: 'À propos de toi', secIdeas: 'Des idées pour NumGames',
    secProfileHint: 'Classe, pays, langue', secIdeasHint: 'Les applis et jeux que tu voudrais',
    brand: 'Quelle marque ?', model: 'Quel modèle ?', otherModels: 'J’ai aussi d’autres calculatrices', otherModelsHint: 'Choisis toutes celles que tu as.',
    genres: 'Tes types de jeux préférés', favGames: 'Les jeux que tu adores', favSearch: 'Cherche un jeu…', favNone: 'Aucun jeu trouvé.',
    favMax: '5 jeux maximum.', difficulty: 'La difficulté que tu préfères', multiplayer: 'Tu jouerais avec tes amis (multijoueur) ?',
    klass: 'Ta classe', country: 'Pays', moreCountries: 'Autres pays…', region: 'Région', lang: 'Langue', heard: 'Comment as-tu découvert NumGames ?',
    apps: 'Les applis que tu voudrais sur ta calculatrice', wished: 'Les jeux que tu aimerais voir', wishedHint: 'Jusqu’à 3 titres de jeux. Seulement des titres : ni nom ni info personnelle.',
    wishedPh: 'Un titre de jeu', wishedLen: 'De 2 à 40 caractères.', wishedFmt: 'Seulement un titre de jeu : ni lien, ni e-mail, ni long numéro.',
    remove: 'Retirer', answered: n => n === 0 ? 'Aucune réponse' : n === 1 ? '1 réponse' : `${n} réponses`,
    finish: 'Terminer', skip: 'Passer cette étape', save: 'Enregistrer', saved: 'Tes réponses sont enregistrées.', erase: 'Effacer mes réponses',
    eraseAsk: 'Effacer toutes tes réponses ? C’est définitif.', eraseYes: 'Oui, effacer', cancel: 'Annuler', erased: 'Tes réponses sont effacées.',
    busy: 'Enregistrement…', failed: 'Impossible d’enregistrer tes réponses. Réessaie, ou passe cette étape : ton compte est prêt dans tous les cas.',
    failedAccount: 'Impossible d’enregistrer tes réponses. Réessaie.', loadFailed: 'Impossible de charger tes réponses pour le moment. Réessaie plus tard.',
    note: 'Toutes les questions sont facultatives et rien ici ne limite l’accès aux jeux. Tu peux modifier ou effacer tes réponses à tout moment dans Compte → Personnaliser.',
    privacy: 'Politique de confidentialité', none: 'Non renseigné',
  },
};
