// The install part of a theme page in the app (NumGames.dc.html, view "hometheme"): pick games from the whole catalog
// (games.json), then install the theme and those games over WebUSB with website/installer/firmware.js, into the
// calculator's free slot (the official software stays in the other one). Games go in with the theme: once a theme runs,
// the official kernel only lets a computer write the official software's apps area (seen on a real N0115).
//
// The app mounts it into an empty element and passes what it already owns: the account check, the language, and the
// game download (the app's fetchBuild: log_download + the private bucket, size and sha256 checked). The theme images
// come from /themes/dist/<theme>/ through the Worker gate (worker/gate.js) with the account's token.
//
//   const ui = mountThemeInstall(el, { theme: 'volt', lang: 'en', requireAccount, token, fetchGame, dev });
//   ui.update({ lang: 'fr' });  // after a language switch

import { THEMES, UI } from './content.js';
import { newThemeAppRequest, themeAppMessage } from '../installer/theme-app-transfer.js';
import { themeAppCatalog } from '../installer/theme-app-catalog.js';
import { alignUp, SECTOR } from '../installer/apps-area.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const FIRST = 15; // game tiles shown before "Show all" (picked games always show)
let lastSelection; // keep at most one theme's selection across same-document navigation
// The append path must be qualified on physical devices before it is offered publicly.
const PUBLIC_THEME_APPEND = false;

let cssDone = false;
function loadCss() {
  if (cssDone) return;
  cssDone = true;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = '/website/home-themes/install.css';
  document.head.append(link);
}

