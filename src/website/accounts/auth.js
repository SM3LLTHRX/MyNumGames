// Accounts for NumGames: Supabase Auth establishes the session, then complete_account creates the NumGames profile.
//
// Two backends with the same interface:
//   - Supabase, when /website/config.local.js sets window.NUMGAMES_CONFIG = { supabaseUrl, supabaseAnonKey }
//     (gitignored; copy config.example.js). Uses numgames.complete_account() / username_available().
//   - Demo, otherwise: everything stays in this browser's localStorage. For trying the flow before
//     the database exists. Passwords are hashed, but this is not real security.
//
// State shape returned by init() / onChange(): { user: {id, email} | null, profile: {username, ...} | null,
//   onboarded: boolean, needsSurvey: boolean, backend: 'supabase' | 'demo' }

// Onboarding V2 rules, loaded only when step 3 or Account > Personalize needs them (demo backend).
const onboardingCore = () => import('./onboarding-core.js');

// Version of the Terms of Use + Privacy Policy (website/site/content/legal.mjs LEGAL_VERSION, and a row in
// numgames.legal_versions). Bump all three together.
export const CONSENT_VERSION = '2026-12-07';
export const USERNAME_RE = /^[a-z0-9_]{3,20}$/;

export const SCHOOL_LEVELS = [
  ['middle_school', 'Middle school'], ['high_school', 'High school'], ['university', 'University'],
  ['other_school', 'Other school'], ['not_in_school', 'Not in school'],
];
export const HEARD_FROM = [
  ['friend', 'A friend'], ['teacher', 'A teacher'], ['youtube', 'YouTube'], ['tiktok', 'TikTok'],
  ['instagram', 'Instagram'], ['discord', 'Discord'], ['reddit', 'Reddit'], ['search', 'Google / search'],
  ['numworks_site', 'NumWorks website'], ['other', 'Somewhere else'],
];
export const COUNTRIES = [
  ['FR', 'France'], ['BE', 'Belgium'], ['CH', 'Switzerland'], ['LU', 'Luxembourg'], ['CA', 'Canada'],
  ['US', 'United States'], ['GB', 'United Kingdom'], ['IE', 'Ireland'], ['DE', 'Germany'], ['ES', 'Spain'],
  ['PT', 'Portugal'], ['IT', 'Italy'], ['NL', 'Netherlands'], ['MA', 'Morocco'], ['DZ', 'Algeria'],
  ['TN', 'Tunisia'], ['SN', 'Senegal'], ['CI', "Côte d'Ivoire"], ['RE', 'Réunion'], ['AU', 'Australia'],
  ['ZZ', 'Other country'],
];

// The class question is one answer. Middle school, high school and university have years, stored in `grade`;
// "other school" and "not in school" have none. classOf() and levelAndYear() convert between the two forms.
export const CLASS_LEVEL = {
  g6: 'middle_school', g5: 'middle_school', g4: 'middle_school', g3: 'middle_school',
  g10: 'high_school', g11: 'high_school', g12: 'high_school',
  y1: 'university', y2: 'university', y3: 'university', y4: 'university',
};
const CLASS_WITHOUT_YEAR = { other: 'other_school', none: 'not_in_school' };
export const classOf = (f) => (CLASS_LEVEL[f.grade] ? f.grade : f.schoolLevel === 'other_school' ? 'other' : f.schoolLevel === 'not_in_school' ? 'none' : '');
export const levelAndYear = (code) => (CLASS_LEVEL[code] ? { schoolLevel: CLASS_LEVEL[code], grade: code } : { schoolLevel: CLASS_WITHOUT_YEAR[code] || '', grade: null });

export class AuthError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

// The message after a username sign-in is refused for too many tries (login_email raises 'Too many tries. Wait 15
// minutes.', P0001). It is not a wrong password, and email sign-in does not go through that function, so it is the way
// out; website/i18n/fr.js translates this exact text.
export const TOO_MANY_TRIES = 'Too many tries with this username. Wait 15 minutes, or sign in with your email address instead: type it in the same box.';
export function loginEmailResult({ data, error }) {
  if (error) {
    if (/Too many tries/i.test(error.message || '')) throw new AuthError('too-many-tries', TOO_MANY_TRIES);
    throw error;
  }
  if (!data) throw new AuthError('bad-login', 'Wrong username or password.');
  return data;
}

