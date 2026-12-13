// Error events for the Doctor (doctor/README.md): JS errors on the site and why a download failed.
//
//   import { watchErrors, downloadErrorCode } from '/website/analytics/errors.js';
//   watchErrors(track);                      // client_error { sig } for uncaught errors, a few per page at most
//   e.code = downloadErrorCode(e.message);   // download_fail { code }
//
// An error signature is "message @ file:line" with anything that could identify someone or change between users
// removed: URLs (they can carry tokens), emails, long numbers. No stack, no query string, no page content.

const MAX_PER_PAGE = 5;

export function cleanMessage(msg) {
  return String(msg ?? '')
    .replace(/[a-z][a-z0-9+.-]*:\/\/[^\s'")]+/gi, '<url>')
    .replace(/[^\s@'"<>]+@[^\s@'"<>]+\.[a-z]{2,}/gi, '<email>')
    .replace(/\d{4,}/g, '#')
    .replace(/\s+/g, ' ')
    .trim();
}

// "https://mynumgames.com/website/x.js?v=3#a" -> "x.js"
export function fileName(src) {
  const m = /([^/?#\s]+\.(?:m?js|html?))(?:[?#]|$)/i.exec(String(src || ''));
  return m ? m[1] : (src ? 'inline' : '');
}

export function errorSignature(message, source, line) {
  const where = fileName(source);
  return `${cleanMessage(message).slice(0, 90) || 'Unknown error'}${where ? ` @ ${where}${line ? `:${line}` : ''}` : ''}`.slice(0, 120);
}

// Errors we can't act on: other people's code, and cross-origin errors the browser hides ("Script error.").
export function ignorable(message, source) {
  return /^(chrome|moz|safari)(-web)?-extension:/i.test(String(source || ''))
    || /^Script error\.?$/i.test(String(message || '').trim())
    || /ResizeObserver loop/i.test(String(message || ''));
}

// Uncaught errors and rejected promises -> track('client_error', { props: { sig } }), once per signature, at most
// MAX_PER_PAGE per page load. Returns a function that removes the listeners.
export function watchErrors(track, target = globalThis) {
  const seen = new Set();
  const report = (message, source, line) => {
    if (ignorable(message, source) || seen.size >= MAX_PER_PAGE) return;
    const sig = errorSignature(message, source, line);
    if (seen.has(sig)) return;
    seen.add(sig);
    try { track('client_error', { props: { sig } }); } catch { /* reporting never breaks the page */ }
  };
  const onError = (e) => report(e.message || (e.error && e.error.message), e.filename, e.lineno);
  const onRejection = (e) => {
    const r = e.reason;
    const at = /([\w.-]+\.(?:m?js|html?)):(\d+)/.exec(String((r && r.stack) || ''));
    report((r && r.message) || String(r), at ? at[1] : '', at ? at[2] : '');
  };
  target.addEventListener('error', onError);
  target.addEventListener('unhandledrejection', onRejection);
  return () => { target.removeEventListener('error', onError); target.removeEventListener('unhandledrejection', onRejection); };
}

// Why a download failed, from the message log_download() (db/numgames/004_functions.sql), the bucket or the network
// gave. `no-account` and `rate-limited` are the site working as designed; the Doctor doesn't count them as failures.
export function downloadErrorCode(message, status) {
  const m = String(message || '');
  if (/Create an account/i.test(m)) return 'no-account';
  if (/Too many downloads/i.test(m)) return 'rate-limited';
  if (/does not run on/i.test(m)) return 'unsupported';
  if (/^Game not found/i.test(m)) return 'game-not-found';
  if (/^No build of|has no file for this calculator/i.test(m)) return 'no-build';
  if (/not found|isn.t available to download/i.test(m)) return 'not-found';
  if (/Failed to fetch|NetworkError|Load failed|network/i.test(m)) return 'network';
  if (status) return `http-${status}`;
  return 'error';
}
