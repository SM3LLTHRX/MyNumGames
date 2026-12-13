// Ratings, reviews and download counts, read from the database (never invented).
//
// With Supabase (website/config.local.js present): numgames.game_catalog for the numbers,
// numgames.game_reviews() for the reviews (db/numgames/068_review_projection.sql; falls back to
// ratings + profiles only while a database does not have 068 yet), save_rating() /
// delete_my_rating() to write (db/numgames/010_reviews.sql). Without it, demo mode keeps reviews
// in this browser only.
//
// Rating needs an account with a finished sign-up survey; the app asks for one first.

import * as auth from '../accounts/auth.js';

export class ReviewError extends Error {}

const sb = () => auth.client();
const fail = (error) => { throw new ReviewError(error.message || String(error)); };
const emptyStats = () => ({ downloads: 0, avg: 0, count: 0, dist: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 } });
const isMissingProjection = (error) => !!error && (
  error.code === 'PGRST202' || error.code === '42883'
  || /could not find the function.*game_reviews|function numgames\.game_reviews/i.test(error.message || '')
);

// { [slug]: { downloads, avg, count, dist: {5..1} } } for every published game.
export async function catalogStats() {
  if (!sb()) return demoStats();
  const { data, error } = await sb().from('game_catalog')
    .select('slug, downloads, rating_avg, rating_count, stars_5, stars_4, stars_3, stars_2, stars_1');
  if (error) fail(error);
  const out = {};
  for (const r of data || []) {
    out[r.slug] = { downloads: Number(r.downloads) || 0, avg: Number(r.rating_avg) || 0, count: Number(r.rating_count) || 0,
      dist: { 5: Number(r.stars_5) || 0, 4: Number(r.stars_4) || 0, 3: Number(r.stars_3) || 0, 2: Number(r.stars_2) || 0, 1: Number(r.stars_1) || 0 } };
  }
  return out;
}

// Newest first. Each: { username, stars, review, model, createdAt, mine }. Stars-only ratings are
// included with review = null, so a user always finds their own rating.
// Uses numgames.game_reviews() so the browser never selects user_id or joins profiles; falls back
// to the pre-068 query only when the database does not have game_reviews yet (expand before release).
export async function listReviews(slug, limit = 30, opts) {
  const client = opts && 'client' in opts ? opts.client : sb();
  if (!client) return demoList(slug);
  const { data, error } = await client.rpc('game_reviews', { p_slug: slug, p_limit: limit });
  if (!error) {
    return (data || []).map((r) => ({
      username: r.username || 'player',
      stars: r.stars,
      review: r.review,
      model: r.model_id,
      createdAt: r.created_at,
      mine: Boolean(r.is_mine),
    }));
  }
  if (!isMissingProjection(error)) fail(error);
  return listReviewsLegacy(client, opts && 'user' in opts ? opts.user : auth.current().user, slug, limit);
}

// Temporary fallback for databases that have not applied 068_review_projection.sql yet. After 071 (anon loses
// the member list, nobody reads who wrote a rating; it requires 068 live) this query is refused with 42501 and surfaces as a
// ReviewError, so it can never leak authorship; delete this function once 071 is applied on the project.
async function listReviewsLegacy(client, me, slug, limit) {
  const { data, error } = await client.from('ratings')
    .select('user_id, stars, review, model_id, created_at, games!inner(slug), profiles(username)')
    .eq('games.slug', slug).order('created_at', { ascending: false }).limit(limit);
  if (error) fail(error);
  return (data || []).map((r) => ({
    username: (r.profiles && r.profiles.username) || 'player', stars: r.stars, review: r.review,
    model: r.model_id, createdAt: r.created_at, mine: !!me && r.user_id === me.id,
  }));
}

// review: optional text (max 1000). model: 'n0110' | 'n0115' | 'n0120' | null.
export async function saveRating(slug, { stars, review, model }) {
  const text = (review || '').trim();
  if (!(stars >= 1 && stars <= 5)) throw new ReviewError('Pick 1 to 5 stars.');
  if (text.length > 1000) throw new ReviewError('Reviews are 1000 characters at most.');
  if (!sb()) return demoSave(slug, { stars, review: text || null, model: model || null });
  const { error } = await sb().rpc('save_rating', { p_slug: slug, p_stars: stars, p_review: text || null, p_model: model || null });
  if (error) fail(error);
}

export async function deleteRating(slug) {
  if (!sb()) return demoDelete(slug);
  const { error } = await sb().rpc('delete_my_rating', { p_slug: slug });
  if (error) fail(error);
}

// ---- Demo (this browser only) ----------------------------------------------------------------------

const KEY = 'ng_demo_reviews';
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const write = (db) => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { /* private mode */ } };
const demoUser = () => { const s = auth.current(); return s.profile && s.profile.username; };

function demoStats() {
  const db = read(), out = {};
  for (const [slug, byUser] of Object.entries(db)) {
    const st = emptyStats(), list = Object.values(byUser);
    for (const r of list) st.dist[r.stars]++;
    st.count = list.length;
    st.avg = st.count ? Math.round((list.reduce((n, r) => n + r.stars, 0) / st.count) * 10) / 10 : 0;
    out[slug] = st;
  }
  return out;
}
function demoList(slug) {
  const me = demoUser();
  return Object.entries(read()[slug] || {}).map(([username, r]) => ({ username, ...r, mine: username === me }))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}
function demoSave(slug, r) {
  const me = demoUser();
  if (!me) throw new ReviewError('Log in to rate a game.');
  const db = read();
  db[slug] = { ...(db[slug] || {}), [me]: { ...r, createdAt: new Date().toISOString() } };
  write(db);
}
function demoDelete(slug) {
  const me = demoUser(), db = read();
  if (db[slug]) { delete db[slug][me]; write(db); }
}
