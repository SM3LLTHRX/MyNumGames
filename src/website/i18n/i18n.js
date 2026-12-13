// Shows the app in French without touching its markup: every English text node and label the app
// renders (aria-label, placeholder, title, alt) is swapped for its French version from fr.js as it
// appears. Switching back restores the English. Text inside [translate="no"] (usernames, reviews,
// anything people typed) is never touched.
//
// Language choice (detectLang):
//   1. ?lang=fr|en in the URL, then the French homepage, then the visitor’s saved language.
//   2. French when the visitor is in a French-speaking country, by IP. The country comes from
//      Cloudflare's /cdn-cgi/trace on our own domain: no third party, nothing stored.
//      Belgium, Switzerland, Luxembourg and Canada are bilingual, so there the browser decides.
//   3. French when the browser's main language is French (also covers French speakers abroad).
//   4. Otherwise English.

import { FR, FR_PATTERNS } from './fr.js';

const FR_COUNTRIES = new Set([
  'FR', 'MC', 'RE', 'GP', 'MQ', 'GF', 'YT', 'PM', 'BL', 'MF', 'NC', 'PF', 'WF',  // France, Monaco, overseas
  'SN', 'CI', 'ML', 'BF', 'NE', 'GN', 'BJ', 'TG', 'CM', 'GA', 'CG', 'CD', 'CF', 'TD', 'MG', 'DJ', 'KM', 'HT',
]);
const LANG_KEY = 'ng_lang';
const ATTRS = ['aria-label', 'placeholder', 'title', 'alt'];

let lang = 'en';
let observer = null;
const dict = { ...FR };
const textOrig = new WeakMap();   // text node -> { en, fr }
const attrOrig = new WeakMap();   // element -> { [attr]: { en, fr } }
const missing = new Set();        // English strings with no French yet (debug: window.__ngMissingFr)

export const current = () => lang;
// The visitor's country code from Cloudflare's trace (the sign-up survey uses it to suggest the country).
export { countryByIp as countryCode };

// Saves a language the visitor picked themselves (detected languages are never saved).
export function remember(l) { try { localStorage.setItem(LANG_KEY, l); } catch { /* storage off */ } }

export async function detectLang() {
  try {
    const q = new URLSearchParams(location.search).get('lang');
    if (q === 'fr' || q === 'en') return q;
    // The French homepage and the French Apps page (the app is published at both).
    if (/^\/fr(\/(apps\/?)?)?$/.test(location.pathname)) return 'fr';
  } catch { /* no location */ }
  try { const saved = localStorage.getItem(LANG_KEY); if (saved === 'fr' || saved === 'en') return saved; } catch { /* storage off */ }
  const nav = String((navigator.languages && navigator.languages[0]) || navigator.language || '').toLowerCase();
  const country = await countryByIp();
  return FR_COUNTRIES.has(country) || nav.startsWith('fr') ? 'fr' : 'en';
}

async function countryByIp() {
  const h = location.hostname;
  if (h === 'localhost' || /^127\./.test(h) || h === '[::1]' || location.protocol === 'file:') return '';
  try {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 1500);
    const res = await fetch('/cdn-cgi/trace', { signal: ctl.signal, cache: 'no-store' });
    clearTimeout(timer);
    const m = (await res.text()).match(/^loc=([A-Z]{2})$/m);
    return m ? m[1] : '';
  } catch { return ''; }
}

// Game texts come from the SEO site's French copy, matched to the app's English catalog.
export function addGames(G, gamesFr, categoriesFr) {
  for (const g of G) {
    const f = gamesFr[g.id];
    if (!f) continue;
    if (g.desc && f.desc) dict[g.desc] = f.desc;
    if (g.genre && f.genre && !dict[g.genre]) dict[g.genre] = f.genre;
  }
  for (const [en, fr] of Object.entries(categoriesFr || {})) if (!dict[en]) dict[en] = fr;
}

// French for one English string, or undefined. Keeps the string's surrounding spaces.
export function tr(s) {
  const k = s.trim();
  if (!k) return undefined;
  let f = dict[k];
  if (f === undefined) {
    for (const [re, fn] of FR_PATTERNS) {
      const m = k.match(re);
      if (m) { f = fn(...m.slice(1)); break; }
    }
  }
  if (f === undefined) { if (/[A-Za-z]{2}/.test(k) && !/^[A-Z0-9 ._·×+-]+$/.test(k)) missing.add(k); return undefined; }
  const at = s.indexOf(k);
  return s.slice(0, at) + f + s.slice(at + k.length);
}

// Text inside a textarea is what someone typed; its placeholder is ours and gets translated.
const skip = (el) => !el || el.closest('script,style,textarea,[translate="no"],[data-no-tr]');
const skipAttrs = (el) => !el || el.closest('script,style,[translate="no"],[data-no-tr]');

function doText(node) {
  if (skip(node.parentElement)) return;
  const v = node.nodeValue, o = textOrig.get(node);
  if (o && v === o.fr) return;                       // already French
  if (o && v === o.en && lang === 'en') return;      // already English
  const en = v;
  if (lang === 'en') return;
  const fr = tr(en);
  if (fr === undefined) return;
  textOrig.set(node, { en, fr });
  node.nodeValue = fr;
}

function doAttrs(el) {
  if (skipAttrs(el)) return;
  for (const a of ATTRS) {
    if (!el.hasAttribute(a)) continue;
    const v = el.getAttribute(a), map = attrOrig.get(el) || {}, o = map[a];
    if (o && v === o.fr) continue;
    if (lang === 'en') continue;
    const fr = tr(v);
    if (fr === undefined) continue;
    map[a] = { en: v, fr };
    attrOrig.set(el, map);
    el.setAttribute(a, fr);
  }
}

function walk(root) {
  if (root.nodeType === 3) { doText(root); return; }
  if (root.nodeType !== 1) return;
  doAttrs(root);
  const it = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let n = it.nextNode(); n; n = it.nextNode()) { if (n.nodeType === 3) doText(n); else doAttrs(n); }
}

function restoreEnglish(root) {
  const it = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let n = it.nextNode(); n; n = it.nextNode()) {
    if (n.nodeType === 3) { const o = textOrig.get(n); if (o && n.nodeValue === o.fr) n.nodeValue = o.en; continue; }
    const map = attrOrig.get(n);
    if (map) for (const [a, o] of Object.entries(map)) if (n.getAttribute(a) === o.fr) n.setAttribute(a, o.en);
  }
}

const TITLE = { en: 'NumGames: free games for NumWorks calculators', fr: 'NumGames : jeux gratuits pour calculatrice NumWorks' };

export function setLang(l) {
  lang = l === 'fr' ? 'fr' : 'en';
  document.documentElement.lang = lang;
  document.title = TITLE[lang];
  if (!observer) {
    observer = new MutationObserver((list) => {
      if (lang === 'en') return;
      for (const m of list) {
        if (m.type === 'characterData') doText(m.target);
        else if (m.type === 'attributes') doAttrs(m.target);
        else m.addedNodes.forEach(walk);
      }
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  }
  if (lang === 'fr') walk(document.body); else restoreEnglish(document.body);
}

if (typeof window !== 'undefined') window.__ngMissingFr = missing;
