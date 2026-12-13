// An editor opened by a theme page hands its finished app to that tab. App
// contents stay in browser memory. The parent must acknowledge before success.
import { themeAppCatalog } from './theme-app-catalog.js';
import { checkAppName, nwaInfo } from './nwa-link.js';

const TYPE = 'numgames-theme-app';
const MAX_BYTES = 8 * 1024 * 1024;
const REQUEST_MS = 60 * 60 * 1000;
const tokenPattern = /^[a-f0-9]{32}$/;
const knownApp = (id) => typeof id === 'string' && Object.hasOwn(themeAppCatalog, id);

export function newThemeAppRequest(app, lang) {
  if (!knownApp(app)) throw new TypeError('Unknown theme app editor');
  const token = [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  const url = `${themeAppCatalog[app].paths[lang === 'fr' ? 'fr' : 'en']}?themeApp=${token}`;
  return { app, token, url, expires: Date.now() + REQUEST_MS, used: false };
}

export function themeAppMessage(event, request, origin) {
  const data = event.data;
  if (!request?.source || request.used || Date.now() >= request.expires || !knownApp(request.app) ||
      !origin || origin === 'null' || event.origin !== origin || event.source !== request.source ||
      !data || data.type !== TYPE || data.app !== request.app || !tokenPattern.test(data.token ?? '') ||
      data.token !== request.token) return null;
  const bytes = data.bytes;
  let accepted = null;
  if (bytes instanceof Uint8Array && bytes.length >= 52 && bytes.length <= MAX_BYTES) {
    try {
      const copy = bytes.slice();
      checkAppName(nwaInfo(copy).name);
      accepted = copy;
    } catch { /* malformed or unsupported NWA */ }
  }
  return { bytes: accepted, reply(ok) {
    if (ok) request.used = true;
    request.source.postMessage({ type: `${TYPE}-result`, app: request.app, token: request.token, ok }, origin);
  } };
}

export async function sendThemeApp(app, bytes) {
  const { location } = window;
  const destination = window.parent && window.parent !== window ? window.parent : window.opener;
  const token = new URLSearchParams(location.search).get('themeApp');
  if (!knownApp(app) || !tokenPattern.test(token ?? '') || !destination || destination.closed || location.origin === 'null') {
    throw new Error('Theme installer unavailable');
  }
  await new Promise((resolve, reject) => {
    function finish(ok) {
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      if (ok) resolve();
      else reject(new Error('Theme installer did not accept the app'));
    }
    function onMessage(e) {
      if (e.origin === location.origin && e.source === destination && e.data?.type === `${TYPE}-result` &&
          e.data.app === app && e.data.token === token) {
        finish(e.data.ok === true);
      }
    }
    const timer = setTimeout(() => finish(false), 3500);
    window.addEventListener('message', onMessage);
    try { destination.postMessage({ type: TYPE, app, token, bytes }, location.origin); }
    catch { finish(false); }
  });
}
