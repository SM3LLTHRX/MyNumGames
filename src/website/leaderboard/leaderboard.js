// Leaderboards, read from the database (never invented).
//
// With Supabase (website/config.local.js present): numgames.leaderboard_boards / leaderboard_top / my_standing /
// leaderboard_winners (db/numgames/013_leaderboards.sql). Without it, demo mode keeps the signed-in player's own
// scores in this browser only: a leaderboard with one name on it, never made-up players.

import * as auth from '/website/accounts/auth.js';
import { CONTEST } from './contest.js';

export class LeaderboardError extends Error {}

const sb = () => auth.client();
const fail = (error) => { throw new LeaderboardError(error.message || String(error)); };

// Games that have a leaderboard (slug -> label). The database decides what is real; this list only keeps
// the site from asking about games that never will.
export const SCORE_GAMES = { numrise: { title: 'NumRise', unit: 'points' } };

// -> [{ id, kind: 'all_time'|'weekly'|'contest', startsAt, endsAt, players, topN, unit }]
export async function boards(slug) {
  if (!sb()) return demoBoards(slug);
  const { data, error } = await sb().rpc('leaderboard_boards', { p_slug: slug });
  if (error) fail(error);
  return (data || []).map((b) => ({
    id: b.board_id, kind: b.kind, startsAt: b.starts_at, endsAt: b.ends_at,
    players: Number(b.players) || 0, topN: Number(b.top_n) || 10, unit: b.unit,
  }));
}

// -> [{ place, username, score, topFloor, achievedAt, me }]
export async function top(board, limit = board.topN || 10) {
  if (!sb()) return demoTop(board, limit);
  const { data, error } = await sb().rpc('leaderboard_top', { p_board: board.id, p_limit: limit });
  if (error) fail(error);
  return (data || []).map((r) => ({ place: r.place, username: r.username, score: r.score, topFloor: r.top_floor, achievedAt: r.achieved_at, me: !!r.is_me }));
}

// The signed-in player's own row, or null: { place, score, topFloor, players, toPass, toTop, status }.
// place is null while the score waits for review (status 'review').
export async function standing(board) {
  if (!auth.current().user) return null;
  if (!sb()) return demoStanding(board);
  const { data, error } = await sb().rpc('my_standing', { p_board: board.id });
  if (error) fail(error);
  const r = (data || [])[0];
  return r ? { place: r.place, score: r.score, topFloor: r.top_floor, players: r.players, toPass: r.to_pass, toTop: r.to_top, status: r.status } : null;
}

// Podiums of the last finished weeks: [{ boardId, startsAt, place, username, score }]
export async function winners(slug, weeks = 8) {
  if (!sb()) return [];
  const { data, error } = await sb().rpc('leaderboard_winners', { p_slug: slug, p_weeks: weeks });
  if (error) fail(error);
  return (data || []).map((r) => ({ boardId: r.board_id, startsAt: r.starts_at, place: r.place, username: r.username, score: r.score }));
}

// Let the player choose whether public score lists show their username.
export async function setPublic(show) {
  const user = auth.current().user;
  if (!user) throw new LeaderboardError('Log in first.');
  if (!sb()) { demoPrefs({ show: !!show }); return; }
  const { error } = await sb().from('profiles').update({ show_on_leaderboards: !!show }).eq('user_id', user.id);
  if (error) fail(error);
}

export async function isPublic() {
  const user = auth.current().user;
  if (!user) return false;
  if (!sb()) return demoPrefs().show === true;
  const { data, error } = await sb().from('profiles').select('show_on_leaderboards').eq('user_id', user.id).maybeSingle();
  if (error) fail(error);
  return data?.show_on_leaderboards === true;
}

// ---- Weeks, shared by the demo and the pages ----

export const WEEK_MS = 7 * 86400e3;
export function weekStart(now = Date.now()) {
  const d = new Date(now);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day);
}
// "ends in 3 d 4 h" / "ends in 5 h 12 min" / "ended"
export function timeLeft(endsAt, now = Date.now()) {
  const ms = new Date(endsAt).getTime() - now;
  if (ms <= 0) return null;
  const min = Math.floor(ms / 60000), h = Math.floor(min / 60), d = Math.floor(h / 24);
  return d >= 1 ? { d, h: h % 24 } : { h, min: min % 60 };
}

// ---- Demo (this browser only) ----------------------------------------------------------------------

