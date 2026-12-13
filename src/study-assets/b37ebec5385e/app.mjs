// /apps/study/: pick chapters, see the space they take, build the NumStudy app in the browser, then send it over USB in
// one click. There is no .nwa download (Max, 2026-11-29: "we only want one click download on our website").
// The account is asked for only at Send (website/accounts/app-gate.js, Max 2026-11-28).
import { embedPack } from './nwa.mjs';
import { writePack } from './pack.mjs';
import { STRINGS } from './strings.mjs';

const root = document.querySelector('[data-numstudy]');
const assets = new URL(root.dataset.assets, location.href);
const locale = document.documentElement.lang === 'fr' ? 'fr' : 'en';
const s = STRINGS[locale];
const $ = (id) => root.querySelector('#ns-' + id);
const INSTALLER = '/website/installer/';
const GATE = '/website/accounts/app-gate.js';
const params = new URLSearchParams(location.search);
const forTheme = params.has('themeApp');
let solveLinks = {};   // module id -> { label, example }: "Practise in NumSolve" (apps/solve/curriculum/study-links.json)
const SAVE = 'numstudy.v1';
const SECTOR = 64 * 1024;
const BUDGETS = [256, 512, 1024, 1536, 1920].map((k) => k * 1024);
const localDev = /^(localhost|127\.|\[::1\])/.test(location.hostname);

const num = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
const size = (b) => b >= 1024 * 1024 ? `${num.format(b / 1048576)} ${locale === 'fr' ? 'Mo' : 'MB'}`
  : `${Math.max(1, Math.round(b / 1024))} ${locale === 'fr' ? 'Ko' : 'KB'}`;
const alignUp = (n) => Math.ceil(n / SECTOR) * SECTOR;
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

let catalog;
const state = { level: '', picked: new Set(), title: '', budget: 1024 * 1024, calcFree: null };
let busy = false;

// ------------------------------------------------------------------------------------------------- saving the choice
function save() {
  try {
    localStorage.setItem(SAVE, JSON.stringify({ picked: [...state.picked], title: state.title, budget: state.budget,
      level: state.level, t: Date.now() }));
  } catch { /* private mode: the choice just isn't remembered */ }
}
function restore() {
  try {
    const v = JSON.parse(localStorage.getItem(SAVE) || 'null');
    if (!v) return;
    const known = new Set(catalog.modules.map((m) => m.id));
    for (const id of v.picked || []) if (known.has(id)) state.picked.add(id);
    if (typeof v.title === 'string') state.title = v.title.slice(0, 31);
    if (BUDGETS.includes(v.budget)) state.budget = v.budget;
    if (catalog.levels.includes(v.level)) state.level = v.level;
  } catch { /* ignore a damaged note */ }
}

