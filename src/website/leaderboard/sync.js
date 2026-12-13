// "Plug in your calculator and your scores are sent."
//
//   1. read the calculator's file system over USB (Calculator.readStorage(), read only)
//   2. find the game's log file, have it verified by replay (the score service, or this page in demo mode)
//   3. send every verified result to the database, which checks the service's signature
//
// Dependencies are passed in so the same flow runs against a real calculator, the fake one in the tests and
// the demo mode: `verify(fileBytes, model) -> results` and `submit(result) -> { outcome, place, ... }`.

import { LOG_FILE, recordsFromStorage } from './numrise-format.js';
import { toBase64 } from './base64.js';

export class SyncError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

// Why a log was refused, in words for a player. Keys are verify.js reasons.
export const REASONS = {
  unreadable_file: 'The score file on the calculator is damaged.',
  damaged: 'This score was damaged on the calculator.',
  unknown_version: 'This version of the game is too old or too new for the leaderboard. Reinstall it from mynumgames.com.',
  bad_log: 'This score could not be read.',
  bad_length: 'This score could not be read.',
  wrong_tower: 'This score does not match its challenge tower.',
  replay_failed: 'This score could not be checked.',
  not_finished: 'This score could not be checked.',
  mismatch: 'This score did not check out when we replayed the climb.',
  no_score: 'There was no score to send.',
};

export const OUTCOMES = {
  improved: 'New best sent!',
  kept: 'Sent. It is not better than your best on this board.',
  duplicate: 'This tower was already submitted by another account.',
  no_board: 'This tower is not on a leaderboard right now.',
  review: 'Sent. A person will look at it before it appears.',
  stale: 'This climb was already counted in an earlier week.',
  already: 'Already sent.',
};

export function remoteVerifier({ userId, fetchFn = (...a) => fetch(...a), url = '/api/scores/verify', slug = 'numrise' }) {
  return async (file, model) => {
    let res;
    try {
      res = await fetchFn(url, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ user: userId, slug, model, storage: toBase64(file) }),
      });
    } catch {
      throw new SyncError('offline', 'Could not reach the score service. Check your connection.');
    }
    if (!res.ok) throw new SyncError('service', res.status === 503 ? 'Scores are not open yet.' : 'The score service answered with an error.');
    return (await res.json()).results;
  };
}

// rpc(name, args) -> { data, error } like supabase-js.
export function remoteSubmitter(rpc) {
  return async (s) => {
    const { data, error } = await rpc('submit_verified_score', {
      p_slug: s.slug, p_code: s.code, p_seed: s.seed, p_ver: s.ver, p_ticks: s.ticks, p_score: s.score, p_floor: s.floor,
      p_log_hash: s.logHash, p_flag: s.flag, p_model: s.model, p_key: s.key, p_sig: s.sig,
      p_log: s.log ? `\\x${[...atob(s.log)].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('')}` : null,
    });
    if (error) throw new SyncError('rejected', error.message);
    return data;
  };
}

const seenKey = (userId) => `ng_scores_seen_${userId}`;
export function loadSeen(userId) {
  try { return new Set(JSON.parse(localStorage.getItem(seenKey(userId))) || []); } catch { return new Set(); }
}
export function saveSeen(userId, seen) {
  try { localStorage.setItem(seenKey(userId), JSON.stringify([...seen].slice(-200))); } catch { /* private mode */ }
}

// -> { found: boolean, items: [{ slot, ok, reason?, message, outcome?, kind?, code?, score?, place?, players?, claimed? }] }
export async function syncScores({ calculator, verify, submit, onStep = () => {}, seen = new Set() }) {
  onStep('reading');
  const { block, size } = await calculator.readStorage();
  const records = recordsFromStorage(block, size);
  if (!records) throw new SyncError('storage', 'The calculator\'s files could not be read.');
  const file = records.get(LOG_FILE);
  if (!file) return { found: false, items: [] };

  return sendLogFile({ file, model: calculator.info.model, verify, submit, onStep, seen });
}

// Checks and sends one log file: a calculator's (above) or the browser player's (the contest page), same rules.
// -> { found: true, items } like syncScores.
export async function sendLogFile({ file, model = null, verify, submit, onStep = () => {}, seen = new Set() }) {
  onStep('checking');
  const results = await verify(file, model);
  const items = [];
  for (const r of results) {
    if (!r.ok) {
      items.push({ slot: r.slot, ok: false, reason: r.reason, message: REASONS[r.reason] || REASONS.bad_log, claimed: r.claimed });
      continue;
    }
    const s = r.submit;
    if (seen.has(s.logHash)) {
      items.push({ slot: r.slot, ok: true, outcome: 'already', message: OUTCOMES.already, score: s.score, code: s.code });
      continue;
    }
    onStep('sending');
    const out = await submit(s); // { results: [{ kind: 'weekly' | 'all_time' | 'contest' | 'none', outcome, score, place, players }] }
    if (out.results.some((x) => x.outcome !== 'no_board')) seen.add(s.logHash);
    for (const x of out.results) {
      items.push({
        slot: r.slot, ok: true, outcome: x.outcome, message: OUTCOMES[x.outcome] || x.outcome, kind: x.kind,
        score: x.score ?? s.score, place: x.place ?? null, players: x.players ?? null, reasons: r.reasons,
      });
    }
  }
  onStep('done');
  return { found: true, items };
}
