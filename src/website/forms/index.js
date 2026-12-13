// Entry point for the page: everything the form dialogs need.
//
//   const forms = await import('/website/forms/index.js');
//   forms.FORMS.bug.fields            // what to draw
//   forms.validate('bug', values, { games, lang })
//   const client = await forms.getClient();   // null until config.local.js (or window.NUMGAMES_CONFIG) exists
//   await client.submit('bug', { payload, gameSlug });

import { FormsClient } from './client.js';

export * from './schema.js';
export * from './drafts.js';
export { describeBrowser } from './browser-info.js';
export { FormsClient, FormError, errorMessage } from './client.js';

let clientPromise;

// The project URL and the PUBLIC (publishable) key. Never put a secret key anywhere near the browser.
// Looked up in this order: window.NUMGAMES_CONFIG, then ./config.local.js (not committed, copy config.example.js).
// Both spellings work: { url, key } (this folder's example) and { supabaseUrl, supabaseAnonKey } (what the
// Cloudflare build writes, scripts/build-publish.sh, and what accounts/auth.js reads). Resolves to null when
// neither exists.
export function getClient() {
  clientPromise ??= (async () => {
    let cfg = globalThis.NUMGAMES_CONFIG;
    if (!cfg) {
      try { cfg = (await import('./config.local.js')).default; } catch { cfg = null; }
    }
    const url = cfg?.url ?? cfg?.supabaseUrl;
    const key = cfg?.key ?? cfg?.supabaseAnonKey;
    return url && key ? new FormsClient({ url, key }) : null;
  })();
  return clientPromise;
}