// ------------------------------------------------------------------------------------------------------- rendering
// The library is about 275 chapters: the page never lists them all at once. Packs and chapters are two tabs; chapters
// show one subject at a time, or, while searching, every match grouped by subject.
const ui = { tab: 'packs', subject: '', query: '', open: new Set() };  // open: subjects unfolded under "All"
const fold = (t) => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[’'`]/g, ' ');
const subjectName = (subject) => s.subjects?.[subject] ?? subject;
const byId = new Map();
let hay = new Map();   // module id -> folded text it can be found by (title, subject, level, sheets, sections)

function indexCatalog() {
  for (const m of catalog.modules) {
    byId.set(m.id, m);
    hay.set(m.id, fold([m.title, m.subject, subjectName(m.subject), m.level,
      ...m.sheets.flatMap((x) => [x.title, ...x.sections])].join(' \n ')));
  }
}

// Search words, lightly stemmed so word forms meet: "dérivée" finds "dérivation", "fonctions" finds "fonction".
const stemWord = (w) => { const t = w.replace(/(ees|ee|es|e|s|x)$/, ''); return t.length >= 4 ? t : w; };
const words = () => fold(ui.query).split(/[^a-z0-9]+/).filter(Boolean).map(stemWord);
const atLevel = () => catalog.modules.filter((m) => !state.level || m.level === state.level);
function matches(m) {
  const w = words();
  return w.every((x) => hay.get(m.id).includes(x));
}
// The section titles a search hit, shown under the chapter so the student sees why it came up.
function hitSections(m) {
  const w = words();
  if (!w.length) return [];
  return m.sheets.flatMap((x) => x.sections).filter((t) => w.some((x) => fold(t).includes(x))).slice(0, 3);
}
const packsAtLevel = () => catalog.packs.filter((p) => p.modules.some((id) => !state.level || byId.get(id).level === state.level));
function packMatches(p) {
  const w = words();
  const text = fold(`${p.title[locale]} ${p.description[locale]} ${p.title.fr}`);
  return w.every((x) => text.includes(x) || p.modules.some((id) => hay.get(id).includes(x)));
}

function mark(text) {
  const w = words();
  if (!w.length) return esc(text);
  // Highlight on the folded text, mapped back character by character (folding keeps one char per char here).
  const f = fold(text);
  const on = new Array(text.length).fill(false);
  for (const x of w) for (let i = f.indexOf(x); i >= 0; i = f.indexOf(x, i + 1)) for (let k = 0; k < x.length; k++) on[i + k] = true;
  let out = '';
  let open = false;
  for (let i = 0; i < text.length; i++) {
    if (on[i] !== open) { out += on[i] ? '<mark>' : '</mark>'; open = on[i]; }
    out += esc(text[i]);
  }
  return out + (open ? '</mark>' : '');
}

function renderLevels() {
  const levels = ['', ...catalog.levels];
  $('levels').innerHTML = levels.map((l) =>
    `<button type="button" class="ns-seg-b" aria-pressed="${state.level === l}" data-level="${esc(l)}">${esc(l || s.allLevels)}</button>`).join('');
}

function renderTabs(packs, chapters) {
  for (const [tab, n] of [['packs', packs], ['chapters', chapters]]) {
    const b = $('tab-' + tab);
    b.setAttribute('aria-selected', String(ui.tab === tab));
    b.tabIndex = ui.tab === tab ? 0 : -1;
    $('n-' + tab).textContent = n;
    $('pane-' + tab).hidden = ui.tab !== tab;
  }
}

// A pack's level: its chapters' level, or '' when it mixes levels (languages).
function packLevel(p) {
  const levels = new Set(p.modules.map((id) => byId.get(id).level));
  return levels.size === 1 ? [...levels][0] : '';
}

function packCard(p) {
  const all = p.modules.every((id) => state.picked.has(id));
  const some = !all && p.modules.some((id) => state.picked.has(id));
  const bytes = p.modules.reduce((n, id) => n + byId.get(id).size, 0);
  return `<li class="ns-pack${all ? ' ns-on' : ''}"><div class="ns-pack-t"><strong>${mark(p.title[locale])}</strong>
<span class="note">${mark(p.description[locale])}</span>
<span class="note ns-pack-meta">${s.packChapters(p.modules.length)} · ${s.about} ${size(bytes)}${some ? ` · ${s.pickedIn(p.modules.filter((id) => state.picked.has(id)).length)}` : ''}</span></div>
<button type="button" class="btn ${all ? 'btn-2' : ''}" data-pack="${esc(p.id)}" aria-pressed="${all}">${all ? s.packRemove : s.packAdd}</button></li>`;
}

function renderPacks(list) {
  // With every level shown, packs come under a heading per level (in school order), mixed-level packs last.
  const groups = state.level ? [[state.level, list]]
    : [...catalog.levels, ''].map((l) => [l, list.filter((p) => packLevel(p) === l)]).filter(([, g]) => g.length);
  $('packs').innerHTML = groups.map(([l, g]) => `${state.level ? '' : `<h3 class="ns-pack-level">${esc(l || s.allLevels)}</h3>`}
<ul class="ns-packs">${g.map(packCard).join('')}</ul>`).join('');
  $('packs-none').hidden = list.length > 0;
  $('packs-none').textContent = ui.query ? s.noPacks(ui.query) : '';
}

function solveLink(id) {
  const l = solveLinks[id];
  if (!l) return '';
  const href = `${root.dataset.solve}?q=${encodeURIComponent(l.example)}`;
  return ` <a class="ns-text-button ns-solve" href="${esc(href)}" title="${esc(s.solveTitle(l.label, l.example))}">${esc(s.solveTry)}</a>`;
}

function chapterRow(m) {
  const hits = hitSections(m);
  return `<li class="ns-module${state.picked.has(m.id) ? ' ns-on' : ''}">
<label><input type="checkbox" data-module="${esc(m.id)}"${state.picked.has(m.id) ? ' checked' : ''}>
<span class="ns-m-title">${mark(m.title)}${state.level ? '' : ` <span class="ns-tag">${esc(m.level)}</span>`}</span>
<span class="note">${s.sheets(m.sheets.length)} · ${size(m.size)}${m.reviewer ? ` · ${esc(s.reviewed(m.reviewer))}` : ''}</span>
${hits.length ? `<span class="note ns-hits">${s.matchIn} ${hits.map(mark).join(' · ')}</span>` : ''}</label>
<button type="button" class="ns-text-button" data-preview="${esc(m.id)}">${s.preview}</button>${solveLink(m.id)}</li>`;
}

function renderChapters(found) {
  const level = atLevel();
  const subjects = catalog.subjects.filter((x) => level.some((m) => m.subject === x));
  if (ui.subject && !subjects.includes(ui.subject)) ui.subject = '';
  const searching = words().length > 0;
  // Subject buttons: how many chapters each has at this level, and how many are picked.
  $('subject-nav').innerHTML = [['', s.allSubjects, level], ...subjects.map((x) => [x, subjectName(x), level.filter((m) => m.subject === x)])]
    .map(([key, name, list]) => {
      const picked = list.filter((m) => state.picked.has(m.id)).length;
      const n = searching ? list.filter((m) => found.has(m.id)).length : list.length;
      return `<button type="button" class="ns-sub-b" data-subject="${esc(key)}" aria-pressed="${ui.subject === key}"${searching && !n ? ' disabled' : ''}>
${esc(name)} <span class="ns-sub-n">${n}</span>${picked ? `<span class="ns-sub-p" title="${esc(s.pickedIn(picked))}">${picked}✓</span>` : ''}</button>`;
    }).join('');
  const shown = level.filter((m) => found.has(m.id) && (!ui.subject || m.subject === ui.subject));
  const groups = subjects.filter((x) => shown.some((m) => m.subject === x));   // same order as the subject buttons
  $('list-head').innerHTML = searching ? `<p class="ns-count-line">${s.results(shown.length)}</p>` : '';
  // "All subjects" without a search: one folded section per subject (open the ones you want); otherwise a flat list.
  const folded = !searching && !ui.subject && groups.length > 1;
  $('subjects').innerHTML = groups.map((subject) => {
    const list = shown.filter((m) => m.subject === subject);
    const all = list.every((m) => state.picked.has(m.id));
    const picked = list.filter((m) => state.picked.has(m.id)).length;
    const tools = `<button type="button" class="ns-text-button" data-${all ? 'none' : 'all'}="${esc(subject)}">${all ? s.unpickAll : s.pickAll}</button>`;
    const body = `<ul class="ns-modules">${list.map(chapterRow).join('')}</ul>`;
    if (folded) {
      return `<details class="ns-subject ns-fold" data-fold="${esc(subject)}"${ui.open.has(subject) ? ' open' : ''}>
<summary><span class="ns-fold-t">${esc(subjectName(subject))}</span><span class="note">${s.packChapters(list.length)}${picked ? ` · ${s.pickedIn(picked)}` : ''}</span></summary>
<div class="ns-fold-tools">${tools}</div>${body}</details>`;
    }
    return `<section class="ns-subject"><div class="ns-subject-head"><h3>${esc(subjectName(subject))}</h3>${tools}</div>${body}</section>`;
  }).join('');
  $('chapters-none').hidden = shown.length > 0;
  // Nothing at this level, but something at another: say so, with a way to see it.
  const elsewhere = searching && !shown.length && state.level ? catalog.modules.filter(matches).length : 0;
  $('chapters-none').innerHTML = !searching ? '' : elsewhere
    ? `${esc(s.elsewhere(elsewhere))} <button type="button" class="ns-text-button" data-level="">${esc(s.allLevelsShow)}</button>`
    : esc(s.noChapters(ui.query));
}

function renderPicked() {
  const list = catalog.modules.filter((m) => state.picked.has(m.id));
  const groups = [...new Set(list.map((m) => m.subject))];
  $('picked').innerHTML = groups.map((subject) => `<li class="ns-picked-g"><span class="ns-picked-s">${esc(subjectName(subject))}</span><ul>${
    list.filter((m) => m.subject === subject).map((m) => `<li><span>${esc(m.title)}${state.level ? '' : ` <span class="ns-tag">${esc(m.level)}</span>`}</span>
<button type="button" class="ns-x" data-remove="${esc(m.id)}" aria-label="${esc(s.remove(m.title))}">×</button></li>`).join('')}</ul></li>`).join('');
  $('picked-empty').hidden = list.length > 0;
  $('clear-all').hidden = list.length === 0;
}

function renderLibrary() {
  const found = new Set(atLevel().filter(matches).map((m) => m.id));
  const packs = packsAtLevel().filter(packMatches);
  // A search that finds nothing in the open tab moves to the tab that has results.
  if (words().length) {
    if (ui.tab === 'packs' && !packs.length && found.size) ui.tab = 'chapters';
    else if (ui.tab === 'chapters' && !found.size && packs.length) ui.tab = 'packs';
  }
  renderTabs(packs.length, found.size);
  renderPacks(packs);
  renderChapters(found);
  $('q-clear').hidden = !ui.query;
}

// The name the app gets when the student types none: the ready-made pack's name when the choice is exactly that pack
// (in the page's language, so it is never carried from one language to the other), else "My sheets".
function autoTitle() {
  const p = catalog.packs.find((x) => x.modules.length === state.picked.size && x.modules.every((id) => state.picked.has(id)));
  return (p ? p.title[locale] : s.packNameDefault).slice(0, 31);
}

function totals() {
  const content = [...state.picked].reduce((n, id) => n + (byId.get(id)?.size || 0), 0);
  const raw = catalog.engine + (state.picked.size ? catalog.packOverhead + content : 0);
  const limit = state.calcFree ?? state.budget;
  return { content, raw, footprint: alignUp(raw), limit };
}

function renderSide() {
  const t = totals();
  $('count').textContent = s.selected(state.picked.size);
  const pct = (b) => `${Math.min(100, (100 * b) / t.limit)}%`;
  $('m-engine').style.width = pct(catalog.engine);
  $('m-content').style.width = pct(Math.max(0, t.raw - catalog.engine));
  // Keep the sheets visible on the bar even when they are a few KB of a large budget.
  if (t.raw > catalog.engine) $('m-content').style.width = `max(4px, ${pct(t.raw - catalog.engine)})`;
  $('meter').setAttribute('aria-label', `${size(t.footprint)} / ${size(t.limit)}`);
  $('meter').classList.toggle('ns-over', t.footprint > t.limit);
  $('total').textContent = `${s.about} ${size(t.footprint)} / ${size(t.limit)}`;
  const over = t.footprint > t.limit;
  if (over) showError(s.over(size(t.footprint - t.limit)));
  else if ($('error').dataset.kind === 'over') showError(null);
  $('send').disabled = busy || !state.picked.size || over;
  if (document.activeElement !== $('title')) $('title').value = state.title;
  $('title').placeholder = autoTitle();
  $('bar-text').textContent = s.bar(state.picked.size, `${size(t.footprint)} / ${size(t.limit)}`);
  renderPicked();
}

function renderBudget() {
  const options = BUDGETS.map((b, i) => `<option value="${b}"${b === state.budget ? ' selected' : ''}>${i === BUDGETS.length - 1 ? `Max. (${size(b)})` : size(b)}</option>`);
  $('budget').innerHTML = options.join('');
  $('budget').disabled = state.calcFree != null;
}

function renderAll() {
  renderLevels();
  renderLibrary();
  renderBudget();
  renderSide();
}

function showError(text, kind = 'over') {
  const e = $('error');
  e.hidden = !text;
  e.textContent = text || '';
  e.dataset.kind = text ? kind : '';
}

// ------------------------------------------------------------------------------------------------------ interaction
function pick(ids, on) {
  for (const id of ids) on ? state.picked.add(id) : state.picked.delete(id);
  save();
  renderLibrary();
  renderSide();
}

root.addEventListener('click', (ev) => {
  const b = ev.target.closest('button');
  if (!b || !root.contains(b) || b.disabled) return;
  if (b.dataset.level !== undefined) { state.level = b.dataset.level; save(); renderAll(); }
  if (b.id === 'ns-tab-packs' || b.id === 'ns-tab-chapters') { ui.tab = b.id.slice(7); renderLibrary(); }
  if (b.dataset.subject !== undefined) { ui.subject = b.dataset.subject; renderLibrary(); }
  if (b.dataset.pack) {
    const p = catalog.packs.find((x) => x.id === b.dataset.pack);
    pick(p.modules, !p.modules.every((id) => state.picked.has(id)));
  }
  if (b.dataset.all || b.dataset.none) {
    const subject = b.dataset.all || b.dataset.none;
    const ids = atLevel().filter((x) => x.subject === subject && matches(x)).map((x) => x.id);
    pick(ids, !!b.dataset.all);
  }
  if (b.dataset.remove) pick([b.dataset.remove], false);
  if (b.id === 'ns-clear-all') pick([...state.picked], false);
  if (b.id === 'ns-q-clear') { ui.query = ''; $('q').value = ''; renderLibrary(); $('q').focus(); }
  if (b.dataset.preview) preview(b.dataset.preview);
});
root.addEventListener('toggle', (ev) => {
  const d = ev.target;
  if (d.dataset?.fold) d.open ? ui.open.add(d.dataset.fold) : ui.open.delete(d.dataset.fold);
}, true);
// Arrow keys move between the two tabs (ARIA tabs pattern).
root.querySelector('.ns-tabs').addEventListener('keydown', (ev) => {
  if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
  ui.tab = ui.tab === 'packs' ? 'chapters' : 'packs';
  renderLibrary();
  $('tab-' + ui.tab).focus();
});
root.addEventListener('change', (ev) => {
  const c = ev.target;
  if (c.dataset?.module) pick([c.dataset.module], c.checked);
  if (c === $('budget')) { state.budget = Number(c.value); save(); renderSide(); }
});
let searchTimer;
$('q').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    const had = words().length > 0;
    ui.query = $('q').value.trim();
    if (!had && words().length) ui.subject = '';   // a new search looks in every subject
    renderLibrary();
  }, 120);
});
$('q').addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && $('q').value) { $('q').value = ''; ui.query = ''; renderLibrary(); } });
$('title').addEventListener('input', () => { state.title = $('title').value.slice(0, 31); save(); });