// A school name someone could really have typed: at least three letters, not one character repeated, not a word
// that names no school ("hi", "test", "school"). The sign-up form makes people pick their school from a directory;
// this is the floor for the names that are not in it (and for answers an API caller sends directly).
const NOT_A_SCHOOL = new Set(['hi', 'hello', 'hey', 'test', 'tests', 'asdf', 'azerty', 'qwerty', 'none', 'nothing', 'idk', 'na', 'no', 'yes',
  'lol', 'abc', 'xxx', 'xyz', 'rien', 'aucune', 'aucun', 'ecole', 'school', 'schools', 'lycee', 'college', 'university', 'universite', 'high', 'middle',
  'fac', 'uni', 'my', 'mon', 'ma', 'mine', 'a', 'the', 'de', 'la', 'le', 'des', 'du']);
const plain = (s) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export function looksLikeSchoolName(name) {
  const t = (name || '').trim();
  const letters = t.replace(/[^\p{L}]/gu, '');
  if (letters.length < 3 || new Set(plain(letters)).size < 3) return false;
  const words = plain(t).split(/[^a-z0-9]+/).filter(Boolean);
  if (words.every((w) => NOT_A_SCHOOL.has(w))) return false;
  // Real names have a vowel somewhere, or are an acronym (ENS, UTC, IUT).
  return /[aeiouyàâäéèêëîïôöùûüœ]/i.test(letters) || letters === letters.toUpperCase();
}

// Checks the survey on the client too, so the form can show errors before sending. Every question is
// required. The school name and the year only apply to someone at a school, so they are skipped for
// "not in school" (and the year for "other school"). Errors are keyed by field; `grade` means the class.
export function validateSurvey(f) {
  const errors = {};
  const len = (v) => (v || '').trim().length;
  if (!USERNAME_RE.test((f.username || '').toLowerCase())) errors.username = '3 to 20 characters: letters, numbers or _.';
  const needsYear = ['middle_school', 'high_school', 'university'].includes(f.schoolLevel);
  if (!SCHOOL_LEVELS.some(([v]) => v === f.schoolLevel) || (needsYear && CLASS_LEVEL[f.grade] !== f.schoolLevel)) errors.grade = 'Pick your class.';
  if (f.schoolLevel !== 'not_in_school' && (len(f.schoolName) > 120 || !looksLikeSchoolName(f.schoolName))) errors.schoolName = 'Pick your school from the list.';
  if (!/^[A-Z]{2}$/.test(f.country || '')) errors.country = 'Pick your country.';
  if (len(f.city) < 1 || len(f.city) > 80) errors.city = 'Pick your city from the list.';
  if (len(f.region) < 1 || len(f.region) > 80) errors.region = 'Pick your city from the list.';
  if (!HEARD_FROM.some(([v]) => v === f.heardFrom)) errors.heardFrom = 'Pick one.';
  if (!(f.genres || []).length || (f.genres || []).length > 10) errors.genres = 'Pick at least one.';
  if (!f.ageOk) errors.ageOk = 'Needed to create an account.';
  if (!f.termsOk) errors.termsOk = 'Accept the Terms of Use to create an account.';
  return errors;
}
// True when every survey question is answered (username and consent are checked elsewhere). An account that
// was created before the survey became mandatory is not complete until it is answered.
export const surveyComplete = (f) => Object.keys(validateSurvey({ ...f, username: 'ok_name', ageOk: true, termsOk: true })).length === 0;

const SURVEY_FIELDS = ['schoolLevel', 'grade', 'schoolName', 'country', 'region', 'city', 'models', 'heardFrom',
  'genres', 'lang', 'newsletter', 'partnerNews', 'analyticsLink', 'ageOk', 'termsOk'];
// Only the survey answers (forms may carry UI state like errors or busy flags).
export const pickSurvey = (f) => Object.fromEntries(SURVEY_FIELDS.map((k) => [k, f[k] ?? null]));

const listeners = new Set();
let state = { user: null, profile: null, onboarded: false, needsSurvey: false, backend: 'demo' };
function emit(next) {
  // loadError: the account rows could not be read (offline, expired token, server error). That says nothing about the
  // account, so it must never reopen the sign-up steps for someone who finished them.
  state = { ...next, needsSurvey: !!next.user && !next.onboarded && !next.loadError };
  listeners.forEach((fn) => fn(state));
  return state;
}
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function current() { return state; }

// Password reset: the email link signs the person in with a recovery session. The app then opens the
// "choose a new password" part of the account page (see onRecovery).
const recoveryListeners = new Set();
export function onRecovery(fn) { recoveryListeners.add(fn); return () => recoveryListeners.delete(fn); }

