// NG-ONBOARDING-V2: the optional "Personalize your experience" form. Two places use it:
//   mode 'signup'   sign-up step 3, right after the account exists (Finish setup / Skip for now, Skip always visible)
//   mode 'account'  the account page's Personalize tab (Save answers / Erase my answers)
// mountOnboarding(el, opts) draws it into `el` and returns { update({ lang }), destroy() }.
// opts: { mode, lang: 'en'|'fr', fields: {question: on}, answers (stored row or null), games: [{ id, title, icon }],
//         privacyUrl, save(payload) -> stored row, erase(), onDone({ answered }), onSkip() }
// Nothing here can block an account: every failure leaves Skip (sign-up) or the page (account) usable.
import { FIELDS, BRANDS, MODELS, GENRES, DIFFICULTY, MULTIPLAYER, APP_TYPES, CLASSES, COUNTRIES, QUICK_COUNTRIES, REGIONS, LANGS,
  HEARD_FROM, LIMITS, T, label, fromStored, toPayload, answeredCount, answerClass, classOfAnswer, wishedProblem, DEFAULT_ENABLED } from './onboarding-core.js';

const STYLE = `
.ob{--ob-gap:14px;color:var(--ink);font-size:16px}
.ob-step{display:inline-block;margin:0 0 10px;padding:5px 10px 4px;font-size:12px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;background:var(--accent);color:var(--on-accent);box-shadow:var(--sh-o)}
.ob-title{margin:0 0 6px;font-family:Handjet,monospace;font-weight:800;font-size:clamp(36px,7vw,50px);line-height:.95}
.ob-sub{margin:0 0 18px;color:var(--ink-2);font-size:16px}
.ob-sec{margin:0 0 12px;background:var(--panel-2);box-shadow:var(--sh-o)}
.ob-sec-h{display:flex;align-items:center;gap:12px;width:100%;padding:14px 16px;border:0;background:none;color:var(--ink);font:inherit;text-align:left;cursor:pointer}
.ob-sec-h:focus-visible,.ob-tile:focus-visible,.ob-chip:focus-visible,.ob-btn:focus-visible,.ob-link:focus-visible,.ob-in:focus-visible,.ob-opt:focus-visible{outline:3px solid var(--focus);outline-offset:3px}
.ob-num{display:grid;place-items:center;flex:none;width:30px;height:30px;font:800 20px/1 Handjet,monospace;background:var(--panel-3);box-shadow:var(--sh-o)}
.ob-sec[data-done="true"] .ob-num{background:var(--ok);color:#0B1416}
.ob-sec-t{flex:1;min-width:0}.ob-sec-t b{display:block;font:800 24px/1 Handjet,monospace;letter-spacing:.02em}
.ob-sec-t small{display:block;margin-top:3px;color:var(--ink-2);font-size:13px;font-weight:600}
.ob-chev{flex:none;font:800 22px/1 Handjet,monospace;transition:transform .15s}.ob-sec-h[aria-expanded="true"] .ob-chev{transform:rotate(90deg)}
.ob-body{padding:0 16px 16px}
.ob-q{display:block;margin:16px 0 8px;font-size:14px;font-weight:800}
.ob-body>:first-child>.ob-q:first-child{margin-top:0}.ob-hint{display:block;margin:-4px 0 8px;font-size:13px;color:var(--ink-2)}
.ob-tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,104px),1fr));gap:10px}
.ob-tile{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;gap:8px;min-height:118px;padding:10px 8px;border:0;cursor:pointer;font:inherit;font-size:14px;font-weight:800;line-height:1.1;text-align:center;background:var(--panel);color:var(--ink);box-shadow:var(--sh-s)}
.ob-tile[aria-checked="true"],.ob-tile[aria-pressed="true"]{background:var(--accent);color:var(--on-accent)}
.ob-tile:active,.ob-chip:active{transform:translate(2px,2px)}
.ob-mini{position:relative;width:50px;height:72px;flex:none;overflow:hidden}
.ob-mini .ngc-dev{position:absolute;left:0;top:0;width:132px;transform:scale(.38);transform-origin:0 0;animation:none}
.ob-blank{display:grid;place-items:center;width:44px;height:64px;font:800 22px/1 Handjet,monospace;background:var(--panel-3);box-shadow:var(--sh-o)}
.ob-chips{display:flex;flex-wrap:wrap;gap:8px}
.ob-chip{display:inline-flex;align-items:center;gap:6px;min-height:42px;padding:8px 14px;border:0;cursor:pointer;font:inherit;font-size:15px;font-weight:700;background:var(--panel);color:var(--ink);box-shadow:var(--sh-o)}
.ob-chip[aria-pressed="true"],.ob-chip[aria-checked="true"]{background:var(--accent);color:var(--on-accent)}
.ob-chip img{width:24px;height:24px;image-rendering:pixelated}
.ob-seg{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.ob-in{display:block;width:100%;box-sizing:border-box;height:46px;padding:0 12px;border:0;outline:none;background:var(--panel-3);color:var(--ink);font:inherit;font-size:16px;box-shadow:var(--sh-o),inset 3px 3px 0 0 rgba(0,0,0,.35)}
select.ob-in{cursor:pointer}
.ob-list{margin:6px 0 0;padding:0;list-style:none;max-height:220px;overflow:auto;background:var(--panel);box-shadow:var(--sh-o)}
.ob-opt{display:flex;align-items:center;gap:10px;width:100%;padding:8px 12px;border:0;background:none;color:var(--ink);font:inherit;font-weight:700;text-align:left;cursor:pointer}
.ob-opt:hover,.ob-opt:focus-visible{background:var(--panel-3)}.ob-opt img{width:28px;height:28px;image-rendering:pixelated}
.ob-sel{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0 0}
.ob-x{margin-left:2px;font-weight:900}
.ob-grp{margin:10px 0 4px;font-size:12px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:var(--ink-2)}
.ob-err{display:block;margin:6px 0 0;font-size:13px;font-weight:700;color:var(--accent-text)}
.ob-foot{position:sticky;bottom:0;z-index:1;display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:10px 16px;margin:16px -1px 0;padding:14px 0 4px;background:var(--panel);box-shadow:0 -3px 0 0 var(--line)}
.ob-count{margin-right:auto;font-size:13px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:var(--ink-2)}
.ob-btn{display:inline-flex;align-items:center;justify-content:center;gap:10px;padding:14px 22px 12px;border:0;cursor:pointer;font-family:Handjet,monospace;font-weight:800;font-size:24px;letter-spacing:.04em;text-transform:uppercase;line-height:1;background:var(--accent);color:var(--on-accent);box-shadow:var(--bevel),var(--sh-b)}
.ob-btn.alt{background:var(--panel-2);color:var(--ink);box-shadow:var(--bevel),var(--sh-s)}
.ob-btn:disabled{opacity:.6;cursor:default}
.ob-link{background:none;border:0;padding:8px 2px;cursor:pointer;font:inherit;font-size:15px;font-weight:700;color:var(--ink-2);text-decoration:underline;text-underline-offset:3px}
.ob-note{margin:12px 0 0;font-size:13px;color:var(--ink-2)}.ob-note a{color:var(--accent-text);font-weight:700}
.ob-foot>.ob-msg,.ob-foot>.ob-confirm{flex:1 1 100%;margin:0}
.ob-msg{margin:12px 0 0;padding:10px 14px;font-weight:700;box-shadow:0 0 0 3px var(--ok)}.ob-msg.bad{box-shadow:0 0 0 3px var(--accent)}
.ob-confirm{display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin:12px 0 0;padding:12px 14px;background:var(--panel-2);box-shadow:0 0 0 3px var(--accent)}
@media (max-width:520px){.ob-tiles{grid-template-columns:repeat(3,1fr)}.ob-tile{min-height:104px;font-size:13px}.ob-foot .ob-btn{flex:1 1 100%}.ob-foot .ob-link{order:3}}
@media (prefers-reduced-motion:reduce){.ob-chev{transition:none}}
`;

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const LOOK = { hp: ['#1E2A36', '#121A22', '#4A5A6C', '#2E3A48', '#4FA8EE'] };
function mini(look) {
  if (!look) return '<span class="ob-blank" aria-hidden="true">?</span>';
  const style = LOOK[look] ? ` style="--b:${LOOK[look][0]};--b2:${LOOK[look][1]};--k:${LOOK[look][2]};--k2:${LOOK[look][3]};--a:${LOOK[look][4]}"` : '';
  const touch = /^tinspire/.test(look);
  return `<span class="ob-mini" aria-hidden="true"><span class="ngc-dev" data-look="${esc(look)}"${style}><span class="ngc-scr" style="display:block"></span>`
    + `<span class="ngc-pad">${touch ? '<span class="ngc-touch"></span>' : '<span class="ngc-dpad"><i></i><i></i></span>'}<span class="ngc-fn"><i></i><i></i></span><span class="ngc-ok"></span></span>`
    + `<span class="ngc-keys">${'<i></i>'.repeat(15)}</span></span></span>`;
}