// The site header is sticky: the search bar and the side panel stick just below it, whatever its height.
const header = document.querySelector('header.top');
if (header && 'ResizeObserver' in window) {
  new ResizeObserver(() => root.style.setProperty('--ns-top', `${header.offsetHeight}px`)).observe(header);
}

// On a phone the side panel is below the list: a bar at the bottom keeps the count and the size in view.
const side = root.querySelector('.ns-side');
if ('IntersectionObserver' in window) {
  new IntersectionObserver(([e]) => { $('bar').hidden = e.isIntersecting || !catalog?.modules.length; }, { threshold: 0.05 }).observe(side);
}

// ----------------------------------------------------------------------------------------------------------- preview
const moduleCache = new Map();
function loadModule(id) {
  if (!moduleCache.has(id)) {
    moduleCache.set(id, fetch(new URL(`modules/${id}.json`, assets)).then((r) => {
      if (!r.ok) throw new Error('module ' + id);
      return r.json();
    }));
  }
  return moduleCache.get(id);
}

async function preview(id) {
  const meta = byId.get(id);
  const m = await loadModule(id);
  $('preview-title').textContent = `${meta.title} · ${meta.level}`;
  $('preview-body').innerHTML = m.sheets.map((sheet) => `<h3>${esc(sheet.title)}</h3>` + sheet.sections.map((sec) =>
    `<h4>${esc(sec.title)}</h4>` + sec.blocks.map((b) => b.kind === 'bullet' ? `<p class="ns-bullet">${esc(b.text)}</p>`
      : b.kind === 'remember' ? `<p class="ns-remember">${esc(b.text)}</p>` : `<p>${esc(b.text)}</p>`).join('')).join('')).join('');
  $('preview-meta').textContent = `${meta.id} v${meta.version} · ${meta.reviewer ? s.reviewed(meta.reviewer) : s.notReviewed}`;
  $('preview').showModal();
}
$('preview-close').addEventListener('click', () => $('preview').close());

