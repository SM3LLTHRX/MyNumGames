import * as auth from './auth.js';
import { start as clearLegacyTracking } from '../analytics/track.js';

const root = document.querySelector('#privacy-choices');
const fr = root.dataset.locale === 'fr';
const message = (en, french) => fr ? french : en;
const find = (id) => document.getElementById(id);
const status = find('privacy-status');
const forms = find('privacy-forms');
const load = find('privacy-load');
const notice = 'ng-privacy-v1';
const purposes = {
  audience: ['Audience measurement', 'Mesure d’audience', 'Measure how the website is used.', 'Mesurer l’utilisation du site.'],
  account_activity: ['Activity linked to your account', 'Activité rattachée à ton compte', 'Link usage events to your NumGames account.', 'Relier les événements de navigation à ton compte NumGames.'],
  optional_preferences: ['Optional questions', 'Questions facultatives', 'Share answers to guide future games.', 'Partager des réponses pour aider à choisir les prochains jeux.'],
  newsletter: ['NumGames news', 'Nouveautés NumGames', 'Receive a roundup of NumGames news by email.', 'Recevoir un récapitulatif des nouveautés NumGames par e-mail.'],
  game_announcements: ['New games', 'Nouveaux jeux', 'Receive emails when games are released.', 'Recevoir un e-mail à la sortie de nouveaux jeux.'],
  beta_invitations: ['Beta invitations', 'Invitations bêta', 'Receive invitations to test games by email.', 'Recevoir des invitations par e-mail pour tester des jeux.'],
};
const captions = {
  granted: message('Allowed', 'Autorisé'),
  refused: message('Refused', 'Refusé'),
  withdrawn: message('Withdrawn', 'Retiré'),
  objected: message('Objected', 'Opposition enregistrée'),
  off: message('Off', 'Désactivé'),
};
const failure = message('Your choices could not be saved or loaded. Please try again.', 'Tes choix n’ont pas pu être enregistrés ou chargés. Réessaie.');
const groups = [
  ['privacy-tracking', message('Trackers', 'Traceurs'), ['audience', 'account_activity']],
  ['privacy-preferences', message('Game preferences', 'Préférences de jeux'), ['optional_preferences']],
  ['privacy-news', message('Email preferences', 'Préférences d’e-mail'), ['newsletter', 'game_announcements', 'beta_invitations']],
];

function element(tag, text) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  return el;
}

function button(label, action) {
  const el = element('button', label);
  el.type = 'button';
  el.className = 'btn';
  el.addEventListener('click', action);
  return el;
}

function renderChoice(choice) {
  const { purpose, decision, effective, can_grant, notice_version, choice_id } = choice;
  const [en, french, aboutEn, aboutFr] = purposes[purpose];
  const name = message(en, french);
  const row = element('div');
  row.className = 'privacy-option';
  const copy = element('div');
  const state = (decision && decision !== 'granted') || effective ? captions[decision] : captions.off;
  copy.append(element('strong', name), element('p', message(aboutEn, aboutFr)), element('p', state));
  row.append(copy);
  const set = (next) => () => run(async () => {
    await auth.setPrivacyChoice(purpose, next, notice_version, choice_id);
    await refresh();
    find('privacy-status').focus();
    return message('Choice saved.', 'Choix enregistré.');
  });
  const add = (label, next) => {
    const control = button(label, set(next));
    control.setAttribute('aria-label', name + ' — ' + label);
    row.append(control);
  };
  if (can_grant && notice_version === notice && !effective) {
    add(message('Allow', 'Autoriser'), 'granted');
    if (decision !== 'refused') add(message('Refuse', 'Refuser'), 'refused');
  }
  if (decision === 'granted' || (!can_grant && !decision)) {
    add(message('Withdraw any consent', 'Retirer tout consentement'), 'withdrawn');
  }
  return row;
}

