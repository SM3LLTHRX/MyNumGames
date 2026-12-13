// Groups: friends' private leaderboards (db/numgames/031_groups.sql). Create one with a name, share its code or link,
// and every member's best climb shows on the group's board. With Supabase (website/config.local.js) everything goes
// through the numgames.*group* functions; without it, demo mode keeps groups in this browser only (no made-up players:
// a demo group holds the people who joined it in this browser).

import * as auth from '/website/accounts/auth.js';
import { capabilities } from '/website/accounts/capabilities.js';
import { LeaderboardError } from './leaderboard.js';

const sb = () => auth.client();
const fail = (error) => { throw new LeaderboardError(error.message || String(error)); };
const one = (data) => (Array.isArray(data) ? data[0] : data) || null;

// "abc-d23" -> "ABCD23"; '' when it can't be a code.
export function cleanCode(text) {
  const c = String(text || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return /^[A-HJ-NP-Z2-9]{6}$/.test(c) ? c : '';
}

// The link a player shares. Share URLs always use the real domain, except on a developer's own computer.
export function inviteLink(code, { lang = 'en', origin = globalThis.location?.origin } = {}) {
  const local = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(origin || '');
  const base = local ? origin : 'https://mynumgames.com';
  return `${base}/?group=${encodeURIComponent(code)}${lang === 'fr' ? '&lang=fr' : ''}`;
}

const mapGroup = (c) => ({ id: c.group_id, name: c.name, code: c.code, members: Number(c.members) || 0, isOwner: !!c.is_owner });

// Groups is an optional feature (website/accounts/capabilities.js): ONE availability state drives the Groups section,
// the invite card of a ?group= link and the "Groups" button after a saved score. The page shows them only when
// available() is true; check() asks the database (group_preview is open to anon, so it works logged out too). Missing
// functions (031 not applied) hide Groups for good; a failure or a timeout hides it until a retry (retryIn()).
// Demo mode (no database) always has Groups.
export const available = () => !sb() || capabilities.available('groups') === true;
export const retryIn = () => (sb() ? capabilities.retryIn('groups') : 0);

export async function check() {
  if (!sb() || capabilities.available('groups') === true) return available();
  await capabilities.run('groups', async () => {
    const { error } = await sb().rpc('group_preview', { p_code: '' });
    if (error) throw error;
  });
  return available();
}

// -> [{ id, name, code, members, isOwner }]; [] when Groups is unavailable or the call fails.
export async function myGroups() {
  if (!auth.current().user) return [];
  if (!sb()) return demo.mine();
  return capabilities.run('groups', async () => {
    const { data, error } = await sb().rpc('my_groups');
    if (error) throw error;
    return (data || []).map(mapGroup);
  }, { fallback: [] });
}

export async function createGroup(name) {
  if (!sb()) return demo.create(name);
  const { data, error } = await sb().rpc('create_group', { p_name: name });
  if (error) fail(error);
  const c = one(data);
  return { id: c.group_id, name: c.name, code: c.code, members: 1, isOwner: true };
}

export async function joinGroup(code) {
  if (!sb()) return demo.join(code);
  const { data, error } = await sb().rpc('join_group', { p_code: code });
  if (error) fail(error);
  const c = one(data);
  return { id: c.group_id, name: c.name, members: Number(c.members) || 0 };
}

export async function leaveGroup(id) {
  if (!sb()) return demo.leave(id);
  const { error } = await sb().rpc('leave_group', { p_group: id });
  if (error) fail(error);
  return true;
}

// What an invite link shows before joining: { name, members }, null (no group has this code), or undefined when
// Groups is unavailable (the page then shows no invite card at all, never a false "no group has this code").
export async function preview(code) {
  if (!cleanCode(code)) return null;
  if (!sb()) return demo.preview(code);
  return capabilities.run('groups', async () => {
    const { data, error } = await sb().rpc('group_preview', { p_code: code });
    if (error) throw error;
    const c = one(data);
    return c ? { name: c.name, members: Number(c.members) || 0 } : null;
  }, { fallback: undefined });
}

// A group's board on one leaderboard: [{ place, username, score, topFloor, me }] (place and score null = no climb yet).
export async function groupTop(groupId, board) {
  if (!sb()) return demo.top(groupId, board);
  const { data, error } = await sb().rpc('group_top', { p_group: groupId, p_board: board.id });
  if (error) fail(error);
  return (data || []).map((r) => ({ place: r.place, username: r.username, score: r.score, topFloor: r.top_floor, me: !!r.is_me }));
}

// ---- Demo (this browser only) ----------------------------------------------------------------------

const KEY = 'ng_demo_groups';
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const write = (db) => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { /* private mode */ } };
const me = () => { const s = auth.current(); return s.profile && s.profile.username; };
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const need = () => { if (!me()) throw new LeaderboardError('Log in first.'); return me(); };
const tidy = (name) => String(name || '').replace(/\s+/g, ' ').trim();

const demo = {
  mine() {
    const u = me();
    return Object.values(read()).filter((c) => c.members.includes(u))
      .map((c) => ({ id: c.code, name: c.name, code: c.code, members: c.members.length, isOwner: c.owner === u }));
  },
  create(name) {
    const u = need(), n = tidy(name);
    if (n.length < 2 || n.length > 32 || /[<>]/.test(n)) throw new LeaderboardError('A group name is 2 to 32 characters.');
    const db = read();
    let code;
    do code = Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => ALPHABET[b % 32]).join(''); while (db[code]);
    db[code] = { code, name: n, owner: u, members: [u] };
    write(db);
    return { id: code, name: n, code, members: 1, isOwner: true };
  },
  join(code) {
    const u = need(), db = read(), c = db[cleanCode(code)];
    if (!c) throw new LeaderboardError('No group has this code. Check it with the person who sent it.');
    if (!c.members.includes(u)) c.members.push(u);
    write(db);
    return { id: c.code, name: c.name, members: c.members.length };
  },
  leave(id) {
    const u = need(), db = read(), c = db[id];
    if (!c) return false;
    c.members = c.members.filter((m) => m !== u);
    if (!c.members.length) delete db[id];
    else if (c.owner === u) c.owner = c.members[0];
    write(db);
    return true;
  },
  preview(code) {
    const c = read()[cleanCode(code)];
    return c ? { name: c.name, members: c.members.length } : null;
  },
  top(groupId, board) {
    const c = read()[groupId];
    if (!c) return [];
    let scores = {};
    try { scores = (JSON.parse(localStorage.getItem('ng_demo_scores')) || { scores: {} }).scores[board.id] || {}; } catch { /* none */ }
    const rows = c.members.map((u) => ({ username: u, score: scores[u] ? scores[u].score : null, topFloor: scores[u] ? scores[u].topFloor : null, me: u === me() }))
      .sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.username.localeCompare(b.username));
    let place = 0;
    return rows.map((r) => ({ ...r, place: r.score == null ? null : ++place }));
  },
};
