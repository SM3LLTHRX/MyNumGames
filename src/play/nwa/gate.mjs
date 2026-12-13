// The account gate for playing a game's real .nwa (?engine=nwa). Rule (Max, 2026-11-29): playing needs a finished
// Num Games account (signed in + survey done), the same rule as downloads. The database enforces it: the .nwa comes
// from the private bucket `numgames-builds`, whose read policy (db/numgames/003_storage.sql) only lets a signed-in user
// with a user_details row read builds of published games. A play is not a download: no log_download, no count.
//
// Demo mode (no website/config.local.js, local development): demo accounts, and the repository's copy of the build.

export class GateError extends Error {
  /** code: 'signup' | 'survey' | 'expired' (session gone) | 'missing' (not in the bucket) | 'bad-file' | 'error' */
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

/** 'ok', 'signup' (no account) or 'survey' (account, sign-up not finished): same as website/accounts/app-gate.js. */
export function accountState(auth) {
  const st = auth && auth.current();
  if (!st || !st.user) return 'signup';
  return st.onboarded ? 'ok' : 'survey';
}

const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

/**
 * The bytes of `game`'s .nwa (an entry of games.json: key, size, sha256) for the signed-in player.
 * @param {object} auth  website/accounts/auth.js (current, client, accessToken), or null when it could not load
 */
export async function fetchNwa(game, auth, { fetcher = fetch, cryptoApi = crypto, demoBase = '/db/numgames/files/' } = {}) {
  if (!auth) throw new GateError('error', 'accounts unavailable');
  const state = accountState(auth);
  if (state !== 'ok') throw new GateError(state);
  let bytes;
  const sb = auth.client();
  if (sb) {
    if (!(await auth.accessToken())) throw new GateError('expired');
    const file = await sb.storage.from('numgames-builds').download(game.key);
    if (file.error) {
      const m = file.error.message || String(file.error);
      throw new GateError(/not found/i.test(m) ? 'missing' : 'error', m);
    }
    if (!file.data || typeof file.data.arrayBuffer !== 'function') throw new GateError('bad-file');
    bytes = await file.data.arrayBuffer();
  } else {
    const res = await fetcher(demoBase + game.key);
    if (!res.ok) throw new GateError(res.status === 404 ? 'missing' : 'error', `HTTP ${res.status}`);
    bytes = await res.arrayBuffer();
  }
  if (bytes.byteLength !== game.size || hex(await cryptoApi.subtle.digest('SHA-256', bytes)) !== game.sha256) {
    throw new GateError('bad-file');
  }
  return bytes;
}
