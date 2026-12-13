// What the leaderboard panel shows, as plain data. No framework, no network: the app's template just prints this,
// and test/view.test.mjs checks every case (logged out, not ranked, top 10, far down, waiting for review, empty week).
//
// The texts are English; the French versions are in website/i18n/fr.js (exact strings and patterns). Keep a
// sentence's wording stable if a French pattern depends on it.

const nf = (lang) => new Intl.NumberFormat(lang === 'fr' ? 'fr-FR' : 'en-US');
export const fmt = (n, lang = 'en') => nf(lang).format(n);
const plural = (n, one, many) => (n === 1 ? one : many);

// "Ends in 3 d 4 h" / "Ends in 5 h 12 min" / "Closed". `board.endsAt` is an ISO date or null (all-time).
export function endsLine(board, now = Date.now()) {
  if (!board || !board.endsAt) return '';
  const ms = new Date(board.endsAt).getTime() - now;
  if (ms <= 0) return 'Closed';
  const min = Math.floor(ms / 60000), h = Math.floor(min / 60), d = Math.floor(h / 24);
  return d >= 1 ? `Ends in ${d} d ${h % 24} h` : `Ends in ${h} h ${min % 60} min`;
}

// What to tell the player about their own place. `std` is leaderboard.standing(): { place, score, players, toPass, toTop, status }.
export function standingLines(std, topN, lang = 'en') {
  if (!std) return [];
  if (std.status === 'review') return ['Your score is being checked. It will show up soon.'];
  if (std.place === 1) return ['You are in first place!'];
  const out = [`${fmt(std.toPass, lang)} ${plural(std.toPass, 'point', 'points')} to pass #${std.place - 1}`];
  if (std.toTop > 0) out.push(`${fmt(std.toTop, lang)} ${plural(std.toTop, 'point', 'points')} to reach the top ${topN}`);
  else out.push(`You are in the top ${topN}!`);
  return out;
}

// Everything the panel needs.
//   game: { slug, title }   boards: leaderboard.boards()   tab: 'weekly' | 'all'
//   rows: leaderboard.top() of the shown board   std: leaderboard.standing() of it (or null)
//   user: the signed-in username or ''   loading / err: load state
export function boardView({ game, boards = [], tab = 'weekly', rows = [], std = null, user = '', now = Date.now(), lang = 'en', loading = false, err = '' }) {
  const weekly = boards.find((b) => b.kind === 'weekly') || null;
  const all = boards.find((b) => b.kind === 'all_time') || null;
  const tabName = tab === 'weekly' && weekly ? 'weekly' : 'all';
  const board = tabName === 'weekly' ? weekly : all;
  const topN = (board && board.topN) || 10;
  const tabs = [];
  if (weekly) tabs.push({ id: 'weekly', label: 'This week', on: tabName === 'weekly' });
  if (all) tabs.push({ id: 'all', label: 'All time', on: tabName === 'all' });

  const shown = rows.slice(0, topN).map((r) => ({
    place: r.place, name: r.username, score: fmt(r.score, lang), floor: r.topFloor ? `floor ${r.topFloor}` : '', me: !!r.me,
  }));
  const meInList = shown.some((r) => r.me);
  const ranked = !!std && std.place != null && std.status === 'ok';
  const far = ranked && !meInList && std.place > topN;
  const meRow = far ? { place: std.place, name: user || 'You', score: fmt(std.score, lang), floor: std.topFloor ? `floor ${std.topFloor}` : '', me: true } : null;

  let cta = null;
  if (!user) cta = { kind: 'login', text: 'Log in to see where you stand.', button: 'Log in' };
  else if (!std) cta = { kind: 'play', text: `You are not ranked yet. Play ${game.title}, then plug your calculator into this page.`, button: '' };

  const players = board ? board.players : 0;
  return {
    show: !!game && (boards.length > 0 || loading || !!err),
    title: `${game.title} leaderboard`,
    badge: 'Game of the week',
    featuredLine: `This week's game is ${game.title}. A new leaderboard starts every Monday.`,
    tabs, tab: tabName, isWeekly: tabName === 'weekly',
    endsLine: tabName === 'weekly' ? endsLine(weekly, now) : '',
    howLine: tabName === 'weekly' && weekly
      ? `Your best climb this week, on the normal random towers. Play ${game.title} and plug your calculator into this page: your score is sent automatically.`
      : `Your best climb ever, on the normal random towers. Play ${game.title} and plug your calculator into this page: your score is sent automatically.`,
    playersLine: board ? `${fmt(players, lang)} ${plural(players, 'player', 'players')}` : '',
    rows: shown, hasRows: shown.length > 0, meRow, hasMeRow: !!meRow,
    empty: !loading && !err && board && shown.length === 0,
    emptyMsg: tabName === 'weekly' && weekly ? 'No scores yet this week. Be the first!' : 'No scores yet. Be the first!',
    loadMsg: loading ? 'Loading the leaderboard…' : err ? 'The leaderboard could not load. Try again later.' : '',
    standing: standingLines(std, topN, lang), hasStanding: ranked || (!!std && std.status === 'review'),
    cta, hasCta: !!cta,
    topN: String(topN),
  };
}

// What the sync panel shows while and after a calculator is read. `sync` is { step, items, error }.
export function syncView(sync, lang = 'en') {
  if (!sync) return { show: false };
  const labels = { reading: 'Reading your calculator…', checking: 'Checking your climbs…', sending: 'Sending your scores…', done: '' };
  const items = (sync.items || []).map((i) => ({
    ok: i.ok,
    label: !i.ok ? 'Not sent' : i.kind === 'weekly' ? 'This week' : i.kind === 'all_time' ? 'All time' : i.kind === 'contest' ? 'Contest' : 'Not on a leaderboard',
    score: i.ok && i.score != null ? fmt(i.score, lang) : '',
    text: i.message + (i.ok && i.place ? ` You are #${i.place}${i.players ? ` of ${i.players}` : ''}.` : ''),
  }));
  const none = sync.step === 'done' && sync.found === false;
  return {
    show: true,
    busy: ['reading', 'checking', 'sending'].includes(sync.step),
    status: sync.error || labels[sync.step] || (none ? 'No NumRise scores on this calculator yet. Play a climb, then plug it in again.' : items.length ? 'Done.' : ''),
    isError: !!sync.error, items, hasItems: items.length > 0,
  };
}