// An email link that failed (expired, or already used) comes back as #error=...&error_code=otp_expired.
// Read it once, tell the caller what happened, and clear the URL so a reload doesn't repeat it.
const LINK_ERRORS = {
  otp_expired: 'That link has expired or was already used. Ask for a new one below.',
  access_denied: 'That link has expired or was already used. Ask for a new one below.',
};
let linkErrorText = null;
try {
  const m = /(?:^|[#&])error_code=([a-z_]+)/.exec(location.hash || '');
  if (m) {
    linkErrorText = LINK_ERRORS[m[1]] || 'That link did not work. Try again, or ask for a new one.';
    history.replaceState(history.state, '', location.pathname + location.search);
  }
} catch { /* no URL in this environment */ }
export function linkError() { return linkErrorText; }

let backend = null;

// ---- Local development only --------------------------------------------------------------------------
// On this machine (localhost or 127.0.0.1) in demo mode, the first visit of a browser tab signs in a dev account, so
// the account pages and downloads can be tried without Supabase. It never runs with Supabase (the live site always has
// it) and never on another host. Signing out sticks until the tab is closed. Log in as dev / dev to get back in.
const DEV_ACCOUNT = {
  email: 'dev@localhost.test', username: 'dev',
  survey: {
    schoolLevel: 'not_in_school', grade: null, schoolName: null, country: 'FR', city: 'Paris', region: 'Île-de-France',
    heardFrom: 'other', models: ['n0120'], genres: ['Arcade'], lang: 'en',
    newsletter: false, partnerNews: false, analyticsLink: false, ageOk: true, termsOk: true,
  },
};
const isLocalDev = () => typeof location !== 'undefined' && ['localhost', '127.0.0.1'].includes(location.hostname);
function firstVisitThisTab() {
  try {
    if (sessionStorage.getItem('ng_dev_autologin')) return false;
    sessionStorage.setItem('ng_dev_autologin', '1');
  } catch { /* no sessionStorage: sign in on every load */ }
  return true;
}

export async function init() {
  if (backend) return state;
  const cfg = typeof window !== 'undefined' && window.NUMGAMES_CONFIG;
  backend = cfg && cfg.supabaseUrl && cfg.supabaseAnonKey ? await supabaseBackend(cfg) : demoBackend();
  if (!backend.client && isLocalDev() && firstVisitThisTab()) await backend.devLogin();
  return emit(await backend.load());
}
export const signUp = (a) => backend.signUp(a).then(emit);
export const signIn = (a) => backend.signIn(a).then(emit);
export const signOut = () => backend.signOut().then(emit);
export const usernameAvailable = (n) => backend.usernameAvailable(n.toLowerCase());
export const resetPassword = (email) => {
  const addr = (email || '').trim();
  // The login box also takes a username; Supabase can only send a reset link to an email address.
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(addr)) return Promise.reject(new AuthError('need-email', RESET_NEEDS_EMAIL));
  return backend.resetPassword(addr);
};
export const RESET_NEEDS_EMAIL = 'Type your email address in the box above (not your username), then press "Forgot your password?" again.';
// Sends the sign-up confirmation link again (after a login refused with code 'unconfirmed').
export const resendConfirmation = (email) => backend.resendConfirmation(email);
// Reads the account again (after a loadError, or before deciding to show the sign-up steps).
export const refresh = async () => emit(await backend.load());
export const SESSION_ENDED = 'You are signed out on this page. Log in to finish creating your account: your email is already confirmed.';

// Navigation only. This short-lived hint contains no account identifier or entered text.
export function signupReturnPath(value) {
  if (typeof value !== 'string' || value.length > 250 || !value.startsWith('/') || value.startsWith('//') || /[\\\s\x00-\x1f]/.test(value)) return null;
  if (/^\/(?:fr\/(?:jeux|guides)|games|guides)\/[a-z0-9-]+\/$/.test(value)) return value;
  if (/^\/(?:requests|fr\/demandes-de-jeux)\/(?:\?view=(?:suggest|mine))?$/.test(value)) return value;
  if (/^\/(?:fr\/)?\?(?:view=game&)?game=[a-z0-9-]+$/.test(value)) return value;
  if (/^\/(?:how-to-install-(?:games|a-nwa-file)-on-numworks|fr\/installer-(?:des-jeux|un-fichier-nwa)-sur-numworks)\/$/.test(value)) return value;
  if (/^\/(?:play\/|fr\/jouer\/|website\/emulator\/)(?:index\.html|frame\.html)?(?:\?[A-Za-z0-9_.%/?=&+\-]*)?$/.test(value)
    && !value.includes('..')) return value;
  if (/^\/(?:other-calculators\/|website\/other-calcs\/|(?:fr\/)?themes\/|website\/home-themes\/|(?:fr\/)?apps\/(?:maker|video|study)\/)(?:index\.html)?(?:\?[A-Za-z0-9_.%/?=&+\-]*)?(?:#install)?$/.test(value)
    && !value.includes('..')) return value;
  return null;
}

export function readSignupReturn(storage, now = Date.now()) {
  try {
    const note = JSON.parse(storage.getItem('ng_return') || 'null');
    if (Number.isFinite(note?.t) && note.t <= now && now - note.t < 3600000) {
      const path = signupReturnPath(note.path);
      if (path) return path;
    }
    if (note) storage.removeItem('ng_return');
  } catch { /* unavailable or corrupt storage */ }
  return null;
}
export function validateAccount(fields) {
  const errors = {};
  if (!USERNAME_RE.test((fields.username || '').trim().toLowerCase())) errors.username = '3 to 20 characters: letters, numbers or _.';
  if (!fields.ageOk) errors.ageOk = 'Needed to create an account.';
  if (!fields.termsOk) errors.termsOk = 'Accept the Terms of Use to create an account.';
  return errors;
}
export async function completeSignup(fields) {
  const errors = validateAccount(fields);
  if (Object.keys(errors).length) throw Object.assign(new AuthError('invalid', 'Check the highlighted fields.'), { errors });
  return emit(await backend.completeSignup(fields));
}
export const getDetails = () => backend.getDetails();
export const privacyChoices = () => backend.privacyChoices();
export const setPrivacyChoice = (purpose, decision, version, choiceId) => backend.setPrivacyChoice(purpose, decision, version, choiceId);
export const optionalPreferences = () => backend.optionalPreferences();
export const saveOptionalPreferences = (genres, heardFrom) => backend.saveOptionalPreferences(genres, heardFrom);
export const savePrefs = (prefs) => backend.savePrefs(prefs);
// NG-ONBOARDING-V2 (053): optional personalization answers. onboarding() -> { fields: {question: on}, answers: row | null }.
export const onboarding = () => backend.onboarding();
export const saveOnboarding = (payload, source = 'account') => backend.saveOnboarding(payload, source);
// NumSolve sync (058 + privacy policy 2026-12-05; opt-in on the NumSolve page).
export const numsolveSync = () => backend.numsolveSync();
export const saveNumsolveSync = (prefs, progress) => backend.saveNumsolveSync(prefs, progress);
export const eraseNumsolveSync = () => backend.eraseNumsolveSync();
export const eraseOnboarding = () => backend.eraseOnboarding();
// True when the account accepted an older version of the Terms of Use.
export const needsLegalUpdate = (details) => !!details && !!details.consentVersion && details.consentVersion < CONSENT_VERSION;
export const acceptLegal = () => backend.acceptLegal(CONSENT_VERSION);
export const changeUsername = (name) => backend.changeUsername(name).then(emit);
export const changeEmail = (email) => backend.changeEmail(email);
export const changePassword = (password) => {
  if ((password || '').length < 8) return Promise.reject(new AuthError('weak-password', 'Use at least 8 characters.'));
  return backend.changePassword(password);
};
export const myDownloads = () => backend.myDownloads();
// Demo mode only: the site records downloads itself (with Supabase, log_download() does it).
export function demoRecordDownload(entry) {
  if (backend && backend.client) return;
  try {
    const db = JSON.parse(localStorage.getItem('ng_demo_accounts')), u = db && db.session && db.users[db.session];
    if (!u) return;
    u.downloads = [{ ...entry, created_at: new Date().toISOString() }, ...(u.downloads || [])].slice(0, 200);
    localStorage.setItem('ng_demo_accounts', JSON.stringify(db));
  } catch { /* storage unavailable */ }
}
export const exportData = () => backend.exportData();
export const deleteAccount = () => backend.deleteAccount().then(emit);

// After an account is deleted, nothing of it stays in this browser either: the list of calculator scores already
// sent for it, form drafts (a bug-report draft can hold an email), a pending contest upload and the page to return
// to after sign-in. The language choice and the in-browser player's game saves stay: they are not about the account.
export function forgetDevice(userId, store = globalThis.localStorage) {
  try {
    const drop = [];
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i);
      if (k && (k.startsWith('ng_form_draft_') || k === 'ng_contest_pending' || k === 'ng_return'
        || (userId && k === `ng_scores_seen_${userId}`))) drop.push(k);
    }
    drop.forEach((k) => store.removeItem(k));
  } catch { /* storage unavailable */ }
}
// Used by the analytics tracker in demo mode.
export const demoMode = () => !backend || !backend.client;

