// The account check for the Apps section (NumMaker /apps/maker/, NumVideo /apps/video/).
//
// Rule (Max, 2026-11-28): making an app needs no account. Sending it to a calculator, or downloading it, needs a finished
// Num Games account (signed in + survey done), the same rule as game downloads (NumGames.dc.html requireAccount). The
// prompt comes only at that last step, never while the student is still making their app.
//
// The sign-up, the log-in and the survey run in the main app: /?auth=signup|login|survey&return=<path> (accountReturn in
// NumGames.dc.html). It sends the person back to <path> afterwards. The email-confirmation link opens the app without
// those parameters, so we also leave a note in localStorage (ng_return, valid an hour) that the app reads.
// Each app keeps the work itself across the round trip (NumMaker: its IndexedDB autosave; NumVideo: a stash, see
// apps/video/web/app.mjs) and finishes the action when it is opened with ?resume=<action>.
//
// This is a conversion step, not a lock: the apps are built in the browser and nothing on our side refuses them.

let authP = null;

/** The site's auth module (website/accounts/auth.js), loaded and started once; null if it can't load. */
export function loadAuth() {
  if (!authP) {
    authP = (async () => {
      try { await import('/website/config.local.js'); } catch { /* no config: demo accounts (local development) */ }
      const a = await import('/website/accounts/auth.js');
      await a.init();
      return a;
    })().catch(() => null);
  }
  return authP;
}

/** 'ok' (may send / download), 'signup' (no account), 'survey' (account, sign-up not finished). */
export function accountState(a) {
  const st = a && a.current();
  if (!st || !st.user) return 'signup';
  return st.onboarded ? 'ok' : 'survey';
}

/** Where the main app runs the sign-up for `mode`, then sends the person back to `back` (a path on this site). */
export function accountUrl(mode, back, lang) {
  const q = new URLSearchParams({ auth: mode, return: back });
  if (lang === 'fr' || lang === 'en') q.set('lang', lang);
  return (lang === 'fr' ? '/fr/' : '/') + '?' + q;
}

/** Leaves the page for the main app's sign-up. `newTab` keeps this page open (used when the work can't be stored). */
export function goAccount(mode, back, lang, { newTab = false } = {}) {
  try { localStorage.setItem('ng_return', JSON.stringify({ path: back, t: Date.now() })); } catch { /* storage off: ?return= still works */ }
  const url = accountUrl(mode, back, lang);
  if (newTab) return !!window.open(url, '_blank');
  location.assign(url);
  return true;
}

/** Reads ?resume=<action> once (one of `allowed`) and removes it from the address bar. */
export function takeResume(allowed) {
  try {
    const url = new URL(location.href);
    const r = url.searchParams.get('resume');
    if (!r) return null;
    url.searchParams.delete('resume');
    history.replaceState(history.state, '', url);
    return allowed.includes(r) ? r : null;
  } catch { return null; }
}