const KEY = 'ng_demo_scores';
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || { scores: {}, prefs: {} }; } catch { return { scores: {}, prefs: {} }; } };
const write = (db) => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { /* private mode */ } };
const me = () => { const s = auth.current(); return s.profile && s.profile.username; };

function demoPrefs(set) {
  const db = read();
  if (set) { db.prefs[me()] = { ...(db.prefs[me()] || {}), ...set }; write(db); }
  return db.prefs[me()] || {};
}

function demoBoards(slug) {
  if (!SCORE_GAMES[slug]) return [];
  // Like the database: the first board is a launch week of two weeks, then one week at a time.
  let first = NaN;
  try { first = Number(localStorage.getItem('ng_demo_lb_first')); if (!first) { first = weekStart(); localStorage.setItem('ng_demo_lb_first', String(first)); } } catch { first = weekStart(); }
  const now = weekStart();
  const launch = now < first + 2 * WEEK_MS;
  const start = launch ? first : now, len = launch ? 2 * WEEK_MS : WEEK_MS;
  const players = (id) => Object.keys(read().scores[id] || {}).length;
  return [
    { id: `${slug}:all`, kind: 'all_time', startsAt: null, endsAt: null, players: players(`${slug}:all`), topN: 10, unit: 'points' },
    { id: `${slug}:w${start}`, kind: 'weekly', startsAt: new Date(start).toISOString(), endsAt: new Date(start + len).toISOString(),
      players: players(`${slug}:w${start}`), topN: 10, unit: 'points' },
    // Like 034_contest_board.sql: the contest's own board, which stops taking scores at its end.
    ...(slug === CONTEST.slug && CONTEST.endsAt ? [{ id: `${slug}:contest`, kind: 'contest', startsAt: '2026-11-22T00:00:00.000Z',
      endsAt: CONTEST.endsAt, players: players(`${slug}:contest`), topN: 10, unit: 'points' }] : []),
  ];
}
function demoRows(board) {
  return Object.entries(read().scores[board.id] || {})
    .map(([username, r]) => ({ username, ...r }))
    .sort((a, b) => b.score - a.score || (a.achievedAt < b.achievedAt ? -1 : 1));
}
function demoTop(board, limit) {
  const { prefs = {} } = read(), viewer = me();
  return demoRows(board).slice(0, limit).map((r, i) => ({
    place: i + 1, username: r.username === viewer || prefs[r.username]?.show ? r.username : 'anonymous',
    score: r.score, topFloor: r.topFloor, achievedAt: r.achievedAt, me: r.username === viewer,
  }));
}
function demoStanding(board) {
  const rows = demoRows(board), i = rows.findIndex((r) => r.username === me());
  if (i < 0) return null;
  const topN = board.topN || 10;
  return {
    place: i + 1, score: rows[i].score, topFloor: rows[i].topFloor, players: rows.length, status: 'ok',
    toPass: i === 0 ? 0 : rows[i - 1].score - rows[i].score + 1,
    toTop: i < topN ? 0 : rows[topN - 1].score - rows[i].score + 1,
  };
}
// Used by sync.js when there is no database: records a verified result locally.
export function demoRecord(boardId, { score, topFloor }) {
  const user = me();
  if (!user) throw new LeaderboardError('Log in to send your scores.');
  const db = read();
  const rows = (db.scores[boardId] ||= {});
  const old = rows[user];
  if (old && old.score >= score) return { outcome: 'kept', score: old.score };
  rows[user] = { score, topFloor, achievedAt: new Date().toISOString() };
  write(db);
  return { outcome: 'improved', score };
}

// Used by sync.js's `submit` when there is no database: records a verified climb on the boards and answers like
// submit_verified_score() does. (No "stale" check here: demo mode is only for trying the flow.)
export async function demoSubmit(s) {
  if (s.code !== 0) return { results: [{ kind: 'none', outcome: 'no_board' }] };
  const now = Date.now();
  const open = demoBoards(s.slug).filter((b) => !b.endsAt || (new Date(b.startsAt).getTime() <= now && now < new Date(b.endsAt).getTime()));
  const results = open.reverse().map((board) => {
    const r = demoRecord(board.id, { score: s.score, topFloor: s.floor });
    const std = demoStanding(board);
    return { kind: board.kind, outcome: r.outcome, score: r.score, place: std && std.place, players: std && std.players };
  });
  return { results };
}
export { demoBoards };
