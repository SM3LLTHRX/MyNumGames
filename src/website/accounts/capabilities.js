// Optional features and the database part each one needs (WP2, PE-026). When a feature's functions are missing on the
// project the site talks to (its SQL is not applied yet, or was rolled back), the feature is hidden instead of showing
// an error. There is no separate probe: the feature's own first call tells (PostgREST answers PGRST202 for a function
// it doesn't have).
//
// Core flows never go through this module: sign-up, log-in and download (auth.js, log_download in the app) must work or
// fail loudly, and run() refuses their names. The same list is read by scripts/readiness-check.mjs: the functions of a
// feature below are not required SQL for a release, because the site hides the feature without them.
//
// Lives in website/accounts/ because scripts/build-publish.sh already publishes that folder and the accounts suite runs
// its tests (test/capabilities.test.mjs). Plain module, no imports: Node and the browser load it the same way.

export const CORE = Object.freeze(['signup', 'login', 'download']);

// The functions behind each core flow, so a test can prove no optional feature claims one of them.
export const CORE_FUNCTIONS = Object.freeze(['login_email', 'username_available', 'complete_account', 'accept_legal', 'log_download']);

export const FEATURES = Object.freeze({
  // Friends' groups on the NumRise contest page (031_groups.sql; website/leaderboard/groups.js).
  groups: Object.freeze({ migration: '031_groups.sql',
    functions: Object.freeze(['my_groups', 'create_group', 'join_group', 'leave_group', 'group_preview', 'group_top']) }),
});

// A function, table or schema the database doesn't have: PostgREST's schema-cache codes, Postgres's own, or a 404.
export function isMissing(error) {
  if (!error) return false;
  const code = String(error.code || '');
  return ['PGRST202', 'PGRST205', 'PGRST106', '42883', '42P01', '3F000'].includes(code) || error.status === 404;
}

// One state per feature, which drives every place the page shows it:
//   true   its last call worked: show it;
//   false  its database part is missing: hide it for the rest of the page's life;
//   null   not known yet, or the last call failed or timed out: hide it, and try again after `retryMs`.
// A page shows an optional feature only when available() is true, so nothing is offered that may not work.
export function createCapabilities({ timeoutMs = 5000, retryMs = 30000, now = () => Date.now() } = {}) {
  const state = new Map();
  const retryAt = new Map();
  const known = (name) => {
    if (CORE.includes(name)) throw new TypeError(`"${name}" is a core flow: it never waits on an optional capability`);
    if (!FEATURES[name]) throw new TypeError(`Unknown optional feature "${name}"`);
  };
  return {
    available(name) {
      known(name);
      return state.has(name) ? state.get(name) : null;
    },
    // Milliseconds before a failed feature is asked again (0: it may be asked now, or it is known).
    retryIn(name) {
      known(name);
      return Math.max(0, (retryAt.get(name) ?? 0) - now());
    },
    // Runs the feature's call. Missing database part: remembered, `fallback` returned. A failure or a timeout: unknown
    // again, `fallback` returned (never an error page), and calls before `retryMs` has passed return `fallback` at once.
    async run(name, call, opts = {}) {
      known(name);
      const fallback = 'fallback' in opts ? opts.fallback : null;
      if (state.get(name) === false || (retryAt.get(name) ?? 0) > now()) return fallback;
      let t;
      try {
        const late = new Promise((_, reject) => {
          t = setTimeout(() => reject(Object.assign(new Error('capability timeout'), { code: 'timeout' })), timeoutMs);
        });
        const out = await Promise.race([Promise.resolve().then(call), late]);
        state.set(name, true);
        retryAt.delete(name);
        return out;
      } catch (e) {
        if (isMissing(e)) state.set(name, false);
        else {
          state.set(name, null);
          retryAt.set(name, now() + retryMs);
          if (typeof console !== 'undefined') console.warn(`optional feature ${name}:`, e?.message || e);
        }
        return fallback;
      } finally {
        clearTimeout(t);
      }
    },
    // Forget what was learned (after signing in to another project, or in tests).
    reset() { state.clear(); retryAt.clear(); },
  };
}

// The site's one shared instance.
export const capabilities = createCapabilities();
