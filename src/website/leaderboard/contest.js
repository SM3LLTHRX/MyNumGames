// The NumRise contest page: what it shows, as plain data (the app's template prints it; test/contest.test.mjs checks it).
// No framework and no network here. Texts are English; French is in website/i18n/fr.js (exact strings and patterns).
//
// The contest's leaderboard is NumRise's contest board (034_contest_board.sql): normal random towers, verified by replay
// (LEADERBOARD.md), and the database stops writing to it at endsAt. Until 034 is applied the all-time board stands in.
// CONTEST.endsAt (an ISO date in UTC) drives the countdown; endsLabel is the same moment in words, for the rules.
// Without endsAt the page says the date is coming soon.

import { fmt, endsLine } from './view.js';

export const CONTEST = {
  slug: 'numrise',
  title: 'NumRise',
  prize: 'GTA VI',
  endsAt: '2026-12-06T22:59:00Z', // December 6, 2026, 23:59 in Paris (CET = UTC+1). Max, 2026-11-22.
  endsLabel: 'December 6, 2026 at 11:59 pm (Paris time)', // test/contest.test.mjs checks it matches endsAt
  board: 'contest',
  rows: 10, // places the leaderboard shows at first (the board's top_n, so "to reach the top 10" matches)
  allRows: 100, // "View all" lists this many (leaderboard_top returns at most 100, 033_leaderboard_top_100.sql)
  // After endsAt, clicking "Win GTA VI" opens the winner celebration (winner.js). Max decides when it goes: set false.
  celebrate: true,
};

// ---- What the browser player saved (website/emulator, games/numrise/src/platform_web.c) ----

// numrise.sav (games/numrise/src/save.h SaveData): lifetime climb count and best. Offsets follow the struct's
// natural layout: header 8 bytes, 10 records of 12 bytes, then runs, total_floors, total_gems, play_secs, best_score.
export function parseSave(bytes) {
  if (!bytes || bytes.length < 152) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint16(6, true) !== bytes.length) return null;
  return { runs: dv.getUint32(128, true), bestScore: dv.getUint32(144, true), bestFloor: dv.getUint16(148, true) };
}

// The climb that just ended, from the two files. A climb is written into the log only when it is the best of its
// kind (best ever, or best of the last 10 climbs, see runlog_commit), and only those can raise a leaderboard place.
// `slots` is numrise-format.js parseLogFile(log).slots.
// -> { runs, slot, score, floor, recorded: boolean, best: { score, floor } } or null (slot: its index in the log)
export function lastClimb(save, slots = []) {
  if (!save || !save.runs) return null;
  const slot = slots.find((s) => s.used && s.crcOk !== false && s.stamp === save.runs && !s.cseed);
  return {
    runs: save.runs,
    slot: slot ? slot.index : null,
    score: slot ? slot.score : null,
    floor: slot ? slot.floor : null,
    recorded: !!slot,
    best: { score: save.bestScore, floor: save.bestFloor },
  };
}

// ---- Texts ----

// The board the contest page shows: the latest contest board, or the all-time board where none exists yet.
export function contestBoard(boards = []) {
  const contests = boards.filter((b) => b.kind === 'contest').sort((a, b) => String(b.startsAt).localeCompare(String(a.startsAt)));
  return contests[0] || boards.find((b) => b.kind === 'all_time') || null;
}

export const isOver = (contest = CONTEST, now = Date.now()) => !!contest.endsAt && new Date(contest.endsAt).getTime() <= now;

// The winner pop-up is on: the contest has ended and Max has not turned it off (CONTEST.celebrate).
export const celebrating = (contest = CONTEST, now = Date.now()) => !!contest.celebrate && isOver(contest, now);

export function endsText(contest = CONTEST, now = Date.now()) {
  if (!contest.endsAt) return 'End date coming soon';
  if (new Date(contest.endsAt).getTime() <= now) return 'The contest is over';
  return endsLine({ endsAt: contest.endsAt }, now);
}

// The rules' first line: when it ends, in words.
export function endRule(contest = CONTEST) {
  return contest.endsAt && contest.endsLabel ? `The contest ends on ${contest.endsLabel}.` : '';
}