// snake_case rows <-> form fields. A class with no year has no grade, and the school name is only kept for
// someone at a school.
const fromRow = (r) => r && ({ schoolLevel: r.school_level, grade: r.grade || '', schoolName: r.school_name || '', country: r.country,
  region: r.region || '', city: r.city || '', models: r.models || [], heardFrom: r.heard_from || '', genres: r.favorite_genres || [],
  lang: r.lang || '', newsletter: !!r.newsletter, partnerNews: !!r.partner_news,
  analyticsLink: !!r.analytics_link, prefs: r.prefs || {},
  consentVersion: r.consent_version, consentedAt: r.consented_at, createdAt: r.created_at });

// A Supabase client with the user's session (for log_download and storage), or null in demo mode.
export const client = () => backend && backend.client;

// The signed-in user's access token, read when it is needed (never a value kept from earlier): supabase-js renews it
// first when it has expired and the refresh token still works. null when signed out, when the session is gone, and in
// demo mode. When the session turns out to be gone, the state is reloaded so the page stops showing "signed in".
export async function accessToken() {
  const sb = client();
  if (!sb) return null;
  const { data, error } = await sb.auth.getSession().catch((e) => ({ data: null, error: e }));
  const token = (!error && data && data.session && data.session.access_token) || null;
  if (!token && state.user) emit(await backend.load());
  return token;
}

