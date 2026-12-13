// Sends the two forms to the numgames schema through Supabase's REST API (PostgREST).
// Uses only fetch and only the project's PUBLIC (publishable) key: what it may do is decided by
// the row level security in db/numgames/002_rls.sql, not by this file.
//
//   const client = new FormsClient({ url: 'https://<ref>.supabase.co', key: 'sb_publishable_...' });
//   await client.submit('bug', { payload, gameSlug });   // resolves, or throws FormError
//   await client.submit('request', { payload }, { accessToken });   // forms with `account: true` need the user's session
//
// The key goes on the `apikey` header only. Supabase rejects publishable keys sent as
// "Authorization: Bearer ...". The signed-in user's access token (a JWT) does go there: the database then
// runs as that user, and fills user_id from it (the client never sends a user id).

import { FORMS } from './schema.js';

export class FormError extends Error {
  // code: 'offline' | 'busy' | 'rate-limit' | 'game-not-found' | 'rejected' | 'invalid'
  //       | 'not-ready' | 'server' | 'not-configured' | 'signed-out'
  constructor(code, message, detail) {
    super(message);
    this.name = 'FormError';
    this.code = code;
    this.detail = detail;
  }
}

const MESSAGES = {
  offline: "Couldn't reach the server. Check your connection and try again. Nothing you typed is lost.",
  busy: 'The server is busy. Wait a moment and try again.',
  'rate-limit': "You've sent a lot in the last hour. Please try again a bit later.",
  'game-not-found': "We can't find that game. Pick another one from the list.",
  rejected: "The server didn't accept this. If it was a bug report, the game may not be open for reports right now.",
  invalid: 'Some of your answers were not accepted. Check the form and try again.',
  'not-ready': "The form isn't switched on yet. Please try again later.",
  server: 'Something went wrong on our side. Try again in a minute.',
  'not-configured': "The forms aren't connected to the database yet.",
  'signed-out': 'You need to be logged in to send this. Log in again: what you typed is kept.',
};
export const errorMessage = (code) => MESSAGES[code] ?? MESSAGES.server;

export class FormsClient {
  #url;
  #key;
  #fetch;
  #schema;
  #timeoutMs;
  #games = new Map();

  constructor({ url, key, fetchImpl = globalThis.fetch, schema = 'numgames', timeoutMs = 15000 } = {}) {
    if (!url || !key) throw new FormError('not-configured', errorMessage('not-configured'));
    this.#url = String(url).replace(/\/+$/, '');
    this.#key = key;
    // Called as a plain function. A browser's fetch throws "Illegal invocation" when it is called as a
    // method of another object, and this.#fetch(...) would make the client that object.
    this.#fetch = (...args) => fetchImpl(...args);
    this.#schema = schema;
    this.#timeoutMs = timeoutMs;
  }

  // Public game slug -> game id. Goes through the same row level security as everything else, so a
  // draft game is "not found" here.
  async resolveGame(slug) {
    if (this.#games.has(slug)) return this.#games.get(slug);
    const res = await this.#request('GET', `/rest/v1/games?select=id&slug=eq.${encodeURIComponent(slug)}&limit=1`, undefined, 'Accept-Profile');
    const rows = await res.json().catch(() => []);
    if (!Array.isArray(rows) || !rows[0]?.id) throw new FormError('game-not-found', errorMessage('game-not-found'));
    this.#games.set(slug, rows[0].id);
    return rows[0].id;
  }

  // formId: 'request' | 'bug'. `payload` has database column names (see validate() in schema.js).
  // `accessToken`: the signed-in user's Supabase access token. Required by forms marked `account: true`; without
  // it nothing is sent. The database checks it again (db/numgames/021_game_request_account.sql).
  async submit(formId, { payload, gameSlug } = {}, { accessToken } = {}) {
    const form = FORMS[formId];
    if (!form) throw new RangeError(`Unknown form ${formId}`);
    if (form.account && !accessToken) throw new FormError('signed-out', errorMessage('signed-out'));
    const row = { ...payload };
    delete row.user_id; // never chosen by the browser: the database takes it from the session
    if (formId === 'bug') row.game_id = await this.resolveGame(gameSlug);
    await this.#request('POST', `/rest/v1/${form.table}`, row, 'Content-Profile', form.account ? accessToken : undefined);
  }

  async #request(method, path, body, profileHeader, accessToken) {
    const headers = { apikey: this.#key, [profileHeader]: this.#schema };
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      headers.Prefer = 'return=minimal'; // nobody can read these tables back, so don't ask for the row
    }
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), this.#timeoutMs) : null;
    let res;
    try {
      res = await this.#fetch(this.#url + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: ctl?.signal });
    } catch (e) {
      throw new FormError('offline', errorMessage('offline'), String(e?.message ?? e));
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (res.ok) return res;
    throw await explain(res, !!accessToken);
  }
}

// PostgREST answers errors as { code, message, details, hint }. Map them to something a student can act on.
// `withSession`: the request carried the user's access token (a form that needs an account).
async function explain(res, withSession = false) {
  const info = await res.json().catch(() => ({}));
  const code = String(info.code ?? '');
  const detail = `${res.status} ${code} ${info.message ?? ''}`.trim();
  const fail = (c) => new FormError(c, errorMessage(c), detail);

  if (res.status === 429) return fail('busy');
  if (code === 'P0001' && /too many/i.test(info.message ?? '')) return fail('rate-limit');
  // With a session: an expired or invalid token (PGRST301 / PGRST303, or Supabase's "JWT expired"), or a row the
  // policy refused because the account is not a finished Num Games account. Either way: log in again.
  if (withSession && (code === 'PGRST301' || code === 'PGRST303' || code === '42501' || /jwt/i.test(info.message ?? ''))) return fail('signed-out');
  // Row level security or a missing grant. PostgREST answers 401 or 403 depending on who is asking,
  // so the SQL error code decides, before the status does.
  if (code === '42501') return fail('rejected');
  // Schema not exposed (PGRST106) or table not found: the dashboard setting or the SQL isn't done yet.
  if (code === 'PGRST106' || code === 'PGRST205' || code === '42P01' || res.status === 404) return fail('not-ready');
  // Bad or missing API key.
  if (code.startsWith('PGRST3') || res.status === 401) return fail('not-ready');
  if (res.status === 403) return fail('rejected');
  // Check, enum, foreign key and not-null violations, malformed input.
  if (/^(23|22)/.test(code) || res.status === 400) return fail('invalid');
  return fail('server');
}