function surveyForm(answers) {
  const genres = [
    ['Arcade', 'Arcade'], ['Puzzle', 'Réflexion'], ['Racing', 'Course'], ['Action', 'Action'],
    ['Adventure', 'Aventure'], ['Strategy', 'Stratégie'], ['Card', 'Cartes'],
    ['Classic', 'Classique'], ['Sports', 'Sport'], ['Music', 'Musique'],
  ];
  const heard = {
    friend: 'Un ami', teacher: 'Un professeur', youtube: 'YouTube', tiktok: 'TikTok',
    instagram: 'Instagram', discord: 'Discord', reddit: 'Reddit', search: 'Moteur de recherche',
    numworks_site: 'Site NumWorks', other: 'Autre',
  };
  const form = element('form');
  const genreFields = element('fieldset');
  genreFields.className = 'privacy-options';
  genreFields.append(element('legend', message('Which games do you like?', 'Quels jeux aimes-tu ?')));
  for (const [value, label] of genres) {
    const input = element('input');
    input.type = 'checkbox';
    input.name = 'genres';
    input.value = value;
    input.checked = answers.genres?.includes(value) || false;
    const item = element('label');
    item.append(input, ' ' + message(value, label));
    genreFields.append(item);
  }
  const select = element('select');
  select.name = 'heard';
  select.add(new Option(message('Skip this question', 'Passer cette question'), ''));
  for (const [value, label] of auth.HEARD_FROM) select.add(new Option(message(label, heard[value]), value));
  select.value = answers.heard_from || '';
  const source = element('label', message('How did you find NumGames? ', 'Comment as-tu découvert NumGames ? '));
  source.append(select);
  const submit = element('button', message('Save answers', 'Enregistrer les réponses'));
  submit.className = 'btn';
  form.append(genreFields, source, submit);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const data = new FormData(form);
    run(async () => {
      await auth.saveOptionalPreferences(data.getAll('genres'), data.get('heard') || null);
      return message('Answers saved.', 'Réponses enregistrées.');
    });
  });
  return form;
}

let displayedAccount = null;
async function refresh() {
  const accountId = auth.current().user?.id;
  forms.hidden = true;
  if (!accountId || !auth.current().onboarded) return message('Log in with a completed NumGames account, then try again.', 'Connecte-toi avec un compte NumGames finalisé, puis réessaie.');
  const choices = await auth.privacyChoices();
  const preferences = choices.find(c => c.purpose === 'optional_preferences');
  const answers = preferences?.effective ? await auth.optionalPreferences() : null;
  if (accountId !== auth.current().user?.id) return '';
  for (const [id, label, keys] of groups) {
    const rows = choices.filter(c => keys.includes(c.purpose)).map(renderChoice);
    find(id).replaceChildren(element('legend', label), ...rows);
  }
  find('privacy-survey').replaceChildren(...(answers ? [surveyForm(answers)] : []));
  displayedAccount = accountId;
  forms.hidden = false;
  return '';
}

let busy = false;
async function run(action) {
  if (busy) return;
  busy = true;
  forms.inert = true;
  load.disabled = true;
  status.textContent = message('Loading…', 'Chargement…');
  try { status.textContent = await action() || ''; }
  catch { status.textContent = failure; }
  finally { busy = false; forms.inert = false; load.disabled = false; }
}

clearLegacyTracking();
status.tabIndex = -1;
const openChoices = async () => {
  await run(async () => {
    try { await import('/website/config.local.js'); } catch { /* local demo */ }
    await auth.init();
    return refresh();
  });
  const target = ['#privacy-personal', '#privacy-updates'].includes(location.hash) && find(location.hash.slice(1));
  if (target && !forms.hidden && !forms.inert) {
    target.tabIndex = -1;
    target.focus();
  }
};
load.addEventListener('click', openChoices);
if (['#privacy-personal', '#privacy-updates'].includes(location.hash)) openChoices();
auth.onChange(() => {
  if (!auth.current().onboarded || auth.current().user?.id !== displayedAccount) {
    displayedAccount = null;
    forms.hidden = true;
    for (const [id] of groups) find(id).replaceChildren();
    find('privacy-survey').replaceChildren();
  }
});