// ---- Supabase ------------------------------------------------------------------------------------

async function supabaseBackend(cfg) {
  const { createClient } = await import('/website/vendor/supabase-js-2.45.4.mjs');
  const sb = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { db: { schema: 'numgames' } });
  // Keep the registered homepage callback for account emails sent from the French homepage.
  const emailReturnUrl = () => location.origin + (location.pathname === '/fr/' ? '/' : location.pathname);
  const fail = (error) => {
    const m = error.message || String(error);
    if (/Invalid login credentials/i.test(m)) throw new AuthError('bad-login', 'Wrong username, email or password.');
    if (/Email not confirmed/i.test(m)) throw new AuthError('unconfirmed', 'Confirm your email first: open the link we sent you (check your spam folder too).');
    if (/already registered/i.test(m)) throw new AuthError('exists', 'An account already uses this email. Log in instead.');
    if (/username is taken/i.test(m)) throw new AuthError('username-taken', 'That username is taken.');
    if (/Password should be/i.test(m)) throw new AuthError('weak-password', m);
    // Supabase's own limits (HTTP 429): "email rate limit exceeded" when too many confirmation emails went out this
    // hour, "Request rate limit reached" for too many tries from one network (a whole school shares one), and
    // "For security purposes, you can only request this after N seconds" for the same email twice in a row.
    // Shown raw, students read an English error and give up; these say it is temporary and what to do.
    if (/For security purposes/i.test(m)) throw new AuthError('too-soon', 'Wait a minute, then try again.');
    if (/rate limit|too many requests/i.test(m) || error.status === 429) {
      throw new AuthError('rate-limit', 'Lots of people are signing up right now. Wait a few minutes, then try again.');
    }
    throw new AuthError('error', m);
  };
  async function load() {
    const { data } = await sb.auth.getSession();
    const u = data.session && data.session.user;
    if (!u) return { user: null, profile: null, onboarded: false, backend: 'supabase' };
    const read = () => Promise.all([
      sb.from('profiles').select('username, display_name').eq('user_id', u.id).maybeSingle(),
      sb.from('user_details').select('user_id').eq('user_id', u.id).maybeSingle(),
    ]);
    let [p, d] = await read().catch((error) => [{ error }, { error }]);
    if (p.error || d.error) {
      // One retry, then keep what we knew about this same person. A failed read is not "no account yet": treating it
      // that way sent finished accounts back to the sign-up steps.
      await new Promise((r) => setTimeout(r, 700));
      [p, d] = await read().catch((error) => [{ error }, { error }]);
    }
    if (p.error || d.error) {
      if (state.user && state.user.id === u.id && !state.loadError) return { ...state };
      return { user: { id: u.id, email: u.email, emailConfirmed: !!u.email_confirmed_at }, profile: null, onboarded: false, loadError: true, backend: 'supabase' };
    }
    const profile = p.data, details = d.data;
    return {
      user: { id: u.id, email: u.email, emailConfirmed: !!u.email_confirmed_at, pendingUsername: u.user_metadata && u.user_metadata.username },
      profile, onboarded: !!(profile && details && u.email_confirmed_at), backend: 'supabase',
    };
  }
  sb.auth.onAuthStateChange((event) => {
    if (event === 'PASSWORD_RECOVERY') recoveryListeners.forEach((fn) => fn());
    setTimeout(() => load().then(emit).catch(() => {}), 0);
  });
  return {
    client: sb, load,
    async signUp({ email, password, username }) {
      const { data, error } = await sb.auth.signUp({
        email, password,
        options: { data: { username }, emailRedirectTo: emailReturnUrl() },
      });
      if (error) fail(error);
      // With confirmation on, Supabase doesn't say "already registered" (that would reveal who has an account):
      // it returns no error and no session, and the user comes back with no identities. That's the only sign.
      if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0)
        throw new AuthError('exists', 'An account already uses this email. Log in instead, or reset your password.');
      if (!data.session) throw new AuthError('confirm-email', `We sent a link to ${email}. Open it, then log in here.`);
      return load();
    },
    // `email` may be an email or a username.
    async signIn({ email, password }) {
      let addr = (email || '').trim();
      if (!addr.includes('@')) {
        const res = await sb.rpc('login_email', { p_username: addr, p_password: password });
        if (res.error && !/Too many tries/i.test(res.error.message || '')) fail(res.error);
        addr = loginEmailResult(res);
      }
      const { error } = await sb.auth.signInWithPassword({ email: addr, password });
      if (error) {
        if (/Email not confirmed/i.test(error.message || '')) throw Object.assign(new AuthError('unconfirmed', 'Confirm your email first: open the link we sent you (check your spam folder too).'), { email: addr });
        fail(error);
      }
      return load();
    },
    async resendConfirmation(email) {
      const { error } = await sb.auth.resend({ type: 'signup', email, options: { emailRedirectTo: emailReturnUrl() } });
      if (error) fail(error);
    },
    async signOut() { await sb.auth.signOut(); return load(); },
    async getDetails() {
      const { data, error } = await sb.from('user_details').select('*').maybeSingle();
      if (error) fail(error);
      return fromRow(data);
    },
    async privacyChoices() {
      const { data, error } = await sb.rpc('my_privacy_choices');
      if (error) fail(error);
      return data;
    },
    async setPrivacyChoice(purpose, decision, version, choiceId) {
      const { error } = await sb.rpc('set_privacy_choice', {
        p_purpose: purpose, p_decision: decision, p_notice_version: version, p_expected_id: choiceId,
      });
      if (error) fail(error);
    },
    async optionalPreferences() {
      const { data, error } = await sb.rpc('my_optional_preferences');
      if (error) fail(error);
      return data[0] || {};
    },
    async saveOptionalPreferences(genres, heardFrom) {
      const { error } = await sb.rpc('save_optional_preferences', { p_genres: genres, p_heard_from: heardFrom });
      if (error) fail(error);
    },
    async onboarding() {
      const { data, error } = await sb.rpc('my_onboarding');
      if (error) fail(error);
      return { fields: (data && data.fields) || {}, answers: (data && data.answers) || null, completed: !!(data && data.completed_account) };
    },
    async saveOnboarding(payload, source) {
      const { data, error } = await sb.rpc('save_my_onboarding', { p_answers: payload, p_source: source });
      if (error) fail(error);
      return data || null;
    },
    async eraseOnboarding() {
      const { error } = await sb.rpc('delete_my_onboarding');
      if (error) fail(error);
    },
    async numsolveSync() {
      const { data, error } = await sb.rpc('my_numsolve');
      if (error) fail(error);
      return data || null;
    },
    async saveNumsolveSync(prefs, progress) {
      const { data, error } = await sb.rpc('save_my_numsolve', { p_prefs: prefs, p_progress: progress });
      if (error) fail(error);
      return data;
    },
    async eraseNumsolveSync() {
      const { error } = await sb.rpc('delete_my_numsolve');
      if (error) fail(error);
    },
    async savePrefs(prefs) {
      const { error } = await sb.from('user_details').update({ prefs }).eq('user_id', state.user.id);
      if (error) fail(error);
    },
    async acceptLegal(version) {
      const { error } = await sb.rpc('accept_legal', { p_version: version });
      if (error) fail(error);
    },
    async changeUsername(name) {
      const { error } = await sb.rpc('change_username', { p_username: name });
      if (error) fail(error);
      return load();
    },
    async changeEmail(email) {
      const { error } = await sb.auth.updateUser({ email }, { emailRedirectTo: emailReturnUrl() });
      if (error) fail(error);
      return `We sent a confirmation link to ${email}. Your email changes once you open it.`;
    },
    async changePassword(password) {
      const { error } = await sb.auth.updateUser({ password });
      if (error) fail(error);
    },
    async myDownloads() {
      const { data, error } = await sb.rpc('my_downloads');
      if (error) fail(error);
      return data;
    },
    async exportData() {
      const { data, error } = await sb.rpc('export_my_data');
      if (error) fail(error);
      return data;
    },
    async deleteAccount() {
      const { data: s } = await sb.auth.getSession();
      const uid = s && s.session && s.session.user && s.session.user.id;
      const { error } = await sb.rpc('delete_my_account');
      if (error) fail(error);
      forgetDevice(uid);
      await sb.auth.signOut();
      return load();
    },
    async resetPassword(email) {
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: emailReturnUrl() });
      if (error) fail(error);
    },
    async usernameAvailable(name) {
      const { data, error } = await sb.rpc('username_available', { p_username: name });
      if (error) fail(error);
      return data;
    },
    async completeSignup(f) {
      // Without a session the call goes out as anon and the database answers "Confirm your email first", which sends
      // people who just confirmed to ask for more emails. Seen live (Dec 2026): confirm link opened on a phone, session
      // gone by the time the form is sent. Say what really happened instead.
      const { data: s } = await sb.auth.getSession();
      if (!s || !s.session) { emit(await load()); throw new AuthError('signed-out', SESSION_ENDED); }
      const { error } = await sb.rpc('complete_account', {
        p_username: f.username, p_terms_version: CONSENT_VERSION, p_terms_accepted: f.termsOk, p_age_ok: f.ageOk,
      });
      // 42501 = the database saw no confirmed signed-in user: the session ended between the check above and the call.
      if (error && error.code === '42501') { emit(await load()); throw new AuthError('signed-out', SESSION_ENDED); }
      if (error) fail(error);
      return load();
    },

  };
}