// The card shown when a browser climb ends. Saving is a button the player presses (step 'save'); without an account
// the button leads through creating one, and the climb waits in the browser meanwhile.
//   climb: lastClimb()   user: signed-in username or ''   onboarded: finished the sign-up
//   send: null (not saved yet) or { step: 'checking'|'sending'|'done'|'error', items, error } (sync.sendLogFile)
//   over: the contest has ended (isOver): the score can still go on the all-time and weekly boards
// -> { show, title, line, step: 'none'|'save'|'saving'|'saved'|'error', status, kind: 'info'|'ok'|'error',
//      button: label or '', note }
export function resultView({ climb, user = '', onboarded = false, send = null, lang = 'en', over = false }) {
  if (!climb) return { show: false };
  const out = (step, status, kind = 'info', button = '', note = '') => ({ show: true, title, line, step, status, kind, button, note });
  if (!climb.recorded && !climb.best.score) {
    return { show: true, title: 'Climb over', line: 'No points yet', step: 'none', kind: 'info', button: '', note: '',
      status: 'Jump from platform to platform to score. Press OK (Enter) to climb again.' };
  }
  const isBest = climb.recorded && climb.score != null && climb.score >= climb.best.score;
  const title = isBest ? 'New best!' : 'Climb over';
  const line = climb.recorded
    ? `${fmt(climb.score, lang)} points · floor ${fmt(climb.floor, lang)}`
    : `Your best: ${fmt(climb.best.score, lang)} points · floor ${fmt(climb.best.floor, lang)}`;
  if (!climb.recorded) {
    return out('none', 'Not better than your best of your last 10 climbs, so there is nothing new to save. Press OK (Enter) to climb again.');
  }
  if (!send) {
    const note = !user ? 'You need a free account to be on the leaderboard. Creating one takes a minute, and this score waits for you.'
      : !onboarded ? 'Finish creating your account, then your score is saved.'
      : 'We replay your climb to check it, then it is ranked.';
    return out('save', over ? 'The contest is over, but you can still put this score on the all-time leaderboard.' : 'Put this score on the contest leaderboard.',
      'info', 'Save to the leaderboard', note);
  }
  if (send.step === 'checking' || send.step === 'sending') return out('saving', 'Checking your climb and saving it…');
  if (send.step === 'error') return out('error', send.error || 'Your score could not be saved. Try again.', 'error', 'Try again');
  const items = send.items || [];
  // The contest board's result; before 034 the all-time board stood in for it. After the end there is none.
  const hasContest = items.some((i) => i.kind === 'contest');
  const contestItem = items.find((i) => i.ok && i.kind === (hasContest ? 'contest' : over ? 'none' : 'all_time'));
  const bad = items.find((i) => !i.ok);
  if (over && !contestItem && items.some((i) => i.ok && i.kind === 'all_time')) {
    return out('saved', 'Saved on the all-time leaderboard. The contest is over, so its final standings no longer change.', 'ok');
  }
  if (contestItem && contestItem.outcome === 'improved' && contestItem.place) {
    return out('saved', `Saved! You are #${contestItem.place} on the contest leaderboard.`, 'ok');
  }
  if (contestItem && contestItem.outcome === 'kept') return out('saved', 'Saved. Your best on the contest leaderboard is still higher.', 'ok');
  if (contestItem) return out('saved', contestItem.message, contestItem.outcome === 'duplicate' ? 'error' : 'ok');
  if (bad) return out('error', bad.message, 'error');
  return out('saved', 'Saved.', 'ok');
}

// One leaderboard tab: the contest, this week, or one of the player's groups.
export function tabsView({ boards = [], groups = [], tab = 'contest' }) {
  const out = [];
  if (contestBoard(boards)) out.push({ id: 'contest', label: 'Contest' });
  if (boards.some((b) => b.kind === 'weekly')) out.push({ id: 'weekly', label: 'This week' });
  for (const c of groups) out.push({ id: 'group:' + c.id, label: c.name, group: true });
  const on = out.some((t) => t.id === tab) ? tab : (out[0] ? out[0].id : 'contest');
  return out.map((t) => ({ ...t, on: t.id === on }));
}

// The list for the chosen tab. rows: leaderboard.top() or groups.groupTop() (group rows may have no score yet).
export function rowsView(rows = [], lang = 'en') {
  return rows.map((r) => ({
    place: r.place == null ? '–' : '#' + r.place,
    name: r.username,
    score: r.score == null ? 'No climb yet' : fmt(r.score, lang),
    floor: r.topFloor ? `floor ${fmt(r.topFloor, lang)}` : '',
    me: !!r.me,
  }));
}

// The top 10 at first; "View all" opens the rest of what was loaded (up to the top 100).
//   rows: rowsView() output   expanded: the player pressed "View all"
//   players: how many players the board has (null for a group: its rows are all its members)
// -> { rows, canExpand, canCollapse, expandLabel, collapseLabel, note }
export function listView(rows = [], { expanded = false, players = null, contest = CONTEST, lang = 'en' } = {}) {
  const more = rows.length > contest.rows;
  const total = Math.max(players == null ? rows.length : players, rows.length);
  return {
    rows: more && !expanded ? rows.slice(0, contest.rows) : rows,
    canExpand: more && !expanded,
    canCollapse: more && expanded,
    expandLabel: total > rows.length ? `View the top ${fmt(rows.length, lang)}` : `View all ${fmt(total, lang)}`,
    collapseLabel: `Show only the top ${fmt(contest.rows, lang)}`,
    note: expanded && total > rows.length ? `The top ${fmt(rows.length, lang)} of ${fmt(total, lang)} players.` : '',
  };
}

// "9 climbers" / "1 climber"
export const membersLine = (n, lang = 'en') => `${fmt(n, lang)} ${n === 1 ? 'climber' : 'climbers'}`;

// The invitation shown on a ?group=CODE link before joining.
export function inviteView(invite, groups = []) {
  if (!invite) return { show: false };
  if (invite.missing) return { show: true, title: 'This invite link doesn’t work', text: 'No group has this code. Ask your friend to send the link again.', canJoin: false };
  const already = groups.some((c) => c.code === invite.code);
  return {
    show: true,
    title: already ? `You are in ${invite.name}` : `Join ${invite.name}`,
    text: already ? 'Race your group on its own leaderboard below.' : `${membersLine(invite.members)} already race each other here. Join to see their scores and add yours.`,
    canJoin: !already,
  };
}
