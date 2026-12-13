// The two public forms ("Request a game", "Report a bug"): fields, validation, payloads.
//
// Pure functions, no DOM and no network. The UI is generated from FORMS, so the screen and the
// limits below can't drift apart. The limits mirror db/numgames/001_schema.sql (game_requests and
// bug_reports): the database checks everything again, this file only gives friendlier messages.

import { CALCULATORS, modelName } from '../catalog/calculators.js';
export const MODELS = CALCULATORS.map(m => ({ value: m.id, label: modelName(m.id) }));

const KINDS = [
  { value: 'install', label: "Won't install" },
  { value: 'crash', label: 'Crashes or freezes' },
  { value: 'graphics', label: 'Looks wrong' },
  { value: 'controls', label: 'Controls' },
  { value: 'save', label: 'Progress not saved' },
  { value: 'other', label: 'Something else' },
];
const FREQUENCIES = [
  { value: 'always', label: 'Every time' },
  { value: 'sometimes', label: 'Sometimes' },
  { value: 'once', label: 'Only once' },
];
const INSTALL_METHODS = [
  { value: 'one_click', label: 'One-click install' },
  { value: 'manual', label: 'Downloaded the file' },
];

const EMAIL_HELP = 'Only if you want an answer. We use it to reply about this and never show it on the site.';

// Where people write for anything that isn't a bug or a game request (questions, partnerships, press).
// Also shown in the app footer, the help page and the static site (website/site/content/copy.mjs).
export const CONTACT_EMAIL = 'mynumgames@gmail.com';

// type: text | textarea | email | url | choice | game.  section: 'main' | 'more' (behind "More details").
export const FORMS = {
  request: {
    id: 'request',
    table: 'game_requests',
    account: true, // needs a signed-in Num Games account: the client sends the session, the database checks it (021)
    title: 'Request a game',
    lead: "Name it, we'll put it on the list.",
    submitLabel: 'Send request',
    done: {
      title: 'Request sent',
      text: 'Thanks! We read every request. The games people ask for most go first.',
    },
    fields: [
      { name: 'game_title', label: 'Game name', type: 'text', required: true, min: 2, max: 80, placeholder: 'e.g. Geometry Dash', section: 'main' },
      { name: 'details', label: 'What is it like?', type: 'textarea', max: 1000, rows: 4, placeholder: 'How you play it and what makes it fun.', help: 'Optional, but it helps us picture the game.', section: 'main' },
      { name: 'reference_url', label: 'Link to the game', type: 'url', max: 300, placeholder: 'https://', help: 'A page that shows the game: its website, a store page or a video.', section: 'main' },
      { name: 'model_id', label: 'Your calculator', type: 'choice', options: MODELS, help: 'So we know which model to test it on first.', section: 'main' },
      { name: 'contact_email', label: 'Your email', type: 'email', max: 120, placeholder: 'you@example.com', help: EMAIL_HELP, section: 'main' },
    ],
  },
  bug: {
    id: 'bug',
    table: 'bug_reports',
    title: 'Report a bug',
    lead: 'Tell us the game, your model and what happened.',
    // Shown under the lead: people used this form to ask about other things and left no email (2026-11-26).
    aside: 'Not a bug? Questions, partnerships, press:', // followed by a mailto link to CONTACT_EMAIL
    submitLabel: 'Send report',
    done: {
      title: 'Report sent',
      text: 'Thanks! Every report is read, and a fix goes out as a new version of the game.',
    },
    fields: [
      { name: 'game', label: 'Game', type: 'game', required: true, section: 'main' },
      { name: 'model_id', label: 'Your calculator', type: 'choice', options: MODELS, required: true, section: 'main' },
      { name: 'description', label: 'What happened?', type: 'textarea', required: true, min: 10, max: 2000, rows: 5, placeholder: 'e.g. The screen goes black when I press OK on level 3.', section: 'main' },
      { name: 'contact_email', label: 'Your email', type: 'email', max: 120, placeholder: 'you@example.com', help: EMAIL_HELP, section: 'main' },
      { name: 'kind', label: 'What kind of problem?', type: 'choice', options: KINDS, section: 'more' },
      { name: 'frequency', label: 'How often?', type: 'choice', options: FREQUENCIES, section: 'more' },
      { name: 'steps', label: 'How can we make it happen?', type: 'textarea', max: 1000, rows: 3, placeholder: '1. Open the game\n2. Start level 3\n3. Press OK', section: 'more' },
      { name: 'expected', label: 'What should have happened?', type: 'textarea', max: 500, rows: 2, section: 'more' },
      { name: 'install_method', label: 'How did you install it?', type: 'choice', options: INSTALL_METHODS, section: 'more' },
      { name: 'version', label: 'Game version', type: 'text', max: 20, placeholder: '1.0.0', pattern: /^\d+\.\d+\.\d+$/, patternMessage: 'Use three numbers, like 1.0.0.', section: 'more' },
      { name: 'epsilon_version', label: 'Calculator software', type: 'text', max: 20, placeholder: '24.4.0', pattern: /^[0-9A-Za-z][0-9A-Za-z.+-]{0,19}$/, patternMessage: 'Use letters, numbers and dots, like 24.4.0.', help: 'On the calculator: Settings, then About. Filled in for you when it is connected.', section: 'more' },
      { name: 'browser', label: 'Browser', type: 'text', max: 100, help: 'Filled in for you. It helps with install problems.', section: 'more' },
    ],
  },
};