async function sha256Hex(bytes) {
  const d = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// opts: theme (id), lang ('en' | 'fr'), dev (true on a local server: the repo's files, no account),
//       requireAccount(then) (the app's sign-up / survey gate, calls `then` once the account can download),
//       token() -> the session's access token, or null in demo mode,
//       fetchGame(gameId, model) -> Uint8Array (checked), icons (base URL of icons/<id>.png),
//       track(name, props) (optional: the site's analytics; the dev dashboard's "Games, themes & apps" page counts
//       theme_install_click, theme_install_ok {model, games} and theme_install_fail {model, code})
export function mountThemeInstall(el, opts) {
  loadCss();
  const o = { icons: '/', ...opts };
  const DIST = new URL(o.dev ? '/firmware/home/dist/' : '/themes/dist/', location.origin);
  if (lastSelection?.theme !== o.theme) lastSelection = { theme: o.theme, picked: new Set(), apps: new Map() };
  const s = { lang: o.lang === 'fr' ? 'fr' : 'en', manifest: null, games: [], appIds: null, ...lastSelection, q: '', filter: 'all', all: false, calc: null, busy: false,
    mode: 'install', session: null, installed: null, prepared: null, requests: new Map(), appStatus: null,
    noGamesAllowed: false, afterWarning: null };
  const adding = () => s.mode === 'add';
  const t = () => UI[s.lang];
  const track = (name, props = {}) => { try { if (o.track) o.track(name, props); } catch { /* analytics never breaks the install */ } };
  const th = () => THEMES.find((x) => x.id === o.theme);
  const name = () => (th() ? th()[s.lang].name : o.theme);
  const $ = (sel) => el.querySelector(sel);
  const kib = (bytes) => new Intl.NumberFormat(s.lang, { maximumFractionDigits: 1 }).format(bytes / 1024) + (s.lang === 'fr' ? ' Kio' : ' KiB');

  el.classList.add('ngt');
  el.dataset.theme = o.theme;
  // Mounting again in the same element (another theme page): the previous mount's listeners go first.
  if (el.ngtAbort) el.ngtAbort.abort();
  const ac = new AbortController();
  el.ngtAbort = ac;
  const on = { signal: ac.signal };

  function skeleton() {
    const T = t();
    el.innerHTML = `
      <div class="ngt-mode" role="group" aria-label="${esc(T.operation)}">
        <button type="button" class="ngt-btn second" id="ngt-new" aria-pressed="${!adding()}">${esc(T.newTheme)}</button>
        <button type="button" class="ngt-btn second" id="ngt-add" aria-pressed="${adding()}" ${PUBLIC_THEME_APPEND ? '' : 'disabled aria-describedby="ngt-add-locked"'}>${esc(T.addGames)}</button>
      </div>
      ${PUBLIC_THEME_APPEND ? '' : `<p class="ngt-note" id="ngt-add-locked">${esc(T.addLocked)}</p>`}
      <section class="ngt-sec" aria-labelledby="ngt-games-title">
        <div class="ngt-head">
          <div><h2 id="ngt-games-title">${esc(T.s2Title)}</h2><p class="ngt-hint">${esc(adding() ? T.addHint : T.s2Hint)}</p></div>
          <div class="ngt-tools">
            <label class="ngt-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l6 6"/></svg><input type="search" id="ngt-q" maxlength="40" autocomplete="off" placeholder="${esc(T.gamesSearch)}" aria-label="${esc(T.gamesSearch)}" value="${esc(s.q)}"></label>
            <select id="ngt-filter" aria-label="${esc(T.gamesFilter)}">
              ${Object.entries(T.gameFilters).map(([id, label]) => `<option value="${id}" ${s.filter === id ? 'selected' : ''}>${esc(label)}</option>`).join('')}
            </select>
            <button type="button" class="ngt-link" id="ngt-clear">${esc(T.gamesClear)}</button>
          </div>
        </div>
        <p class="ngt-note">${esc(adding() ? T.addWhy : T.gamesWhy)}</p>
        <div id="ngt-existing" class="ngt-note" role="status" hidden></div>
        <p class="ngt-count" id="ngt-count" role="status"></p>
        <div class="ngt-picks" id="ngt-picks"></div>
        <p class="ngt-more"><button type="button" class="ngt-btn second" id="ngt-more"></button></p>
      </section>
      <section class="ngt-sec" aria-labelledby="ngt-apps-title">
        <h2 id="ngt-apps-title">${esc(T.appsTitle)}</h2>
        <p class="ngt-hint">${esc(T.appsHint)}</p>
        <div class="ngt-editors" id="ngt-editors"></div>
        <p id="ngt-app-status" class="ngt-msg" role="status" hidden></p>
        <button type="button" class="ngt-link" id="ngt-editor-fallback" hidden>${esc(T.appFallback)}</button>
      </section>
      <section class="ngt-sec" aria-labelledby="ngt-install-title" id="ngt-install">
        <h2 id="ngt-install-title">${esc(adding() ? T.addGames : T.s3Title)}</h2>
        <p class="ngt-note warn">${esc(adding() ? T.addEarly : T.early)}</p>
        <div class="ngt-install">
          <ol class="ngt-steps">${(adding() ? T.addSteps : T.steps).map(([h, p]) => `<li><h3>${esc(h)}</h3><p>${esc(p)}</p></li>`).join('')}</ol>
          <div class="ngt-panel">
            <h3>${esc(T.panelTitle)}</h3>
            <dl class="ngt-summary" id="ngt-summary"></dl>
            <label id="ngt-storage-text" for="ngt-storage"></label>
            <meter id="ngt-storage" min="0" max="1" value="0" hidden></meter>
            <p class="ngt-hint" id="ngt-storage-help" role="status"></p>
            <ul id="ngt-linked-files" hidden></ul>
            <button type="button" class="ngt-btn" id="ngt-start"></button>
            <p class="ngt-msg" id="ngt-msg" role="status"></p>
            <div id="ngt-confirm" hidden>
              <label class="ngt-agree"><input type="checkbox" id="ngt-agree"> <span>${esc(adding() ? T.addAgree : T.agree)}</span></label>
              <label class="ngt-agree" id="ngt-version-row" hidden><input type="checkbox" id="ngt-version-ok"> <span id="ngt-version-text"></span></label>
              <button type="button" class="ngt-btn" id="ngt-go" disabled>${esc(adding() ? T.addGames : T.go)}</button>
            </div>
            <div class="ngt-bar" id="ngt-bar" hidden><div id="ngt-fill"></div></div>
          </div>
        </div>
      </section>
      <dialog class="ngt-dialog ngt-editor-dialog" id="ngt-embedded" aria-label="${esc(T.appsTitle)}">
        <form method="dialog"><button class="ngt-btn second">${esc(T.closeEditor)}</button></form>
        <iframe allow="usb 'none'" title="${esc(T.appsTitle)}"></iframe>
      </dialog>
      <dialog class="ngt-dialog" id="ngt-no-games" aria-labelledby="ngt-no-games-title" aria-describedby="ngt-no-games-body">
        <h2 id="ngt-no-games-title">${esc(T.emptyTitle)}</h2>
        <p id="ngt-no-games-body">${esc(T.emptyBody)}</p>
        <div class="ngt-dialog-actions">
          <button type="button" class="ngt-btn" id="ngt-choose-games" autofocus>${esc(T.chooseGames)}</button>
          <button type="button" class="ngt-btn second" id="ngt-skip-games">${esc(T.skipGames)}</button>
        </div>
      </dialog>`;
    renderEditors();
    renderGames();
  }

  // ---- games ----
  const model = () => (s.calc && s.calc.info && s.calc.info.model) || null;
  const fileFor = (g) => { const m = model(); return m ? g.files[m] : g.files.n0115 || g.files.n0110 || g.files.n0120; };
  const area = () => {
    if (adding() && s.installed) return s.installed.free;
    const m = model(), models = s.manifest?.models;
    const entries = m ? Object.values(models?.[m] ?? {}) : Object.values(models ?? {}).flatMap(Object.values);
    return entries.length ? Math.min(...entries.map((e) => e.appsFlashEnd - e.appsFlashStart)) : null;
  };

  function renderGames() {
    const T = t();
    const matches = s.games.filter((g) => {
      if (s.q && !norm(g.t).includes(norm(s.q))) return false;
      if (s.filter === 'picked') return s.picked.has(g.id);
      if (s.filter === 'lite') return /-lite\.nwa$/i.test(fileFor(g)?.path ?? '');
      return true;
    });
    const shown = s.q || s.all ? matches : matches.filter((g, i) => i < FIRST || s.picked.has(g.id));
    $('#ngt-picks').innerHTML = shown.length ? shown.map((g) => {
      const f = fileFor(g), off = !f, on = s.picked.has(g.id);
      return `<label class="ngt-pick${off ? ' off' : ''}"><input type="checkbox" data-game="${g.id}" ${on ? 'checked' : ''} ${(off && !on) || s.busy ? 'disabled' : ''}>`
        + `${g.icon ? `<img src="${o.icons}${esc(g.icon)}" alt="" width="44" height="44" loading="lazy">` : '<img alt="">'}`
        + `<span><b>${esc(g.t)}</b><small>${off ? esc(T.noFileFor) : esc(kib(f.size) +
          (mVariant(f) ? ' · ' + mVariant(f) : ''))}</small></span></label>`;
    }).join('') : `<p class="ngt-empty">${esc(T.gamesEmpty)}</p>`;
    $('#ngt-more').hidden = !!s.q || matches.length <= FIRST;
    $('#ngt-more').textContent = s.all ? T.gamesLess : T.gamesAll.replace('{n}', matches.length);
    renderCount();
  }
  function mVariant(file) {
    if (/-lite\.nwa$/i.test(file.path)) return model() ? 'Lite' : t().variantLite;
    return model() ? t().variantStandard : '';
  }
  function renderCount() {
    const T = t(), picked = s.games.filter((g) => s.picked.has(g.id));
    $('#ngt-count').textContent = T.gameSelection(picked.length);
    const exact = s.prepared?.summary;
    const available = exact?.capacity ?? area();
    const used = exact?.used ?? (picked.reduce((n, g) => n + alignUp(fileFor(g)?.size ?? 0), 0)
      + [...s.apps.values()].reduce((n, nwa) => n + alignUp(nwa.length), 0));
    const incompatible = picked.some((g) => !fileFor(g)) || [...s.apps.keys()].some((id) => model() && !themeAppCatalog[id].models.includes(model()));
    const meter = $('#ngt-storage');
    meter.hidden = available === null;
    meter.max = available || 1;
    meter.value = Math.min(available ?? 0, used);
    $('#ngt-storage-text').textContent = exact ? T.storageChecked(kib(used), kib(available)) :
      available === null ? T.storageUnknown : T.storageEstimate(kib(used), kib(available));
    $('#ngt-storage-help').textContent = exact ? T.storageCheckedFree(kib(exact.free), used / SECTOR) :
      incompatible ? T.gamesUnavailable : available !== null && used > available
        ? T.storageOver(kib(used - available)) : available !== null ? T.storageFree(kib(available - used), kib(SECTOR)) : '';
    const files = $('#ngt-linked-files');
    files.hidden = !exact?.parts.length;
    files.innerHTML = exact?.parts.map((p) => `<li>${esc(p.name)} · ${esc(T.storageLinked(kib(p.rawBytes), kib(p.linkedBytes), kib(p.footprint)))}</li>`).join('') || '';
    $('#ngt-clear').hidden = !picked.length;
    $('#ngt-summary').innerHTML = `<dt>${esc(T.panelTheme)}</dt><dd>${esc(name())}</dd>`
      + `<dt>${esc(T.panelGames)}</dt><dd>${picked.length ? esc(picked.map((g) => g.t).join(', ')) : esc(T.panelNone)}</dd>`
      + `<dt>${esc(T.appsTitle)}</dt><dd>${s.apps.size ? esc([...s.apps.keys()].map((id) => themeAppCatalog[id].name).join(', ')) : esc(T.panelNone)}</dd>`;
    $('#ngt-go').disabled = s.busy || incompatible || !agreed() || (adding() ? !picked.length && !s.apps.size : !exact);
    if (!s.busy) $('#ngt-start').textContent = adding() ? (s.session ? T.addReconnect : T.addConnect) : exact ? T.checkAgain : T.checkInstall;
    if (s.installed) {
      $('#ngt-existing').hidden = false;
      $('#ngt-existing').textContent = T.keptGames.replace('{games}', s.installed.apps.map((a) => a.name).join(', ') || T.panelNone)
        .replace('{kb}', Math.floor(s.installed.free / 1024));
    }
  }

  function renderEditors() {
    const T = t();
    const active = document.activeElement?.dataset;
    $('#ngt-editors').innerHTML = s.appIds?.map((id) => {
      const { name: label, icon, description, models } = themeAppCatalog[id];
      const prepared = s.apps.get(id);
      return `
      <div class="ngt-editor">
        <div class="ngt-editor-heading"><img src="${icon}" width="48" height="32" alt="" loading="lazy"><h3>${label}</h3></div>
        <p>${esc(description[s.lang])}</p>
        <small>${models.map((m) => m.toUpperCase()).join(' · ')}</small>
        ${prepared ? `<strong>${esc(T.appPrepared(kib(prepared.length)))}</strong>` : ''}
        <button type="button" class="ngt-btn second" data-app-editor="${id}" ${s.busy ? 'disabled' : ''}>${esc(prepared ? T.editApp : T.prepareApp)} ${label}</button>
        ${prepared ? `<button type="button" class="ngt-link" data-remove-app="${id}" ${s.busy ? 'disabled' : ''}>${esc(T.removeApp)} ${label}</button>` : ''}
      </div>`;
    }).join('') || `<p class="ngt-empty">${esc(s.appIds === null ? T.appLoading : T.appUnavailable)}</p>`;
    const focusId = active?.appEditor ?? active?.removeApp;
    if (s.appIds?.includes(focusId)) $(`[data-app-editor="${focusId}"]`)?.focus({ preventScroll: true });
    const status = $('#ngt-app-status');
    status.hidden = !s.appStatus;
    status.textContent = s.appStatus ? T[s.appStatus.key].replace('{app}', themeAppCatalog[s.appStatus.id].name) : '';
    $('#ngt-editor-fallback').hidden = !['appBlocked', 'appClosed', 'appOpened'].includes(s.appStatus?.key);
  }

  function openEditor(id, embedded = false) {
    if (!s.appIds?.includes(id)) return;
    const request = newThemeAppRequest(id, s.lang);
    s.requests.delete(id);
    let source;
    if (embedded) {
      const dialog = $('#ngt-embedded'), frame = dialog.querySelector('iframe');
      dialog.showModal();
      frame.src = request.url;
      source = frame.contentWindow;
      dialog.addEventListener('close', () => {
        frame.removeAttribute('src');
        if (s.requests.get(id)?.token !== request.token) return;
        s.requests.delete(id);
        s.appStatus = { key: 'appClosed', id };
        renderEditors();
      }, { once: true });
    } else {
      source = window.open(request.url, '_blank');
      s.appStatus = { key: source ? 'appOpened' : 'appBlocked', id };
    }
    if (source) s.requests.set(id, { ...request, source, embedded });
    renderEditors();
  }

  window.addEventListener('message', (event) => {
    const id = event.data?.app;
    const message = themeAppMessage(event, s.requests.get(id), location.origin);
    if (!message) return;
    const accepted = !!message.bytes && !s.busy && el.isConnected;
    if (accepted) {
      invalidatePlan();
      s.apps.set(id, message.bytes);
      s.appStatus = { key: 'appQueued', id };
      renderEditors();
      renderCount();
    }
    try { message.reply(accepted); } catch { /* the editor may have closed */ }
    if (accepted && s.requests.get(id)?.embedded) {
      // Leave space for the editor to receive its acknowledgement before it is closed by the user.
      $('#ngt-embedded form button').focus();
    }
    if (accepted) s.requests.delete(id);
  }, on);
  window.addEventListener('focus', () => {
    let updated = false;
    for (const [id, request] of s.requests) {
      if (!request.source.closed && Date.now() < request.expires) continue;
      s.requests.delete(id);
      s.appStatus = { key: 'appClosed', id };
      updated = true;
    }
    if (updated) renderEditors();
  }, on);

  // ---- install ----
  const say = (text, cls = '') => { $('#ngt-msg').textContent = text; $('#ngt-msg').className = 'ngt-msg' + (cls ? ' ' + cls : ''); };
  const reason = (code) => t().reasons[code] || t().reasons.other;
  // Both boxes when the calculator runs a version this build hasn't been tried with (planFirmware's warning).
  function agreed() { return $('#ngt-agree').checked && (!s.versionWarning || $('#ngt-version-ok').checked); }
  function showVersionWarning(version) {
    s.versionWarning = version || null;
    $('#ngt-version-row').hidden = !version;
    $('#ngt-version-ok').checked = false;
    if (version) $('#ngt-version-text').textContent = t().untestedAgree(version);
  }
  const themeDir = () => new URL(`${o.theme}/`, DIST);
  function invalidatePlan() {
    if (!s.prepared) return;
    s.prepared = null;
    $('#ngt-confirm').hidden = true;
    say(t().selectionChanged);
  }
  function installError(e) {
    if (e.code === 'login') return t().gateExpiredBody;
    if (e.code === 'no-space' && Number.isFinite(e.needed) && e.needed > e.free) return t().storageMissing(kib(e.needed - e.free));
    return reason(e.code);
  }

  async function partFetcher() {
    const token = o.dev ? null : await o.token();
    if (!o.dev && token === undefined) return null;
    return async (file) => {
      const res = await fetch(new URL(file, themeDir()), token ? { headers: { authorization: `Bearer ${token}` } } : { cache: 'no-store' });
      if (res.status === 401 || res.status === 403) throw Object.assign(new Error('login'), { code: 'login' });
      if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { code: 'bad-download' });
      return new Uint8Array(await res.arrayBuffer());
    };
  }

  async function gameFiles(m) {
    const out = [];
    for (const g of s.games.filter((x) => s.picked.has(x.id))) {
      const f = g.files[m];
      if (!f) throw Object.assign(new Error(g.t), { code: 'unsupported-model' });
      let bytes;
      if (o.dev) {
        const res = await fetch('/db/numgames/files/' + f.path, { cache: 'no-store' });
        if (!res.ok) throw Object.assign(new Error(`${g.t}: HTTP ${res.status}`), { code: 'bad-download' });
        bytes = new Uint8Array(await res.arrayBuffer());
      } else {
        bytes = await o.fetchGame(g.id, m, f.path);
      }
      if (bytes.length !== f.size || (await sha256Hex(bytes)) !== f.sha256) throw Object.assign(new Error(g.t), { code: 'bad-file' });
      out.push({ nwa: bytes, name: g.t });
    }
    for (const [id, nwa] of s.apps) {
      // The card game already owns the NumCards calculator name in the game catalogue.
      out.push({ nwa, name: themeAppCatalog[id].name, appName: id === 'cards' ? 'NumCards Study' : undefined });
    }
    return out;
  }

  async function start(allowNoGames = false) {
    if (s.busy) return;
    if (!adding() && s.manifest && !s.picked.size && !s.apps.size && !allowNoGames) return warnNoGames(() => start(true));
    s.noGamesAllowed = allowNoGames;
    invalidatePlan();
    s.busy = true;
    lock();
    $('#ngt-confirm').hidden = true;
    try {
      const T = t();
      if (!s.manifest) { say(T.loadError, 'bad'); return; }
      if (!adding()) track('theme_install_click');
      if (!o.dev) {
        let ok = false;
        await new Promise((resolve) => { o.requireAccount(() => { ok = true; resolve(); }); setTimeout(resolve, 0); });
        if (!ok) return; // finish account creation, then click again
      }
      if (!navigator.usb) { say(T.noUsb, 'bad'); return; }
      await connect();
    }
    catch (e) { say(installError(e), 'bad'); }
    finally { s.busy = false; lock(); renderGames(); }
  }

  function lock() {
    for (const id of ['#ngt-start', '#ngt-new']) $(id).disabled = s.busy;
    $('#ngt-add').disabled = s.busy || !PUBLIC_THEME_APPEND;
    renderEditors();
    renderGames();
  }

  async function connect() {
    const T = t();
    const [{ Calculator }, fw] = await Promise.all([import('/website/installer/calculator.js'), import('/website/installer/firmware.js')]);
    say(T.connecting);
    try {
      // One connection per page: a second click reuses it, or closes it before opening a new one.
      if (s.calc && s.calc.usb.opened) await s.calc.readInfo();
      else {
        if (s.calc) await s.calc.close().catch(() => {});
        s.calc = null;
        s.calc = (await Calculator.reconnect()) || (await Calculator.request());
      }
    } catch (e) {
      s.calc = null;
      say(reason(e.code) + (e.detail ? ` (${e.detail})` : ''), 'bad');
      return;
    }
    const info = s.calc.info;
    if (adding()) {
      showVersionWarning(null);
      say(T.addChecking);
      const { ThemeGamesSession } = await import('/website/installer/theme-games.js');
      if (!s.session) s.session = await ThemeGamesSession.capture(s.calc, s.manifest);
      s.installed = await s.session.connect(s.calc);
      renderGames();
      if (s.installed.needsReset) { say(T.addReset); return; }
      say(T.addReady);
      $('#ngt-confirm').hidden = false;
      $('#ngt-agree').checked = false;
      $('#ngt-go').disabled = true;
      return;
    }
    const plan = fw.planFirmware(info, s.manifest);
    const untested = plan.warnings?.some(([code]) => code === 'untested-version');
    showVersionWarning(untested ? info.epsilon : null);
    renderGames(); // this model's files and sizes
    if (s.games.some((g) => s.picked.has(g.id) && !fileFor(g))) { say(T.gamesUnavailable, 'bad'); return; }
    if (!plan.ok) { say(`${T.found(info.model.toUpperCase(), info.epsilon)} ${reason(plan.reasons[0][0])}`, 'bad'); return; }
    say(T.phase.verify);
    const fetchPart = await partFetcher();
    if (!fetchPart) { say(T.gateExpiredBody, 'bad'); return; }
    const installer = new fw.FirmwareInstaller(s.calc);
    const linker = await import('/website/installer/nwa-link.js');
    const games = await gameFiles(info.model);
    const summary = await installer.prepare(s.manifest, fetchPart, { games, linker });
    s.prepared = { installer, summary };
    say(`${T.found(info.model.toUpperCase(), info.epsilon)} ${untested ? `${T.untested(info.epsilon)} ` : ''}${T.storageConfirm}`, untested ? 'warn' : '');
    $('#ngt-confirm').hidden = false;
    $('#ngt-agree').checked = false;
    $('#ngt-go').disabled = true;
  }

  async function install() {
    if (s.busy || !agreed() || $('#ngt-confirm').hidden) return;
    if (adding()) { await addGames(); return; }
    if (!s.prepared) return;
    if (!s.picked.size && !s.apps.size && !s.noGamesAllowed) return warnNoGames(() => { s.noGamesAllowed = true; install(); });
    s.busy = true;
    lock();
    $('#ngt-go').disabled = true;
    $('#ngt-start').disabled = true;
    $('#ngt-bar').hidden = false;
    $('#ngt-fill').style.width = '0';
    let writingStarted = false, verifiedApps = 0;
    try {
      const { installer, summary } = s.prepared;
      if (!o.dev && await o.token() === undefined) { invalidatePlan(); say(t().gateExpiredBody, 'bad'); return; }
      await installer.installPrepared(summary, {
        onProgress: (p) => {
          if (p.phase === 'apps' || p.phase === 'erase' || p.phase === 'write') writingStarted = true;
          if (p.phase === 'write' && p.total) $('#ngt-fill').style.width = `${Math.round((100 * p.done) / p.total)}%`;
          if (p.phase === 'game') {
            if (p.step === 'done') verifiedApps = p.index + 1;
            say(t().phase.game.replace('{name}', p.name).replace('{i}', p.index + 1).replace('{n}', p.total));
            return;
          }
          if (t().phase[p.phase]) say(t().phase[p.phase]);
        },
      });
      $('#ngt-fill').style.width = '100%';
      $('#ngt-confirm').hidden = true;
      say(t().done, 'ok');
      track('theme_install_ok', { model: s.calc.info.model, games: s.picked.size, apps: s.apps.size });
    } catch (e) {
      track('theme_install_fail', { model: s.calc && s.calc.info && s.calc.info.model, code: String(e.code || 'error').slice(0, 30) });
      s.prepared = null;
      $('#ngt-confirm').hidden = true;
      say(`${writingStarted ? t().partialInstall(verifiedApps) : t().failed} ${installError(e)}`, 'bad');
      $('#ngt-go').disabled = !agreed();
    } finally {
      s.busy = false;
      lock();
      renderGames();
      $('#ngt-start').textContent = t().retry;
      $('#ngt-start').disabled = false;
    }
  }

  function warnNoGames(onContinue) {
    s.afterWarning = onContinue;
    const dialog = $('#ngt-no-games');
    if (!dialog.open) dialog.showModal();
  }

  async function addGames() {
    if (!PUBLIC_THEME_APPEND || !s.session || (!s.picked.size && !s.apps.size)) return;
    s.busy = true;
    lock();
    $('#ngt-bar').hidden = false;
    $('#ngt-fill').style.width = '0';
    try {
      const linker = await import('/website/installer/nwa-link.js');
      const games = await gameFiles(s.calc.info.model);
      const result = await s.session.add(s.calc, games, linker, { onProgress: (p) => {
        if (p.phase === 'game') say(t().phase.game.replace('{name}', p.name).replace('{i}', p.index + 1).replace('{n}', p.total));
        else if (t().phase[p.phase]) say(t().phase[p.phase]);
      } });
      s.installed = result;
      s.picked.clear();
      s.apps.clear();
      s.appStatus = null;
      $('#ngt-fill').style.width = '100%';
      $('#ngt-confirm').hidden = true;
      say(t().addDone.replace('{n}', result.added), 'ok');
    } catch (e) {
      say(e.code === 'login' ? t().gateExpiredBody : `${t().addFailed} ${reason(e.code)}`, 'bad');
      $('#ngt-confirm').hidden = true;
    } finally { s.busy = false; lock(); renderGames(); }
  }

  el.addEventListener('click', (ev) => {
    const b = ev.target.closest('#ngt-start,#ngt-go,#ngt-clear,#ngt-more,#ngt-new,#ngt-add,#ngt-choose-games,#ngt-skip-games,#ngt-editor-fallback,[data-app-editor],[data-remove-app]');
    if (!b || s.busy) return;
    if (b.dataset.appEditor) { openEditor(b.dataset.appEditor); return; }
    if (b.id === 'ngt-editor-fallback' && s.appStatus) { openEditor(s.appStatus.id, true); return; }
    if (b.dataset.removeApp) {
      invalidatePlan();
      s.apps.delete(b.dataset.removeApp);
      s.requests.delete(b.dataset.removeApp);
      s.appStatus = null;
      renderEditors();
      renderCount();
      return;
    }
    if (b.id === 'ngt-choose-games' || b.id === 'ngt-skip-games') {
      $('#ngt-no-games').close();
      if (b.id === 'ngt-choose-games') $('#ngt-q').focus();
      else s.afterWarning?.();
      s.afterWarning = null;
      return;
    }
    if (b.id === 'ngt-new' || b.id === 'ngt-add') {
      const mode = b.id === 'ngt-add' ? 'add' : 'install';
      if (mode === 'add' && !PUBLIC_THEME_APPEND) return;
      if (mode === s.mode) return;
      invalidatePlan();
      s.mode = mode;
      s.session = null; s.installed = null; s.picked.clear();
      skeleton();
      return;
    }
    if (b.id === 'ngt-start') start();
    else if (b.id === 'ngt-go') install();
    else if (b.id === 'ngt-clear') { invalidatePlan(); s.picked.clear(); renderGames(); }
    else if (b.id === 'ngt-more') { s.all = !s.all; renderGames(); if (!s.all) el.scrollIntoView({ block: 'start' }); }
  }, on);
  el.addEventListener('change', (ev) => {
    if (s.busy) return;
    if (ev.target.id === 'ngt-filter') { s.filter = ev.target.value; renderGames(); return; }
    const box = ev.target.closest('[data-game]');
    if (box) {
      invalidatePlan();
      if (box.checked) s.picked.add(box.dataset.game); else s.picked.delete(box.dataset.game);
      if (s.filter === 'picked') { renderGames(); $('#ngt-filter').focus(); return; }
    }
    renderCount();
  }, on);
  el.addEventListener('input', (ev) => { if (ev.target.id === 'ngt-q') { s.q = ev.target.value.trim(); renderGames(); } }, on);

  skeleton();
  Promise.all([
    fetch('/website/home-themes/games.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : [])).catch(() => []),
    fetch(new URL(`${o.theme}/manifest.json`, DIST), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    fetch('/website/home-themes/apps.json').then((r) => r.ok ? r.json() : []).catch(() => []),
  ]).then(([games, manifest, appIds]) => {
    if (ac.signal.aborted) return;
    s.games = games;
    s.manifest = manifest;
    s.appIds = o.dev && !appIds.length ? Object.keys(themeAppCatalog) : appIds.filter((id) => Object.hasOwn(themeAppCatalog, id));
    renderEditors();
    renderGames();
  });

  return {
    goToInstall() {
      if (s.busy) return;
      const scrollToInstall = () => $('#ngt-install').scrollIntoView({ block: 'start' });
      if (!adding() && s.manifest && !s.picked.size && !s.apps.size) {
        warnNoGames(() => { scrollToInstall(); start(true); });
      } else scrollToInstall();
    },
    update({ lang }) {
      const next = lang === 'fr' ? 'fr' : 'en';
      if (next === s.lang || s.busy) return;
      if ($('#ngt-embedded').open) return; // keep the editor and its session intact while it is open
      s.lang = next;
      const msg = $('#ngt-msg').textContent;
      const wasConfirming = !$('#ngt-confirm').hidden;
      skeleton();
      $('#ngt-confirm').hidden = !wasConfirming;
      if (s.versionWarning) showVersionWarning(s.versionWarning);
      if (msg) say(msg);
    },
  };
}