// ------------------------------------------------------------------------------------------------- the calculator
let installerP;
function installerLib() {
  installerP ??= Promise.all([import(INSTALLER + 'calculator.js'), import(INSTALLER + 'installer.js'), import(INSTALLER + 'nwa-link.js')]);
  return installerP;
}
async function connect() {
  const [{ Calculator }, { Installer }, linker] = await installerLib();
  const calculator = (await Calculator.reconnect()) || await Calculator.request();
  return { calculator, installer: new Installer(calculator, linker) };
}

$('read-calc').addEventListener('click', async () => {
  if (!navigator.usb) { $('calc-status').textContent = s.usbOnly; return; }
  $('calc-status').textContent = s.budgetReading;
  try {
    const { installer } = await connect();
    const st = await installer.status();
    // An installed NumStudy is replaced in place, so its space counts as available.
    const mine = st.apps.find((a) => a.name === 'NumStudy AI' || a.name === 'NumStudy');
    state.calcFree = st.space.free + (mine ? mine.footprint : 0);
    $('calc-status').textContent = s.budgetCalc(size(state.calcFree));
  } catch (e) {
    state.calcFree = null;
    $('calc-status').textContent = e?.code === 'cancelled' ? '' : s.budgetCalcError;
  }
  renderBudget();
  renderSide();
});

