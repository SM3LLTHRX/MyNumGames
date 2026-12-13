// NumSolve's settings and practice counters on more than one device (spec §46, "synchronisation des préférences").
// Two ways, both carrying only settings and counters, never an exercise, an answer or the imported list:
//   - a transfer link (#transfer=…, a fragment the browser never sends to the server) that needs no account or server;
//   - account sync (db/numgames/058_numsolve_sync.sql, privacy policy 2026-12-05), opt-in on the page
//     (db/numgames/runbooks/numsolve-sync.md).
// The checks below are the same as save_my_numsolve()'s, so what the page accepts the database accepts too.

export const PREF_KEYS = ['level', 'detail', 'angle', 'complex', 'hints', 'diff', 'adapt', 'kind', 'calc'];
const CALC_KEYS = ['level', 'theme', 'angle', 'detail', 'learn'];
const COUNTERS = ['n', 'ok', 'streak', 'miss', 'hard'];
const KIND = /^[a-z0-9]{1,12}$/;
const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const num = (x, lo, hi) => typeof x === 'number' && Number.isFinite(x) && x >= lo && x <= hi;

// the settings worth carrying, from the page's saved state (anything else is dropped)
export function pickPrefs(state) {
  const out = {};
  for (const k of PREF_KEYS) if (state[k] !== undefined) out[k] = k === 'calc' && isObj(state.calc) ? Object.fromEntries(CALC_KEYS.filter((c) => state.calc[c] !== undefined).map((c) => [c, state.calc[c]])) : state[k];
  return out;
}

export function validPrefs(p) {
  if (!isObj(p) || JSON.stringify(p).length > 1500) return false;
  return Object.entries(p).every(([k, v]) => {
    if (k === 'level' || k === 'detail' || k === 'diff') return num(v, -1, 64);
    if (k === 'angle') return v === 'rad' || v === 'deg';
    if (k === 'complex' || k === 'hints' || k === 'adapt') return typeof v === 'boolean';
    if (k === 'kind') return typeof v === 'string' && /^[a-z0-9]{0,12}$/.test(v);
    if (k === 'calc') return isObj(v) && Object.keys(v).every((c) => CALC_KEYS.includes(c)) && JSON.stringify(v).length <= 400;
    return false;
  });
}

export function validProgress(p) {
  if (!isObj(p) || Object.keys(p).length > 40 || JSON.stringify(p).length > 6000) return false;
  return Object.entries(p).every(([k, v]) => KIND.test(k) && isObj(v)
    && Object.entries(v).every(([c, n]) => COUNTERS.includes(c) && Number.isInteger(n) && n >= 0 && n <= 1e6));
}

// Two devices practised separately: per kind keep the record with more exercises (then more right answers). Counters
// can't be added up, because a transfer done twice would count the same exercises twice.
export function mergeProgress(a = {}, b = {}) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) {
    const mine = out[k];
    if (!mine || (v.n ?? 0) > (mine.n ?? 0) || ((v.n ?? 0) === (mine.n ?? 0) && (v.ok ?? 0) > (mine.ok ?? 0))) out[k] = v;
  }
  return out;
}

const b64url = (s) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (s) => decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))));

export function encodeTransfer(prefs, progress) {
  return b64url(JSON.stringify({ v: 1, prefs, progress }));
}

// null when the text isn't a transfer this page made (wrong version, extra keys, bad values)
export function decodeTransfer(code) {
  try {
    if (typeof code !== 'string' || code.length > 12000 || !/^[A-Za-z0-9_-]+$/.test(code)) return null;
    const d = JSON.parse(unb64url(code));
    if (!isObj(d) || d.v !== 1 || !validPrefs(d.prefs) || !validProgress(d.progress)) return null;
    return { prefs: d.prefs, progress: d.progress };
  } catch { return null; }
}

// Account sync (PREPARED, see the top of this file). api = { get() -> row | null, save(prefs, progress) }. Counters are
// merged (mergeProgress); settings come from the account only the first time this device links, so a device keeps its
// own class and detail level afterwards. Returns what the page should keep.
export async function syncWithAccount(api, { prefs, progress, linked }) {
  const remote = await api.get();
  const theirs = remote && validProgress(remote.progress) ? remote.progress : {};
  const merged = mergeProgress(progress, theirs);
  const usePrefs = !linked && remote && validPrefs(remote.prefs) ? { ...prefs, ...remote.prefs } : prefs;
  await api.save(usePrefs, merged);
  return { prefs: usePrefs, progress: merged };
}