// ---- Demo (this browser only) ----------------------------------------------------------------------

function demoBackend() {
  const KEY = 'ng_demo_accounts';
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || { users: {}, session: null }; } catch { return { users: {}, session: null }; } };
  const write = (db) => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { /* private mode */ } };
  const hash = async (s) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))), (b) => b.toString(16).padStart(2, '0')).join('');
  const load = async () => {
    const db = read(), u = db.session && db.users[db.session];
    if (!u) return { user: null, profile: null, onboarded: false, backend: 'demo' };
    return { user: { id: u.id, email: u.email, pendingUsername: u.pendingUsername }, profile: u.profile || null, onboarded: !!(u.profile && u.details), backend: 'demo' };
  };
  const me = () => { const db = read(); return db.session ? db.users[db.session] : null; };
  const taken = (db, name, except) => Object.values(db.users).some((u) => u.profile && u.profile.username === name && u.email !== except);
  return {
    client: null, load,
    // Local development only (see DEV_ACCOUNT): creates the dev account once, then signs it in.
    async devLogin() {
      const db = read();
      if (!db.users[DEV_ACCOUNT.email]) {
        const { email, username, survey } = DEV_ACCOUNT;
        db.users[email] = {
          id: crypto.randomUUID(), email, pw: await hash(email + 'dev'), createdAt: new Date().toISOString(),
          profile: { username, display_name: 'Dev' },
          details: { ...pickSurvey(survey), consentVersion: CONSENT_VERSION, consentedAt: new Date().toISOString() },
        };
      }
      db.session = DEV_ACCOUNT.email;
      write(db);
    },
    async signUp({ email, password, username }) {
      email = (email || '').trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new AuthError('bad-email', 'Enter a valid email.');
      if ((password || '').length < 8) throw new AuthError('weak-password', 'Use at least 8 characters.');
      const db = read();
      if (db.users[email]) throw new AuthError('exists', 'An account already uses this email. Log in instead.');
      if (taken(db, (username || '').toLowerCase())) throw new AuthError('username-taken', 'That username is taken.');
      db.users[email] = { id: crypto.randomUUID(), email, pw: await hash(email + password), pendingUsername: username, createdAt: new Date().toISOString() };
      db.session = email; write(db);
      return load();
    },
    async signIn({ email, password }) {
      email = (email || '').trim().toLowerCase();
      const db = read();
      if (!email.includes('@')) {
        const byName = Object.values(db.users).find((x) => x.profile && x.profile.username === email);
        email = byName ? byName.email : '';
      }
      const u = db.users[email];
      if (!u || u.pw !== await hash(email + password)) throw new AuthError('bad-login', 'Wrong username, email or password.');
      db.session = email; write(db);
      return load();
    },
    async signOut() { const db = read(); db.session = null; write(db); return load(); },
    async getDetails() { const u = me(); return u && u.details ? { ...u.details, prefs: u.prefs || {} } : null; },
    async privacyChoices() {
      return ['audience', 'optional_preferences', 'account_activity', 'newsletter', 'game_announcements', 'beta_invitations']
        .map(purpose => ({ purpose, notice_version: 'ng-privacy-v1', decision: me()?.privacy?.[purpose] || null, effective: false, can_grant: false, choice_id: null }));
    },
    async setPrivacyChoice(purpose, decision) {
      const db = read(), u = db.users[db.session];
      if (!u?.details || decision === 'granted') throw new AuthError('unavailable', 'This optional purpose is unavailable for this account.');
      u.privacy = { ...u.privacy, [purpose]: decision };
      write(db);
    },
    async optionalPreferences() { return {}; },
    async saveOptionalPreferences() { throw new AuthError('unavailable', 'Optional preferences are unavailable for this account.'); },
    async savePrefs(prefs) { const db = read(), u = db.users[db.session]; if (u) { u.prefs = prefs; write(db); } },
    async onboarding() { const { DEFAULT_ENABLED } = await onboardingCore(); const u = me(); return { fields: { ...DEFAULT_ENABLED }, answers: (u && u.onboarding) || null, completed: !!(u && u.details) }; },
    async saveOnboarding(payload, source) {
      const { DEFAULT_ENABLED, fromStored, toPayload } = await onboardingCore();
      const db = read(), u = db.users[db.session];
      if (!u || !u.details) throw new AuthError('signed-out', 'Complete your NumGames account first.');
      const clean = toPayload(fromStored(payload), DEFAULT_ENABLED), now = new Date().toISOString();
      u.onboarding = Object.keys(clean).length ? { ...fromStored(clean), source: (u.onboarding && u.onboarding.source) || source, created_at: (u.onboarding && u.onboarding.created_at) || now, updated_at: now } : null;
      write(db);
      return u.onboarding;
    },
    async eraseOnboarding() { const db = read(), u = db.users[db.session]; if (u) { u.onboarding = null; write(db); } },
    async numsolveSync() { const u = me(); return (u && u.numsolve) || null; },
    async saveNumsolveSync(prefs, progress) {
      const db = read(), u = db.users[db.session];
      if (!u || !u.details) throw new AuthError('signed-out', 'Complete your NumGames account first.');
      u.numsolve = { prefs, progress, updated_at: new Date().toISOString() };
      write(db);
      return u.numsolve.updated_at;
    },
    async eraseNumsolveSync() { const db = read(), u = db.users[db.session]; if (u) { u.numsolve = null; write(db); } },
    async acceptLegal(version) { const db = read(), u = db.users[db.session]; if (u && u.details) { u.details.consentVersion = version; write(db); } },
    async changeUsername(name) {
      name = name.toLowerCase();
      const db = read(), u = db.users[db.session];
      if (!USERNAME_RE.test(name)) throw new AuthError('bad-username', 'Usernames are 3 to 20 letters, numbers or _.');
      if (taken(db, name, u.email)) throw new AuthError('username-taken', 'That username is taken.');
      u.profile = { ...u.profile, username: name };
      write(db);
      return load();
    },
    async changeEmail() { throw new AuthError('demo', 'Changing your email works once the site is connected to Supabase.'); },
    async changePassword(password) { const db = read(), u = db.users[db.session]; u.pw = await hash(u.email + password); write(db); },
    async myDownloads() { const u = me(); return (u && u.downloads) || []; },
    async exportData() {
      const u = me();
      return { exported_at: new Date().toISOString(), profile: u.profile, survey: u.details, privacy_choices: u.privacy || {}, prefs: u.prefs || {}, downloads: u.downloads || [], onboarding_answers: u.onboarding || null };
    },
    async deleteAccount() { const db = read(); delete db.users[db.session]; db.session = null; write(db); forgetDevice(null); return load(); },
    async resetPassword() { throw new AuthError('demo', 'Password reset works once the site is connected to Supabase.'); },
    async resendConfirmation() { throw new AuthError('demo', 'Emails work once the site is connected to Supabase.'); },
    async usernameAvailable(name) { return USERNAME_RE.test(name) && !taken(read(), name, read().session); },
    async completeSignup(f) {
      const db = read(), u = db.session && db.users[db.session];
      if (!u) throw new AuthError('signed-out', 'Sign in first.');
      const name = f.username.toLowerCase();
      if (taken(db, name, u.email)) throw new AuthError('username-taken', 'That username is taken.');
      u.profile ||= { username: name, display_name: f.username };
      u.details ||= { ageOk: true, termsOk: true, consentVersion: CONSENT_VERSION, consentedAt: new Date().toISOString() };
      write(db);
      return load();
    },
  };
}