// ----------------------------------------------------------------------------------------------------------- build
let templateP;
let synonymsP;
async function buildApp() {
  templateP ??= fetch(new URL('numstudy.nwa', assets)).then((r) => r.arrayBuffer()).then((b) => new Uint8Array(b));
  synonymsP ??= fetch(new URL('synonyms.json', assets)).then((r) => r.json());
  // Catalog order, so the same choice always gives the same app.
  const ids = catalog.modules.filter((m) => state.picked.has(m.id)).map((m) => m.id);
  const [template, synonyms, modules] = await Promise.all([templateP, synonymsP, Promise.all(ids.map(loadModule))]);
  const date = Number(new Date().toISOString().slice(0, 10).replace(/-/g, ''));
  const title = (state.title.trim() || autoTitle());
  let bytes = new TextEncoder().encode(title);
  const safe = bytes.length > 31 ? new TextDecoder().decode(bytes.subarray(0, 31)).replace(/�$/, '') : title;
  const pack = writePack({ title: safe, modules, synonyms, date });
  bytes = embedPack(template, pack);
  return bytes;
}

// ---------------------------------------------------------------------------------------------------- the account
let gateP;
async function accountReady(action) {
  gateP ??= import(GATE).catch(() => null);
  const g = await gateP;
  const a = g && await g.loadAuth();
  if (!a) {
    if (localDev) return true;  // local development without the site's accounts module
    showError(s.accountErr, 'account');
    return false;
  }
  const need = g.accountState(a);
  if (need === 'ok') return true;
  save();
  const back = `${location.pathname}?resume=${action}`;
  g.goAccount(need, back, locale);
  return false;
}