export function mountOnboarding(el, opts) {
  if (!document.getElementById('ng-ob-css')) {
    const style = document.createElement('style');
    style.id = 'ng-ob-css'; style.textContent = STYLE;
    document.head.appendChild(style);
  }
  const mode = opts.mode === 'account' ? 'account' : 'signup';
  const enabled = { ...DEFAULT_ENABLED, ...(opts.fields || {}) };
  const on = (id) => enabled[id] === true;
  const games = (opts.games || []).filter(g => g && g.id && g.title);
  const st = {
    lang: opts.lang === 'fr' ? 'fr' : 'en', a: fromStored(opts.answers), open: { calculators: true, games: true, profile: mode === 'account', ideas: mode === 'account' },
    more: false, moreModels: (opts.answers?.other_models || []).length > 0, q: '', wish: '', wishErr: '', busy: false, msg: '', bad: false, confirm: false,
    hasStored: !!opts.answers,
  };
  let destroyed = false;
  const t = () => T[st.lang];
  const L = (list, id) => label(list, id, st.lang);

  const chip = (act, val, text, pressed, extra = '') => `<button type="button" class="ob-chip" data-act="${act}" data-val="${esc(val)}" aria-pressed="${pressed}"${extra}>${text}</button>`;
  const radio = (act, val, text, checked) => `<button type="button" class="ob-chip" role="radio" data-act="${act}" data-val="${esc(val)}" aria-checked="${checked}">${esc(text)}</button>`;
  const group = (q, inner, hint = '') => `<div role="group" aria-label="${esc(q)}"><span class="ob-q">${esc(q)}</span>${hint ? `<span class="ob-hint">${esc(hint)}</span>` : ''}${inner}</div>`;
  const radios = (q, act, list, cur) => `<div role="radiogroup" aria-label="${esc(q)}"><span class="ob-q">${esc(q)}</span><div class="ob-chips">${list.map(r => radio(act, r[0], L(list, r[0]), cur === r[0])).join('')}</div></div>`;

  function secCalc() {
    const a = st.a, out = [];
    if (on('calc_brand') || on('main_model')) {
      out.push(`<div role="radiogroup" aria-label="${esc(t().brand)}"><span class="ob-q">${esc(t().brand)}</span><div class="ob-tiles">${BRANDS.map(([id, en, fr, look]) =>
        `<button type="button" class="ob-tile" role="radio" data-act="brand" data-val="${id}" aria-checked="${a.calc_brand === id}">${mini(look || (id === 'hp' ? 'hp' : null))}<span>${esc(st.lang === 'fr' ? fr : en)}</span></button>`).join('')}</div></div>`);
    }
    const models = MODELS.filter(m => m.brand === a.calc_brand);
    if (on('main_model') && models.length) {
      out.push(`<div role="radiogroup" aria-label="${esc(t().model)}"><span class="ob-q">${esc(t().model)}</span><div class="ob-tiles">${models.map(m =>
        `<button type="button" class="ob-tile" role="radio" data-act="model" data-val="${m.id}" aria-checked="${a.main_model === m.id}">${mini(m.id)}<span>${esc(m.name)}</span></button>`).join('')}</div></div>`);
    }
    if (on('other_models')) {
      const others = MODELS.filter(m => m.id !== a.main_model);
      out.push(`<button type="button" class="ob-link" data-act="more-models" aria-expanded="${st.moreModels}">${st.moreModels ? '− ' : '+ '}${esc(t().otherModels)}</button>`);
      if (st.moreModels) {
        const byBrand = ['numworks', 'ti', 'casio'].map(b => `<div class="ob-grp">${esc(BRANDS.find(x => x[0] === b)[1])}</div><div class="ob-chips">${others.filter(m => m.brand === b)
          .map(m => chip('other-model', m.id, esc(m.name), a.other_models.includes(m.id))).join('')}</div>`).join('');
        out.push(`<div role="group" aria-label="${esc(t().otherModels)}"><span class="ob-hint">${esc(t().otherModelsHint)}</span>${byBrand}</div>`);
      }
    }
    return out.join('');
  }

  function secGames() {
    const a = st.a, out = [];
    if (on('favorite_genres')) out.push(group(t().genres, `<div class="ob-chips">${GENRES.map(g => chip('genre', g[0], esc(L(GENRES, g[0])), a.favorite_genres.includes(g[0]))).join('')}</div>`));
    if (on('favorite_games')) {
      const q = st.q.trim().toLowerCase();
      const hits = q ? games.filter(g => !a.favorite_games.includes(g.id) && g.title.toLowerCase().includes(q)).slice(0, 8) : [];
      const picked = a.favorite_games.map(id => games.find(g => g.id === id) || { id, title: id });
      const full = a.favorite_games.length >= LIMITS.favorite_games;
      out.push(`<div role="group" aria-label="${esc(t().favGames)}"><label class="ob-q" for="ob-fav">${esc(t().favGames)}</label>
        <input id="ob-fav" class="ob-in" data-in="q" type="search" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="${!!q}" aria-controls="ob-fav-list" placeholder="${esc(full ? t().favMax : t().favSearch)}" value="${esc(st.q)}"${full ? ' disabled' : ''}>
        ${q ? `<ul class="ob-list" id="ob-fav-list" role="listbox">${hits.length ? hits.map(g => `<li role="option" aria-selected="false"><button type="button" class="ob-opt" data-act="fav-add" data-val="${esc(g.id)}">${g.icon ? `<img src="${esc(g.icon)}" alt="" loading="lazy">` : ''}${esc(g.title)}</button></li>`).join('')
          : `<li class="ob-opt" aria-disabled="true">${esc(t().favNone)}</li>`}</ul>` : ''}
        ${picked.length ? `<div class="ob-sel">${picked.map(g => `<button type="button" class="ob-chip" aria-pressed="true" data-act="fav-del" data-val="${esc(g.id)}" aria-label="${esc(t().remove + ' ' + g.title)}">${g.icon ? `<img src="${esc(g.icon)}" alt="">` : ''}${esc(g.title)}<span class="ob-x" aria-hidden="true">×</span></button>`).join('')}</div>` : ''}</div>`);
    }
    if (on('difficulty')) out.push(`<div role="radiogroup" aria-label="${esc(t().difficulty)}"><span class="ob-q">${esc(t().difficulty)}</span><div class="ob-seg">${DIFFICULTY.map(d => radio('difficulty', d[0], L(DIFFICULTY, d[0]), a.difficulty === d[0])).join('')}</div></div>`);
    if (on('multiplayer')) out.push(`<div role="radiogroup" aria-label="${esc(t().multiplayer)}"><span class="ob-q">${esc(t().multiplayer)}</span><div class="ob-seg">${MULTIPLAYER.map(d => radio('multiplayer', d[0], L(MULTIPLAYER, d[0]), a.multiplayer === d[0])).join('')}</div></div>`);
    return out.join('');
  }

  function secProfile() {
    const a = st.a, out = [];
    if (on('school_level')) {
      const cur = classOfAnswer(a);
      out.push(`<div role="radiogroup" aria-label="${esc(t().klass)}"><span class="ob-q">${esc(t().klass)}</span>${CLASSES.map(([level, en, fr, years]) => years.length
        ? `<div class="ob-grp">${esc(st.lang === 'fr' ? fr : en)}</div><div class="ob-chips">${years.map(y => radio('class', y[0], st.lang === 'fr' ? (y[2] || y[1]) : y[1], cur === y[0])).join('')}</div>`
        : '').join('')}<div class="ob-chips" style="margin-top:12px">${CLASSES.filter(c => !c[3].length).map(([level, en, fr]) => radio('class', level, st.lang === 'fr' ? fr : en, cur === level)).join('')}</div></div>`);
    }
    if (on('country')) {
      const quick = QUICK_COUNTRIES.includes(a.country) || !a.country;
      out.push(`<div role="radiogroup" aria-label="${esc(t().country)}"><span class="ob-q">${esc(t().country)}</span><div class="ob-chips">${QUICK_COUNTRIES.map(c => radio('country', c, L(COUNTRIES, c), a.country === c)).join('')}
        <label class="ob-chip" style="padding:0 0 0 12px" aria-checked="${!quick}"><span class="sr-only" style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)">${esc(t().moreCountries)}</span>
        <select class="ob-in" data-in="country" style="height:42px;width:auto;box-shadow:none;background:transparent;color:inherit"><option value="">${esc(t().moreCountries)}</option>${COUNTRIES.filter(c => !QUICK_COUNTRIES.includes(c[0])).map(c => `<option value="${c[0]}"${a.country === c[0] ? ' selected' : ''}>${esc(L(COUNTRIES, c[0]))}</option>`).join('')}</select></label></div></div>`);
      if (on('region') && a.country === 'FR') {
        out.push(`<label class="ob-q" for="ob-region">${esc(t().region)}</label><select id="ob-region" class="ob-in" data-in="region"><option value="">${esc(t().none)}</option>${REGIONS.map(r => `<option value="${r[0]}"${a.region === r[0] ? ' selected' : ''}>${esc(r[1])}</option>`).join('')}</select>`);
      }
    }
    if (on('lang')) out.push(radios(t().lang, 'lang', LANGS, a.lang));
    if (on('heard_from')) out.push(radios(t().heard, 'heard', HEARD_FROM, a.heard_from));
    return out.join('');
  }

  function secIdeas() {
    const a = st.a, out = [];
    if (on('app_types')) out.push(group(t().apps, `<div class="ob-chips">${APP_TYPES.map(x => chip('app', x[0], esc(L(APP_TYPES, x[0])), a.app_types.includes(x[0]))).join('')}</div>`));
    if (on('wished_games')) {
      const full = a.wished_games.length >= LIMITS.wished_games;
      out.push(`<div role="group" aria-label="${esc(t().wished)}"><label class="ob-q" for="ob-wish">${esc(t().wished)}</label><span class="ob-hint">${esc(t().wishedHint)}</span>
        ${a.wished_games.length ? `<div class="ob-sel" style="margin:0 0 8px">${a.wished_games.map(w => `<button type="button" class="ob-chip" aria-pressed="true" data-act="wish-del" data-val="${esc(w)}" aria-label="${esc(t().remove + ' ' + w)}">${esc(w)}<span class="ob-x" aria-hidden="true">×</span></button>`).join('')}</div>` : ''}
        ${full ? '' : `<div style="display:flex;gap:8px"><input id="ob-wish" class="ob-in" data-in="wish" maxlength="40" autocomplete="off" placeholder="${esc(t().wishedPh)}" value="${esc(st.wish)}" aria-describedby="ob-wish-err"><button type="button" class="ob-chip" data-act="wish-add" style="flex:none">+</button></div>`}
        <span class="ob-err" id="ob-wish-err" role="alert">${st.wishErr ? esc(st.wishErr) : ''}</span></div>`);
    }
    return out.join('');
  }

  const SECTIONS = [
    ['calculators', () => t().secCalc, () => '', secCalc, ['calc_brand', 'main_model', 'other_models']],
    ['games', () => t().secGames, () => '', secGames, ['favorite_genres', 'favorite_games', 'difficulty', 'multiplayer']],
    ['profile', () => t().secProfile, () => t().secProfileHint, secProfile, ['school_level', 'country', 'region', 'lang', 'heard_from']],
    ['ideas', () => t().secIdeas, () => t().secIdeasHint, secIdeas, ['app_types', 'wished_games']],
  ];

  function render() {
    if (destroyed) return;
    const focus = document.activeElement && el.contains(document.activeElement) ? document.activeElement : null;
    const key = focus && (focus.id || (focus.dataset.act ? focus.dataset.act + ':' + (focus.dataset.val || '') : ''));
    const caret = focus && 'selectionStart' in focus ? focus.selectionStart : null;
    const payload = toPayload(st.a, enabled), n = answeredCount(st.a, enabled);
    let num = 0;
    const secs = SECTIONS.filter(s => s[4].some(on)).map(([id, title, hint, body, keys]) => {
      num += 1;
      const done = keys.some(k => k in payload), open = st.open[id];
      return `<section class="ob-sec" data-done="${done}"><button type="button" class="ob-sec-h" data-act="toggle" data-val="${id}" aria-expanded="${open}" aria-controls="ob-sec-${id}">
        <span class="ob-num" aria-hidden="true">${done ? '✓' : num}</span><span class="ob-sec-t"><b>${esc(title())}</b>${hint() && !open ? `<small>${esc(hint())}</small>` : ''}</span><span class="ob-chev" aria-hidden="true">›</span></button>
        <div class="ob-body" id="ob-sec-${id}"${open ? '' : ' hidden'}>${open ? body() : ''}</div></section>`;
    }).join('');
    const head = mode === 'signup'
      ? `<span class="ob-step">${esc(t().step)}</span><h2 class="ob-title" id="ob-title" tabindex="-1">${esc(t().title)}</h2><p class="ob-sub">${esc(t().sub)}</p>`
      : `<h2 class="ob-title" id="ob-title" tabindex="-1" style="font-size:clamp(30px,6vw,38px)">${esc(t().accountTitle)}</h2><p class="ob-sub">${esc(t().accountSub)}</p>`;
    const msg = st.msg ? `<div class="ob-msg${st.bad ? ' bad' : ''}" role="${st.bad ? 'alert' : 'status'}">${esc(st.msg)}</div>` : '';
    const confirm = st.confirm ? `<div class="ob-confirm" role="alertdialog" aria-label="${esc(t().eraseAsk)}"><b style="flex:1 1 200px">${esc(t().eraseAsk)}</b><button type="button" class="ob-btn" data-act="erase-yes" style="font-size:20px;padding:10px 16px 8px">${esc(t().eraseYes)}</button><button type="button" class="ob-link" data-act="erase-no">${esc(t().cancel)}</button></div>` : '';
    const foot = mode === 'signup'
      ? `<div class="ob-foot">${msg}${confirm}<span class="ob-count" aria-live="polite">${esc(t().answered(n))}</span><button type="button" class="ob-link" data-act="skip"${st.busy ? ' disabled' : ''}>${esc(t().skip)}</button><button type="button" class="ob-btn" data-act="finish"${st.busy ? ' disabled' : ''}>${esc(st.busy ? t().busy : t().finish)}</button></div>`
      : `<div class="ob-foot">${msg}${confirm}<span class="ob-count" aria-live="polite">${esc(t().answered(n))}</span>${st.hasStored ? `<button type="button" class="ob-link" data-act="erase"${st.busy ? ' disabled' : ''}>${esc(t().erase)}</button>` : ''}<button type="button" class="ob-btn" data-act="save"${st.busy ? ' disabled' : ''}>${esc(st.busy ? t().busy : t().save)}</button></div>`;
    el.innerHTML = `<div class="ob" lang="${st.lang}">${head}${secs}${foot}<p class="ob-note">${esc(t().note)}${opts.privacyUrl ? ` <a href="${esc(opts.privacyUrl)}" target="_blank" rel="noopener">${esc(t().privacy)}</a>` : ''}</p></div>`;
    if (key) {
      const next = el.querySelector('#' + CSS.escape(key)) || (key.includes(':') && el.querySelector(`[data-act="${CSS.escape(key.split(':')[0])}"][data-val="${CSS.escape(key.slice(key.indexOf(':') + 1))}"]`));
      if (next) { next.focus(); if (caret != null && 'setSelectionRange' in next) try { next.setSelectionRange(caret, caret); } catch { /* not a text input */ } }
    }
  }

  const toggleIn = (list, v, max) => list.includes(v) ? list.filter(x => x !== v) : list.length >= max ? list : [...list, v];
  function addWish() {
    const w = st.wish.trim().replace(/\s+/g, ' ');
    if (!w) return;
    const p = wishedProblem(w);
    if (p) { st.wishErr = p === 'length' ? t().wishedLen : t().wishedFmt; render(); return; }
    if (!st.a.wished_games.some(x => x.toLowerCase() === w.toLowerCase())) st.a.wished_games = [...st.a.wished_games, w].slice(0, LIMITS.wished_games);
    st.wish = ''; st.wishErr = ''; render();
    el.querySelector('#ob-wish')?.focus();
  }

  async function submit(kind) {
    if (st.busy) return;
    st.busy = true; st.msg = ''; st.bad = false; render();
    try {
      if (kind === 'erase') {
        await opts.erase();
        st.a = fromStored(null); st.hasStored = false; st.msg = t().erased;
      } else {
        const stored = await opts.save(toPayload(st.a, enabled));
        st.hasStored = !!stored;
        if (mode === 'signup') { st.busy = false; opts.onDone?.({ answered: answeredCount(st.a, enabled) }); return; }
        st.msg = t().saved;
      }
    } catch {
      st.bad = true; st.msg = mode === 'signup' ? t().failed : t().failedAccount;
    }
    st.busy = false; st.confirm = false; render();
  }

  function onClick(e) {
    const b = e.target.closest('[data-act]');
    if (!b || !el.contains(b) || b.disabled || st.busy && !['skip'].includes(b.dataset.act)) return;
    const a = st.a, v = b.dataset.val;
    st.msg = '';
    switch (b.dataset.act) {
      case 'toggle': st.open[v] = !st.open[v]; break;
      case 'brand':
        if (a.calc_brand === v) { a.calc_brand = null; a.main_model = null; }
        else { a.calc_brand = v; if (a.main_model && MODELS.find(m => m.id === a.main_model)?.brand !== v) a.main_model = null; }
        break;
      case 'model': a.main_model = a.main_model === v ? null : v; a.other_models = a.other_models.filter(x => x !== a.main_model); break;
      case 'more-models': st.moreModels = !st.moreModels; break;
      case 'other-model': a.other_models = toggleIn(a.other_models, v, LIMITS.other_models); break;
      case 'genre': a.favorite_genres = toggleIn(a.favorite_genres, v, LIMITS.favorite_genres); break;
      case 'fav-add': a.favorite_games = toggleIn(a.favorite_games, v, LIMITS.favorite_games); st.q = ''; render(); el.querySelector('#ob-fav')?.focus(); return;
      case 'fav-del': a.favorite_games = a.favorite_games.filter(x => x !== v); break;
      case 'difficulty': a.difficulty = a.difficulty === v ? null : v; break;
      case 'multiplayer': a.multiplayer = a.multiplayer === v ? null : v; break;
      case 'class': { const cur = classOfAnswer(a); Object.assign(a, cur === v ? { school_level: null, grade: null } : answerClass(v)); break; }
      case 'country': a.country = a.country === v ? null : v; if (a.country !== 'FR') a.region = null; break;
      case 'lang': a.lang = a.lang === v ? null : v; break;
      case 'heard': a.heard_from = a.heard_from === v ? null : v; break;
      case 'app': a.app_types = toggleIn(a.app_types, v, LIMITS.app_types); break;
      case 'wish-add': addWish(); return;
      case 'wish-del': a.wished_games = a.wished_games.filter(x => x !== v); break;
      case 'skip': opts.onSkip?.(); return;
      case 'finish': submit('save'); return;
      case 'save': submit('save'); return;
      case 'erase': st.confirm = true; break;
      case 'erase-no': st.confirm = false; break;
      case 'erase-yes': submit('erase'); return;
      default: return;
    }
    render();
  }
  function onInput(e) {
    const k = e.target.dataset.in;
    if (k === 'q') { st.q = e.target.value.slice(0, 40); render(); }
    else if (k === 'wish') { st.wish = e.target.value.slice(0, 40); if (st.wishErr) { st.wishErr = ''; render(); } }
  }
  function onChange(e) {
    const k = e.target.dataset.in;
    if (k === 'country') { st.a.country = e.target.value || null; if (st.a.country !== 'FR') st.a.region = null; render(); }
    else if (k === 'region') { st.a.region = e.target.value || null; render(); }
  }
  function onKey(e) {
    if (e.key === 'Enter' && e.target.dataset.in === 'wish') { e.preventDefault(); addWish(); }
    if (e.key === 'Enter' && e.target.dataset.in === 'q') {
      e.preventDefault();
      el.querySelector('[data-act="fav-add"]')?.click();
    }
  }
  el.addEventListener('click', onClick);
  el.addEventListener('input', onInput);
  el.addEventListener('change', onChange);
  el.addEventListener('keydown', onKey);
  render();
  return {
    update({ lang }) { const next = lang === 'fr' ? 'fr' : 'en'; if (next !== st.lang) { st.lang = next; render(); } },
    focusTitle() { el.querySelector('#ob-title')?.focus(); },
    destroy() { destroyed = true; el.removeEventListener('click', onClick); el.removeEventListener('input', onInput); el.removeEventListener('change', onChange); el.removeEventListener('keydown', onKey); el.innerHTML = ''; },
  };
}