export const PRIVACY_NOTE =
  'To stop spam we keep a scrambled code of your connection, never your IP address. Nothing else is collected.';

// Same shapes the database accepts.
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const URL_RE = /^https?:\/\/\S+$/;

// Length in characters, like Postgres length() (an emoji counts once).
const len = (s) => [...s].length;

// Normalises what the person typed: line endings, control characters, surrounding spaces.
export function clean(value, multiline = false) {
  let s = String(value ?? '').replace(/\r\n?/g, '\n');
  // eslint-disable-next-line no-control-regex
  s = s.replace(multiline ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g : /[\u0000-\u001f\u007f]/g, '');
  return s.trim();
}

export function fieldOf(formId, name) {
  return FORMS[formId].fields.find((f) => f.name === name);
}

// Starting values. `context` can carry what the page already knows:
//   { game: 'numdash', model_id: 'n0115', version: '1.0.0', epsilon_version: '24.4.0',
//     browser: 'Chrome 131 on Windows', install_method: 'one_click', game_title: '' }
export function initialValues(formId, context = {}) {
  const values = {};
  for (const f of FORMS[formId].fields) values[f.name] = context[f.name] == null ? '' : String(context[f.name]);
  return values;
}

// Checks the values. `games` is the list of reportable games [{ id: 'numdash', title: 'NumDash' }]
// (the "game" field must be one of them). `lang` ('en' | 'fr') is sent along so replies use it.
//   -> { ok, errors: { field: message }, firstError, payload, gameSlug }
// `payload` has the database column names, empty fields left out. For the bug form the game is
// returned as `gameSlug` (the client turns it into a game_id).
export function validate(formId, values, { games = [], lang } = {}) {
  const form = FORMS[formId];
  const errors = {};
  const payload = {};
  let gameSlug;

  for (const f of form.fields) {
    const multiline = f.type === 'textarea';
    const v = f.type === 'choice' || f.type === 'game' ? String(values[f.name] ?? '').trim() : clean(values[f.name], multiline);

    if (v === '') {
      if (f.required) errors[f.name] = requiredMessage(f);
      continue;
    }
    const n = len(v);
    if (f.min && n < f.min) {
      errors[f.name] = f.type === 'textarea'
        ? `Add a few more words (at least ${f.min} characters).`
        : `Use at least ${f.min} characters.`;
      continue;
    }
    if (f.max && n > f.max) {
      errors[f.name] = `That is ${n - f.max} characters too long (${f.max} at most).`;
      continue;
    }
    if (f.type === 'email' && !EMAIL.test(v)) { errors[f.name] = 'That does not look like an email address.'; continue; }
    if (f.type === 'url' && !(URL_RE.test(v) && isUrl(v))) { errors[f.name] = 'Use a full link that starts with http:// or https://.'; continue; }
    if (f.pattern && !f.pattern.test(v)) { errors[f.name] = f.patternMessage ?? 'That is not in the right format.'; continue; }
    if (f.type === 'choice' && !f.options.some((o) => o.value === v)) { errors[f.name] = 'Pick one of the choices.'; continue; }
    if (f.type === 'game') {
      if (!games.some((g) => g.id === v)) { errors[f.name] = 'Pick a game from the list.'; continue; }
      gameSlug = v;
      continue;
    }
    payload[f.name] = v;
  }

  if (lang === 'en' || lang === 'fr') payload.lang = lang;

  const firstField = form.fields.find((f) => errors[f.name]);
  return {
    ok: !firstField,
    errors,
    firstError: firstField ? firstField.name : null,
    payload,
    gameSlug,
  };
}

function requiredMessage(f) {
  if (f.type === 'game') return 'Pick the game.';
  if (f.type === 'choice') return 'Pick one.';
  if (f.name === 'game_title') return 'Tell us the name of the game.';
  if (f.name === 'description') return 'Tell us what happened.';
  return 'This is needed.';
}

function isUrl(s) {
  try { const u = new URL(s); return u.protocol === 'http:' || u.protocol === 'https:'; } catch { return false; }
}

// Bots fill every field and do it instantly. `values.website` is a hidden field real people never see;
// `openedAt` is when the form appeared. Bots get a normal-looking "sent" screen and nothing is sent.
export function looksLikeBot(values, openedAt, now = Date.now()) {
  if (String(values.website ?? '').trim() !== '') return true;
  return now - openedAt < 2500;
}

const squash = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');

// "Is the game they are asking for already on the site?" `games`: [{ id, title }].
export function findExisting(title, games) {
  const q = squash(title);
  if (q.length < 3) return null;
  return games.find((g) => {
    const names = [squash(g.title), squash(g.id)];
    return names.some((n) => n === q || n === `num${q}` || `num${n}` === q || (q.length >= 4 && (n.includes(q) || q.includes(n)) && n.length >= 4));
  }) ?? null;
}