async function run(action) {
  if (busy || !state.picked.size) return;
  showError(null, 'action');
  $('status').textContent = '';
  if (!forTheme && !navigator.usb) { showError(s.usbOnly, 'action'); return; }
  busy = true;
  renderSide();
  const progress = $('progress');
  try {
    if (!forTheme && !(await accountReady(action))) return;
    $('status').textContent = s.building;
    const app = await buildApp();
    if (forTheme) {
      const { sendThemeApp } = await import(INSTALLER + 'theme-app-transfer.js');
      try { await sendThemeApp('study', app); }
      catch { showError(s.themeSendError, 'action'); return; }
      $('status').textContent = s.themeSent;
      return;
    }
    progress.hidden = false;
    progress.value = 0;
    const at = (pct) => { progress.value = pct; $('status').textContent = s.sendProgress(Math.round(pct)); };
    const { installer } = await connect();
    await installer.status();
    await installer.install(app, {
      onProgress: (p) => at(p.phase === 'erase' ? 20 * p.done / p.total : p.phase === 'write' ? 20 + 70 * p.done / p.total
        : p.phase === 'verify' ? 95 : p.phase === 'done' ? 100 : 0),
    });
    $('status').textContent = s.sent;
  } catch (e) {
    $('status').textContent = '';
    showError(s.sendErr[e?.code] || s.sendErr.other, 'action');
    console.error(e);
  } finally {
    progress.hidden = true;
    busy = false;
    renderSide();
  }
}
$('send').addEventListener('click', () => run('send'));

// ------------------------------------------------------------------------------------------------------------ start
async function start() {
  catalog = await fetch(new URL('catalog.json', assets)).then((r) => r.json());
  if (!catalog.modules.length) { $('empty').hidden = false; return; }
  $('workspace').hidden = false;
  $('usb-note').hidden = forTheme || !!navigator.usb;
  if (forTheme) {
    $('send').textContent = s.themeSend;
    $('read-calc').hidden = true;
    $('account-note').textContent = s.themeAccountNote;
  }
  solveLinks = await fetch(new URL('solve.json', assets)).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  indexCatalog();
  restore();
  ui.tab = state.picked.size ? 'chapters' : 'packs';
  // ?chapter=<id> (from NumSolve's "the lesson in NumStudy AI"): show that chapter and open its sheets
  const linked = byId.get(params.get('chapter') ?? '');
  if (linked) { ui.tab = 'chapters'; state.level = linked.level; ui.subject = linked.subject; }
  renderAll();
  if (linked) {
    root.querySelector(`[data-preview="${CSS.escape(linked.id)}"]`)?.closest('li')?.scrollIntoView({ block: 'center' });
    preview(linked.id).catch(() => {});
  }
  let resume = null;
  try { resume = (await import(GATE)).takeResume(['send']); } catch { /* no gate module */ }
  if (resume === 'send' && state.picked.size) { $('status').textContent = s.resumeSend; $('send').focus(); }
}
start().catch((e) => { console.error(e); $('empty').hidden = false; });
