// /apps/numsolve/: the NumSolve engine (WebAssembly, the same C as the calculator app) in the browser, and a one-click
// send of the calculator app, set up with the student's class and preferences (nwa.mjs writes its config block).
// Like NumStudy, there is no .nwa download (Max, 2026-11-29: "we only want one click download on our website"), and
// the account is asked for only at Send (website/accounts/app-gate.js, Max 2026-11-28).
// Exercises never leave the page. Analytics events (paused site-wide, website/analytics/track.js) carry only the mode,
// the problem type and the status, never what was typed.
import { loadEngine, METHODS } from './engine.mjs';
import { configure } from './nwa.mjs';
import { PHOTO_MAX_BYTES, fitEdge } from './photo.mjs';
import { decodeTransfer, encodeTransfer, mergeProgress, pickPrefs, syncWithAccount } from './progress.mjs';
import { STRINGS } from './strings.mjs';

const root = document.querySelector('[data-numsolve]');
const assets = new URL(root.dataset.assets, location.href);
const locale = document.documentElement.lang === 'fr' ? 'fr' : 'en';
const colon = locale === 'fr' ? '\u202f:' : ':';   // French puts a thin space before the colon
const s = STRINGS[locale];
const $ = (id) => root.querySelector('#sv-' + id);
const INSTALLER = '/website/installer/';
const forTheme = new URLSearchParams(location.search).has('themeApp');
const GATE = '/website/accounts/app-gate.js';
const SAVE = 'numsolve.v1';
let photoOn = false;   // the page allows it (data-photo="on") AND the Worker says the switch is on (GET /api/solve/photo)
const localDev = /^(localhost|127\.|\[::1\])/.test(location.hostname);
const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// The calculator's practice list (native/src/ui.c PRAC): kind, label, first class rank.
const PRACTICE = [['prio', 'Priorités opératoires', 1], ['frac', 'Fractions', 1], ['eq1', 'Équation du premier degré', 3],
  ['dev', 'Développer', 3], ['pgcd', 'PGCD', 3], ['pythagore', 'Pythagore', 3], ['ineq1', 'Inéquation du premier degré', 4],
  ['fact', 'Factoriser', 4], ['system', 'Système de deux équations', 4], ['eq2', 'Équation du second degré', 6],
  ['deriv', 'Dériver', 6], ['droite', 'Équation de droite', 5], ['scal', 'Produit scalaire', 6],
  ['ode1', "Équation y' = ay + b", 7], ['esp', "Espérance d'une loi", 6], ['loi', 'Lois géométrique et uniforme', 7]];

let ns, curriculum, methods, studyLinks = {}, papers = [];
const state = {
  mode: 'solve', level: -1, detail: 0, angle: 'rad', complex: false, hints: false, chapter: '',
  kind: '', diff: 1, practice: null, score: { ok: 0, n: 0 }, adapt: true,
  calc: { level: -1, theme: 'dark', angle: 'rad', detail: 0, learn: false },
};

// ------------------------------------------------------------------------------------------------------- settings
function save() {
  try {
    const { mode, level, detail, angle, complex, hints, chapter, kind, diff, calc, adapt } = state;
    localStorage.setItem(SAVE, JSON.stringify({ mode, level, detail, angle, complex, hints, chapter, kind, diff, calc, adapt }));
  } catch { /* private mode: settings just aren't remembered */ }
}
function restore() {
  const n = curriculum.levels.length;
  const okLevel = (v) => Number.isInteger(v) && v >= 0 && v < n;
  try {
    const v = JSON.parse(localStorage.getItem(SAVE) || 'null');
    if (v) {
      if (s.modes[v.mode]) state.mode = v.mode;
      if (okLevel(v.level)) state.level = v.level;
      if ([0, 1, 2].includes(v.detail)) state.detail = v.detail;
      if (v.angle === 'deg') state.angle = 'deg';
      state.complex = !!v.complex;
      state.hints = !!v.hints;
      if (typeof v.chapter === 'string') state.chapter = v.chapter;
      if (typeof v.kind === 'string') state.kind = v.kind;
      if ([1, 2, 3].includes(v.diff)) state.diff = v.diff;
      if (v.adapt === false) state.adapt = false;
      if (v.calc) {
        if (okLevel(v.calc.level)) state.calc.level = v.calc.level;
        if (v.calc.theme === 'light') state.calc.theme = 'light';
        if (v.calc.angle === 'deg') state.calc.angle = 'deg';
        if ([0, 1, 2].includes(v.calc.detail)) state.calc.detail = v.calc.detail;
        state.calc.learn = !!v.calc.learn;
      }
    }
  } catch { /* ignore a damaged note */ }
  const libre = curriculum.levels.findIndex((l) => l.id === 'libre');
  if (state.level < 0) state.level = libre >= 0 ? libre : n - 1;
  if (state.calc.level < 0) state.calc.level = state.level;
}
// Progress per practice kind and the imported list: this browser only (localStorage). Settings and counters (never the
// list or an exercise) can go to another device by a transfer link, or follow the account once sync is live (progress.mjs).
// progress[kind] = { n, ok, streak, miss, hard }: answers, right ones, right in a row, wrong in a row, right on Hard.
const PROGRESS = 'numsolve.progress.v1', LIST = 'numsolve.list.v1', LIST_MAX = 50;
let progress = {}, list = [];
function loadLocal() {
  try {
    const p = JSON.parse(localStorage.getItem(PROGRESS) || '{}');
    const num = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);
    for (const [k] of PRACTICE) if (p[k]) progress[k] = { n: num(p[k].n), ok: num(p[k].ok), streak: num(p[k].streak), miss: num(p[k].miss), hard: num(p[k].hard) };
  } catch { progress = {}; }
  try {
    const l = JSON.parse(localStorage.getItem(LIST) || '[]');
    if (Array.isArray(l)) list = l.filter((x) => typeof x === 'string').slice(0, LIST_MAX);
  } catch { list = []; }
}
function keep(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ } }
const level = () => curriculum.levels[state.level];
const opts = (extra = {}) => ({ rank: level().rank, track: level().track, angle: state.angle === 'deg', detail: 2,
  complex: state.complex, ...extra });

async function event(name, data) {
  try { (await import('/website/analytics/track.js')).track(name, data); } catch { /* analytics are optional */ }
}

// ------------------------------------------------------------------------------------------------------- controls
function levelOptions(select, value) {
  const groups = curriculum.groups.map((g) => `<optgroup label="${esc(g.label)}">${g.levels.map((id) => {
    const i = curriculum.levels.findIndex((l) => l.id === id);
    return i < 0 ? '' : `<option value="${i}"${i === value ? ' selected' : ''}>${esc(curriculum.levels[i].label)}</option>`;
  }).join('')}</optgroup>`).join('');
  const grouped = new Set(curriculum.groups.flatMap((g) => g.levels));
  const rest = curriculum.levels.map((l, i) => (grouped.has(l.id) ? '' : `<option value="${i}"${i === value ? ' selected' : ''}>${esc(l.label)}</option>`)).join('');
  select.innerHTML = groups + rest;
}

// The extras under the exercise box (page.mjs): one tab open at a time. Kept for this visit only (no new device item).
function showMore(id, focus = false) {
  for (const t of root.querySelectorAll('[data-more]')) {
    const on = t.dataset.more === id;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    $('more-' + t.dataset.more).hidden = !on;
    if (on && focus) t.focus();
  }
}
for (const t of root.querySelectorAll('[data-more]')) {
  t.addEventListener('click', () => showMore(t.dataset.more));
  t.addEventListener('keydown', (e) => {   // arrow keys move between tabs, as in any tab list
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const tabs = [...root.querySelectorAll('[data-more]')].filter((x) => !x.hidden);
    const i = tabs.indexOf(t);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    e.preventDefault();
    showMore(tabs[next].dataset.more, true);
  });
}

function renderControls() {
  levelOptions($('level'), state.level);
  for (const b of root.querySelectorAll('[data-detail]')) b.setAttribute('aria-pressed', String(Number(b.dataset.detail) === state.detail));
  $('angle').value = state.angle;
  $('complex').checked = state.complex;
  $('hints').checked = state.hints;
  for (const t of root.querySelectorAll('[data-mode]')) t.setAttribute('aria-selected', String(t.dataset.mode === state.mode));
  const m = state.mode;
  $('in-label').textContent = s.inputLabel[m];
  $('in').placeholder = s.placeholder[m];
  $('in').readOnly = m === 'practice';
  const two = m !== 'solve';
  $('in2-wrap').hidden = !two;
  $('in2').hidden = !two;
  if (two) { $('in2-label').textContent = s.input2Label[m]; $('in2').placeholder = s.placeholder2[m]; }
  $('run').textContent = s.run[m];
  $('practice').hidden = m !== 'practice';
  const photo = photoOn && m === 'solve';
  $('photo-go').hidden = !photo;
  $('photo-note').hidden = !photo;
  $('adapt').checked = state.adapt;
  renderPracticeKinds();
  renderPath();
  renderList();
  renderExamples();
  renderMethods();
  renderPapers();
  renderCalc();
}

// ----------------------------------------------------------------------------- mock exams (curriculum/papers.json)
// The papers for the class picked (Mode libre: all). Each question opens its correction in place (the engine solves its
// input with the page's detail level) and has a "got it" box; ticks stay in this browser (numsolve.papers.v1).
const PAPERS = 'numsolve.papers.v1';
const paperState = () => { try { const v = JSON.parse(localStorage.getItem(PAPERS) || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
const pts = (n) => locale === 'fr' ? String(n).replace('.', ',') : String(n);
function papersForClass() {
  const id = level().id;
  return papers.filter((p) => id === 'libre' || p.levels.includes(id));
}
function renderPapers() {
  const list = papersForClass();
  $('more-tab-papers').hidden = !list.length;
  if (!list.length) {
    if ($('more-tab-papers').getAttribute('aria-selected') === 'true') showMore('examples');
    return;
  }
  const st = paperState();
  const pick = list.find((p) => p.id === st.paper) ?? list[0];
  $('paper').innerHTML = list.map((p) => `<option value="${esc(p.id)}"${p === pick ? ' selected' : ''}>${esc(p.title)}</option>`).join('');
  const got = new Set(st.got?.[pick.id] ?? []);
  $('paper-body').innerHTML = `<p class="sv-paper-meta"><strong>${esc(pick.title)}</strong> · ${esc(s.paperMeta(pick.duration, pts(pick.points)))}</p>
    <p class="note">${esc(pick.intro)}</p>
    <p class="sv-score" id="sv-paper-score" aria-live="polite"></p>
    ${pick.exercises.map((e, i) => `<article class="sv-exo">
      <h3>${esc(s.paperExercise(i + 1, e.title, pts(e.points)))}</h3>${e.text ? `<p>${esc(e.text)}</p>` : ''}
      <ol class="sv-questions">${e.questions.map((q, j) => `<li>
        <p>${esc(q.q)} <span class="sv-tag">${esc(s.paperPts(pts(q.points)))}</span></p>
        <div class="sv-inline">
          <button type="button" class="btn btn-2" data-paper-q="${i}.${j}" aria-expanded="false">${s.paperShow}</button>
          <label class="sv-check"><input type="checkbox" data-paper-got="${i}.${j}"${got.has(`${i}.${j}`) ? ' checked' : ''}> ${s.paperGot}</label>
        </div>
        <details class="sv-tip"><summary>${s.paperTip}</summary><p>${esc(q.tip)}</p></details>
        <div class="sv-paper-sol" id="sv-psol-${i}-${j}" hidden></div>
      </li>`).join('')}</ol>
    </article>`).join('')}
    <p class="note"><button type="button" class="sv-text-button" id="sv-paper-reset">${s.paperReset}</button></p>`;
  paperScore(pick);
}
function currentPaper() { return papersForClass().find((p) => p.id === $('paper').value); }
function paperScore(p) {
  const got = new Set(paperState().got?.[p.id] ?? []);
  let n = 0;
  p.exercises.forEach((e, i) => e.questions.forEach((q, j) => { if (got.has(`${i}.${j}`)) n += q.points; }));
  $('paper-score').textContent = s.paperScore(pts(Math.round(n * 100) / 100), pts(p.points));
}
function setPaperState(fn) { const st = paperState(); fn(st); keep(PAPERS, st); }

function renderPracticeKinds() {
  const rank = level().rank;
  const kinds = PRACTICE.filter(([, , min]) => !rank || min <= rank);
  if (!kinds.some(([k]) => k === state.kind)) state.kind = kinds[0]?.[0] ?? 'eq1';
  $('kind').innerHTML = kinds.map(([k, label]) => `<option value="${k}"${k === state.kind ? ' selected' : ''}>${esc(label)}</option>`).join('');
  $('diff').value = String(state.diff);
  $('score').textContent = state.score.n ? s.practiceScore(state.score.ok, state.score.n) : '';
}

// ---------------------------------------------------------------------------------- path and revision suggestions
const kindsForClass = () => { const rank = level().rank; return PRACTICE.filter(([, , min]) => !rank || min <= rank).sort((x, y) => x[2] - y[2]); };
function kindStatus(k) {
  const p = progress[k];
  if (!p || !p.n) return 'new';
  return p.hard >= 3 ? 'mastered' : 'learning';
}
function renderPath() {
  const kinds = kindsForClass();
  $('path').innerHTML = kinds.map(([k, label]) => {
    const st = kindStatus(k), p = progress[k];
    return `<li class="sv-path-${st}"><span><strong>${esc(label)}</strong> <span class="sv-tag">${esc(s.pathStatus[st])}</span>${p?.n ? ` <span class="note">${esc(s.pathScore(p.ok, p.n))}</span>` : ''}</span>`
      + `<button type="button" class="sv-chip" data-practice="${k}">${esc(s.pathGo)}</button></li>`;
  }).join('');
  // revise first: tried at least 3 times and under 60 % right, weakest first; otherwise the first unmastered kind
  const weak = kinds.filter(([k]) => progress[k]?.n >= 3 && progress[k].ok / progress[k].n < 0.6)
    .sort((x, y) => progress[x[0]].ok / progress[x[0]].n - progress[y[0]].ok / progress[y[0]].n).slice(0, 3);
  let h;
  if (weak.length) h = `<p><strong>${esc(s.revise)}</strong></p><p class="sv-alts">${weak.map(([k, label]) => `<button type="button" class="sv-chip" data-practice="${k}">${esc(label)} · ${esc(s.reviseWhy(progress[k].ok, progress[k].n))}</button>`).join('')}</p>`;
  else {
    const next = kinds.find(([k]) => kindStatus(k) !== 'mastered');
    h = next ? `<p><strong>${esc(s.reviseNext)}</strong> <button type="button" class="sv-chip" data-practice="${next[0]}">${esc(next[1])}</button></p>` : `<p class="sv-ok">${esc(s.reviseDone)}</p>`;
  }
  $('revise').innerHTML = h;
}
function record(kind, diff, right) {
  const p = progress[kind] ?? (progress[kind] = { n: 0, ok: 0, streak: 0, miss: 0, hard: 0 });
  p.n++;
  if (right) { p.ok++; p.streak++; p.miss = 0; if (diff === 3) p.hard++; } else { p.streak = 0; p.miss++; }
  // personalised difficulty: up after 3 right in a row, down after 2 wrong in a row
  let note = '';
  if (state.adapt && right && p.streak >= 3 && state.diff < 3) { state.diff++; p.streak = 0; note = s.levelUp(s.difficulties[state.diff - 1]); }
  else if (state.adapt && !right && p.miss >= 2 && state.diff > 1) { state.diff--; p.miss = 0; note = s.levelDown(s.difficulties[state.diff - 1]); }
  if (note) { $('diff').value = String(state.diff); save(); }
  keep(PROGRESS, progress);
  renderPath();
  pushSync();
  return note;
}

// ------------------------------------------------------------------------------------------------- imported list
function renderList() {
  $('import-clear').hidden = !list.length;
  $('list').innerHTML = list.map((line) => {
    let ok = false;
    try { const r = ns.solve(line, opts()); ok = r.status === 'ok' || r.status === 'partial'; } catch { /* counted as not solved */ }
    return `<li><button type="button" class="sv-action" data-example="${esc(line)}"><code>${esc(line)}</code><span class="sv-tag">${ok ? '✓ ' + esc(s.listOk) : '⚠ ' + esc(s.listNo)}</span></button></li>`;
  }).join('');
  return list.length;
}
function importText(text) {
  const lines = String(text).split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l) => l.slice(0, ns.maxInput));
  const cut = lines.length > LIST_MAX;
  list = lines.slice(0, LIST_MAX);
  keep(LIST, list);
  renderList();
  if (!list.length) { $('import-status').textContent = s.importEmpty; return; }
  const ok = [...$('list').querySelectorAll('.sv-tag')].filter((t) => t.textContent.startsWith('✓')).length;
  $('import-status').textContent = s.importDone(ok, list.length, cut);
  event('numsolve_list_imported', { count: list.length, solved: ok, rank: level().rank });
}

function renderExamples() {
  const ids = level().chapters;
  const chapters = ids.map((id) => curriculum.chapters.find((c) => c.id === id)).filter(Boolean);
  if (!chapters.some((c) => c.id === state.chapter)) state.chapter = chapters[0]?.id ?? '';
  $('chapter').innerHTML = chapters.map((c) => `<option value="${c.id}"${c.id === state.chapter ? ' selected' : ''}>${esc(c.label)}</option>`).join('');
  const ch = chapters.find((c) => c.id === state.chapter);
  renderStudy(ch);
  const list = $('actions');
  if (!ch || !ch.actions.length) { list.innerHTML = `<li class="note">${esc(s.actionsNone)}</li>`; return; }
  list.innerHTML = ch.actions.map((a) => {
    const usable = a.example && (a.status === 'available' || a.status === 'partial');
    const tag = a.status !== 'available' ? `<span class="sv-tag">${esc(s.statusTag[a.status] ?? a.status)}</span>` : '';
    return usable
      ? `<li><button type="button" class="sv-action" data-example="${esc(a.example)}"><strong>${esc(a.label)}</strong>${tag}<code>${esc(a.example)}</code></button></li>`
      : `<li><span class="sv-action sv-off"><strong>${esc(a.label)}</strong>${tag}</span></li>`;
  }).join('');
}

// the NumStudy AI lessons behind this chapter (spec §31); the student's own level first
const STUDY_LEVEL = (rank) => (rank <= 4 ? '3e' : rank === 5 ? 'Seconde' : rank === 6 ? 'Première' : 'Terminale');
function renderStudy(ch) {
  const el = $('study');
  const list = ch ? studyLinks[ch.id] ?? [] : [];
  el.hidden = !list.length;
  if (!list.length) return;
  const rank = level().rank;
  const mine = rank ? STUDY_LEVEL(rank) : '';
  const sorted = [...list].sort((a, b) => (b.level === mine) - (a.level === mine));
  const href = (id) => `${root.dataset.study}?chapter=${encodeURIComponent(id)}`;
  el.innerHTML = `${esc(s.studyLesson)} ${sorted.map((m) => `<a href="${esc(href(m.id))}">${esc(m.title)}</a>${m.level === mine ? '' : ` <span class="sv-tag">${esc(m.level)}</span>`}`).join(' · ')}`;
}

function renderMethods() {
  const rank = level().rank;
  const shown = methods.methods.filter((m) => !rank || (m.min_rank ?? 0) <= rank);
  $('methods').innerHTML = shown.map((m) => `<details class="sv-method"><summary>${esc(m.label)}</summary>
    <ul>${m.lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
    ${m.example ? `<p><button type="button" class="sv-text-button" data-example="${esc(m.example)}">${s.tryIt} : <code>${esc(m.example)}</code></button></p>` : ''}
  </details>`).join('');
}

function renderCalc() {
  levelOptions($('c-level'), state.calc.level);
  $('c-theme').value = state.calc.theme;
  $('c-angle').value = state.calc.angle;
  $('c-detail').value = String(state.calc.detail);
  $('c-learn').checked = state.calc.learn;
}

// ------------------------------------------------------------------------------------------------------- results
const REL = { equiv: '⇔', implies: '⇒', approx: '≈', calc: '=', info: '', check: '✓' };

function stepHtml(st, i, detail, hints) {
  const rel = REL[st.kind] ?? '';
  const above = st.above ? ` <span class="sv-tag">${esc(s.aboveClass)}</span>` : '';
  let body = '';
  if (st.before) body += `<p class="sv-math">${esc(st.before)}</p>`;
  if (st.after) body += `<p class="sv-math">${rel ? `<span class="sv-rel">${rel}</span> ` : ''}${esc(st.after)}</p>`;
  if (st.text) body += `<p>${esc(st.text)}</p>`;
  if (detail >= 2 && st.detail) body += `<p class="note">${esc(st.detail)}</p>`;
  if (detail >= 2 && st.prop) body += `<p class="note"><strong>${s.prop} :</strong> ${esc(st.prop)}</p>`;
  if (detail >= 2 && st.cond) body += `<p class="note"><strong>${s.cond} :</strong> ${esc(st.cond)}</p>`;
  const title = `<strong>${i + 1}. ${esc(st.title)}</strong>${above}`;
  if (hints && st.hint) {
    return `<li class="sv-step"><p>${title}</p><p class="sv-hint">${esc(st.hint)}</p>
      <details><summary>${s.showSolution}</summary>${body}</details></li>`;
  }
  return `<li class="sv-step"><p>${title}</p>${body}</li>`;
}

function tableHtml(t) {
  const n = t.points.length;
  const head = `<tr><th scope="col">${esc(t.var || 'x')}</th>${t.points.map((p, i) => `<th scope="col" class="sv-pt">${esc(p)}</th>${i < n - 1 ? '<th class="sv-gap"></th>' : ''}`).join('')}</tr>`;
  const rows = t.rows.map((row) => {
    const cells = row.cells.map((c, k) => {
      const point = k % 2 === 0;
      if (!row.variation) {
        if (c === '||') return '<td class="sv-forbid" aria-label="valeur interdite"></td>';
        return `<td class="${point ? 'sv-pt' : 'sv-gap'}">${esc(c)}</td>`;
      }
      if (!point) {
        const arrow = c === '/' ? '↗' : c === '\\' ? '↘' : c === '-' ? '→' : '';
        return `<td class="sv-gap sv-arrow">${arrow}</td>`;
      }
      const prev = k > 0 ? row.cells[k - 1] : '', next = k < row.cells.length - 1 ? row.cells[k + 1] : '';
      const pos = (before, after) => ((before === '/' || after === '\\') ? 'sv-top' : (before === '\\' || after === '/') ? 'sv-bottom' : '');
      if (c.includes('||')) {
        const [l, r] = c.split('||');
        return `<td class="sv-pt sv-forbid-v"><span class="${pos(prev, '')}">${esc(l)}</span><span class="sv-bars" aria-label="valeur interdite"></span><span class="${pos('', next)}">${esc(r)}</span></td>`;
      }
      return `<td class="sv-pt"><span class="${pos(prev, next)}">${esc(c)}</span></td>`;
    }).join('');
    return `<tr class="${row.variation ? 'sv-var' : ''}"><th scope="row">${esc(row.label)}</th>${cells}</tr>`;
  }).join('');
  const caption = t.type === 'variations' ? 'Tableau de variations' : t.type === 'sign' ? 'Tableau de signes' : 'Tableau de valeurs';
  return `<div class="sv-table-wrap"><table class="sv-table"><caption>${caption}</caption>${head}${rows}</table></div>`;
}

function verdictHtml(r) {
  const c = r.correct;
  const [cls, text] = c === 1 ? ['sv-ok', s.right] : c === 0 ? ['sv-bad', s.wrong] : c === 2 ? ['sv-warn', s.partly] : ['sv-warn', s.cantTell];
  // the engine's feedback for a right answer is often just "C'est juste.": the verdict already says it
  const same = r.feedback && /^c.est juste\.?$/i.test(r.feedback.trim());
  return `<p class="sv-verdict ${cls}">${c === 1 ? '✓' : c === 0 ? '×' : '?'} ${esc(text)}</p>${r.feedback && !same ? `<p>${esc(r.feedback)}</p>` : ''}`;
}

function resultHtml(r, { verdict = false, solutionOf = null } = {}) {
  const detail = state.detail;
  let h = '';
  if (verdict) {
    h += verdictHtml(r);
    if (solutionOf) h += `<p><button type="button" class="btn btn-2" data-solution="${esc(solutionOf)}">${s.showSolution}</button></p>`;
    return h;
  }
  if (r.status !== 'ok' && r.status !== 'partial') {
    h += `<h2>${esc(r.typeLabel || s.result)}</h2><p class="sv-error">${esc(r.message || r.status)}</p>`;
    if (r.warnings.length) h += `<ul class="sv-warnings">${r.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>`;
    return h;
  }
  h += `<div class="sv-res-head"><h2>${esc(r.typeLabel || s.result)}</h2><span class="sv-tag">${esc(s.details[detail])}</span></div>`;
  if (r.problem) h += `<p class="sv-math sv-problem">${esc(r.problem)}</p>`;
  if (r.method) h += `<p class="note">${s.method}${colon} ${esc(r.method)}${r.levelAbove ? ` <span class="sv-tag">${esc(s.aboveClass)}</span>` : ''}</p>`;
  if (r.domain) h += `<p class="note">${s.domain}${colon} ${esc(r.domain)}</p>`;
  h += `<div class="sv-answer"><p class="sv-math">${esc(r.answer)}</p>${r.approx ? `<p class="note">≈ ${esc(r.approx)}</p>` : ''}</div>`;
  if (r.conditions) h += `<p class="note">${s.conditions}${colon} ${esc(r.conditions)}</p>`;
  if (r.verify !== 'none' && r.verifyText) {
    const good = r.verify === 'exact' || r.verify === 'numeric';
    h += `<p class="${good ? 'sv-ok' : 'sv-warn'}">${good ? '✓' : '⚠'} ${esc(r.verifyText)}</p>`;
  }
  if (r.warnings.length) h += `<h3>${s.warnings}</h3><ul class="sv-warnings">${r.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>`;
  const steps = r.steps.filter((st) => st.rule !== 'conclusion');
  const shown = steps.filter((st) => st.level <= detail);
  if (steps.length) {
    h += `<h3>${s.steps(shown.length)}</h3><ol class="sv-steps">${shown.map((st, i) => stepHtml(st, i, detail, state.hints)).join('')}</ol>`;
    if (shown.length < steps.length) h += `<p class="note"><button type="button" class="sv-text-button" data-more>${esc(s.moreSteps(steps.length - shown.length))}</button></p>`;
  }
  if (r.tables.length) h += `<h3>${s.tables}</h3>${r.tables.map(tableHtml).join('')}`;
  if (r.plot) {
    const xs = interestingX(r);
    h += `<h3>${s.graph}</h3><canvas class="sv-graph" width="720" height="420" data-plot="${esc(r.plot)}" data-xs="${xs.join(' ')}"></canvas><p class="note sv-readout" aria-live="polite">${s.graphHelp}</p>`;
  }
  const alts = r.alternatives.filter((a) => METHODS[a.id] && a.id !== r.methodId);
  if (alts.length) h += `<h3>${s.alternatives}</h3><p class="sv-alts">${alts.map((a) => `<button type="button" class="sv-chip" data-method="${a.id}">${esc(a.label)}</button>`).join('')}</p>`;
  return h;
}

let last = null;   // { kind, input, method } of the result on screen, to redraw it when the detail changes
function show(html) {
  const el = $('result');
  el.innerHTML = html;
  el.hidden = false;
  for (const c of el.querySelectorAll('canvas[data-plot]')) drawGraph(c);
}

function solve(input, method = 'auto') {
  if (!input.trim()) return;
  let r;
  try { r = ns.solve(input, opts({ method })); } catch { r = { status: 'syntax', message: s.loadError, steps: [], tables: [], warnings: [], alternatives: [] }; }
  last = { kind: 'solve', input, method, r };
  const ok = r.status === 'ok' || r.status === 'partial';
  show(resultHtml(r) + (ok ? `<p class="sv-share"><button type="button" class="sv-chip" data-share="link">${esc(s.share.link)}</button> <button type="button" class="sv-chip" data-share="text">${esc(s.share.text)}</button> <span class="note" id="sv-share-status" role="status"></span></p>` : ''));
  // Only the kind of problem and how it went: never the exercise itself (spec §38, §40).
  event(r.status === 'unsupported' ? 'numsolve_solve_unsupported' : 'numsolve_solve_completed',
    { type: r.type ?? null, status: r.status, method, rank: level().rank });
}

function check(kind) {
  const a = $('in').value, b = $('in2').value;
  if (!a.trim() || !b.trim()) return;
  const r = kind === 'step' ? ns.verifyStep(a, b, opts()) : ns.verify(a, b, opts());
  last = { kind, input: a };
  show(resultHtml(r, { verdict: true, solutionOf: kind === 'step' ? null : a }));
  if (state.mode === 'practice' && state.practice && (r.correct === 1 || r.correct === 0)) {
    state.score.n++;
    if (r.correct === 1) state.score.ok++;
    const note = record(state.kind, state.diff, r.correct === 1);
    $('score').textContent = s.practiceScore(state.score.ok, state.score.n) + (note ? ' ' + note : '');
  }
  event('numsolve_check_completed', { mode: state.mode, status: r.status, correct: r.correct, rank: level().rank });
}

function newExercise() {
  const seed = (crypto.getRandomValues(new Uint32Array(1))[0]) >>> 0;
  const ex = ns.practice(state.kind, state.diff, seed, opts());
  state.practice = ex;
  $('in').value = ex ?? '';
  $('in2').value = '';
  $('result').hidden = true;
  $('in2').focus();
  event('numsolve_practice_started', { kind: state.kind, difficulty: state.diff, rank: level().rank });
}

// ------------------------------------------------------------------------------------------------------- graph
// The x values worth seeing: the tables' points and the solutions' approximations ("2", "−1,5", "≈ 0,7071").
function interestingX(r) {
  const num = (t) => Number(String(t).replace(/−/g, '-').replace(/\s/g, '').replace(',', '.'));
  const xs = [];
  for (const t of r.tables) for (const p of t.points) { const v = num(p); if (Number.isFinite(v)) xs.push(v); }
  const text = `${r.answer ?? ''} ${r.approx ?? ''}`;
  if (/^S\s*=|≈/.test(text) || r.type?.startsWith('eq') || r.type?.startsWith('ineq')) {
    for (const m of text.matchAll(/−?\d+(?:,\d+)?/g)) { const v = num(m[0]); if (Number.isFinite(v) && Math.abs(v) < 1e4) xs.push(v); }
  }
  return xs;
}
function drawGraph(canvas) {
  const expr = canvas.dataset.plot;
  const W = canvas.width, H = canvas.height, N = W;
  let x0 = -10, x1 = 10;
  const xs = (canvas.dataset.xs || '').split(' ').filter(Boolean).map(Number).filter(Number.isFinite);
  if (xs.length) {
    const a = Math.min(...xs), b = Math.max(...xs), half = Math.max(4, (b - a) / 2 + 3), mid = (a + b) / 2;
    x0 = mid - half; x1 = mid + half;
  }
  const ys = ns.plot(expr, x0, x1, N);
  if (!ys) { canvas.remove(); return; }
  const fin = ys.filter((y) => y !== null && Number.isFinite(y)).sort((a, b) => a - b);
  if (!fin.length) { canvas.remove(); return; }
  let lo = fin[Math.floor(fin.length * 0.05)], hi = fin[Math.floor(fin.length * 0.95)];
  if (hi - lo < 1e-9) { lo -= 1; hi += 1; }
  const pad = (hi - lo) * 0.15;
  lo -= pad; hi += pad;
  if (lo > 0 && lo < (hi - lo)) lo = -(hi - lo) * 0.08;
  if (hi < 0 && -hi < (hi - lo)) hi = (hi - lo) * 0.08;
  const css = getComputedStyle(root);
  const col = (v, d) => css.getPropertyValue(v).trim() || d;
  const ctx = canvas.getContext('2d');
  const sx = (x) => ((x - x0) / (x1 - x0)) * W, sy = (y) => H - ((y - lo) / (hi - lo)) * H;
  ctx.fillStyle = col('--panel-3', '#0B1A1C'); ctx.fillRect(0, 0, W, H);
  const step = (span) => { const r = 10 ** Math.floor(Math.log10(span / 8)); return [1, 2, 5, 10].map((k) => k * r).find((v) => span / v <= 10); };
  ctx.strokeStyle = col('--panel-2', '#1F4245'); ctx.lineWidth = 1;
  const gx = step(x1 - x0), gy = step(hi - lo);
  for (let v = Math.ceil(x0 / gx) * gx; v <= x1; v += gx) { ctx.beginPath(); ctx.moveTo(Math.round(sx(v)) + 0.5, 0); ctx.lineTo(Math.round(sx(v)) + 0.5, H); ctx.stroke(); }
  for (let v = Math.ceil(lo / gy) * gy; v <= hi; v += gy) { ctx.beginPath(); ctx.moveTo(0, Math.round(sy(v)) + 0.5); ctx.lineTo(W, Math.round(sy(v)) + 0.5); ctx.stroke(); }
  ctx.strokeStyle = col('--ink-2', '#A7BDBA');
  ctx.beginPath(); ctx.moveTo(sx(0), 0); ctx.lineTo(sx(0), H); ctx.moveTo(0, sy(0)); ctx.lineTo(W, sy(0)); ctx.stroke();
  ctx.fillStyle = col('--ink-2', '#A7BDBA'); ctx.font = '13px system-ui, sans-serif';
  ctx.fillText(String(gx), sx(gx) + 3, Math.min(H - 4, Math.max(14, sy(0) + 15)));
  ctx.fillText(String(gy), Math.min(W - 30, Math.max(3, sx(0) + 5)), sy(gy) - 3);
  ctx.strokeStyle = col('--accent', '#F5609F'); ctx.lineWidth = 2.5;
  ctx.beginPath();
  let pen = false;
  for (let i = 0; i < N; i++) {
    const y = ys[i];
    if (y === null || !Number.isFinite(y)) { pen = false; continue; }
    const px = (i / (N - 1)) * W, py = sy(y);
    const prev = i ? ys[i - 1] : null;
    // never join across a jump that crosses the whole window (a vertical asymptote)
    if (pen && prev !== null && ((sy(prev) < 0 && py > H) || (sy(prev) > H && py < 0))) pen = false;
    const cy = Math.max(-H, Math.min(2 * H, py));
    if (pen) ctx.lineTo(px, cy); else ctx.moveTo(px, cy);
    pen = true;
  }
  ctx.stroke();
  const readout = canvas.nextElementSibling;
  const fmt = new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { maximumFractionDigits: 3 });
  canvas.addEventListener('pointermove', (e) => {
    const rect = canvas.getBoundingClientRect();
    const i = Math.max(0, Math.min(N - 1, Math.round(((e.clientX - rect.left) / rect.width) * (N - 1))));
    const x = x0 + ((x1 - x0) * i) / (N - 1);
    readout.textContent = ys[i] === null ? `x = ${fmt.format(x)}` : `x = ${fmt.format(x)} ; y = ${fmt.format(ys[i])}`;
  });
}

// ------------------------------------------------------------------------------------------------------- events
function run() {
  if (state.mode === 'solve') solve($('in').value);
  else check(state.mode === 'step' ? 'step' : 'verify');
}
$('work').addEventListener('submit', (e) => { e.preventDefault(); run(); });
for (const t of root.querySelectorAll('[data-mode]')) {
  t.addEventListener('click', () => {
    state.mode = t.dataset.mode;
    state.practice = null;
    $('result').hidden = true;
    renderControls();
    if (state.mode === 'practice') newExercise();
    save();
  });
}
// the calculator gets the same class as the solver, unless the student picked another one there
let calcLevelPicked = false;
$('level').addEventListener('change', () => {
  state.level = Number($('level').value);
  state.chapter = '';
  if (!calcLevelPicked) state.calc.level = state.level;
  renderControls();
  save();
  event('numsolve_level_selected', { rank: level().rank });
});
for (const b of root.querySelectorAll('[data-detail]')) {
  b.addEventListener('click', () => { state.detail = Number(b.dataset.detail); renderControls(); save(); redraw(); });
}
$('angle').addEventListener('change', () => { state.angle = $('angle').value; save(); redraw(); });
$('complex').addEventListener('change', () => { state.complex = $('complex').checked; save(); redraw(); });
$('hints').addEventListener('change', () => { state.hints = $('hints').checked; save(); redraw(); });
$('chapter').addEventListener('change', () => {
  state.chapter = $('chapter').value; renderExamples(); save();
  event('numsolve_module_selected', { chapter: state.chapter, rank: level().rank });
});
$('kind').addEventListener('change', () => { state.kind = $('kind').value; save(); newExercise(); });
$('diff').addEventListener('change', () => { state.diff = Number($('diff').value); save(); newExercise(); });
$('new').addEventListener('click', newExercise);
$('adapt').addEventListener('change', () => { state.adapt = $('adapt').checked; save(); });
$('path-reset').addEventListener('click', () => {
  if (!window.confirm(s.pathResetAsk)) return;
  progress = {};
  try { localStorage.removeItem(PROGRESS); } catch { /* nothing to clear */ }
  renderPath();
});
$('import-go').addEventListener('click', () => importText($('import-text').value));
$('import-file').addEventListener('change', async () => {
  const f = $('import-file').files?.[0];
  if (!f) return;
  try {
    if (f.size > 64 * 1024) throw new Error('too big');
    const text = await f.text();
    $('import-text').value = text;
    importText(text);
  } catch { $('import-status').textContent = s.importFileErr; }
  $('import-file').value = '';
});
$('import-clear').addEventListener('click', () => {
  list = [];
  try { localStorage.removeItem(LIST); } catch { /* nothing to clear */ }
  $('import-status').textContent = '';
  renderList();
});
function shareLink(input) {
  const u = new URL(location.pathname, location.origin);
  u.searchParams.set('q', input);
  return u.href;
}
function solutionText(r, input) {
  const lines = [r.problem || input, r.answer];
  const steps = r.steps.filter((st) => st.rule !== 'conclusion' && st.level <= state.detail);
  steps.forEach((st, i) => {
    lines.push(`${i + 1}. ${st.title ?? ''}`);
    if (st.before) lines.push(`   ${st.before}`);
    if (st.after) lines.push(`   ${REL[st.kind] ? REL[st.kind] + ' ' : ''}${st.after}`);
    if (st.text) lines.push(`   ${st.text}`);
  });
  lines.push('', `${s.shareFooter}${colon} ${shareLink(input)}`);
  return lines.join('\n');
}
async function share(how) {
  if (!last?.r) return;
  const link = shareLink(last.input), text = how === 'link' ? link : solutionText(last.r, last.input);
  const status = $('share-status');
  const copied = await copyOut(text, status?.closest('.sv-share'));
  if (status) status.textContent = copied ? s.share.copied : s.share.failed;
  event('numsolve_share', { how, type: last.r.type ?? null, rank: level().rank });
}
// copy to the clipboard; when the browser refuses, the text in a selected box after `anchor` (copied by execCommand,
// or left there to copy by hand)
async function copyOut(text, anchor) {
  $('share-text')?.remove();
  let copied = false;
  try { await navigator.clipboard.writeText(text); copied = true; } catch { /* no permission: the box below */ }
  if (!copied) {
    // the text in a box, selected: copied by the browser's copy command, or by hand when even that is refused
    const box = document.createElement('textarea');
    box.id = 'sv-share-text'; box.className = 'sv-input sv-textarea'; box.readOnly = true; box.value = text;
    box.rows = Math.min(12, text.split('\n').length + 1);
    anchor?.after(box);
    box.focus(); box.select();
    try { copied = document.execCommand('copy'); } catch { copied = false; }
    if (copied) box.remove();
  }
  return copied;
}

// ------------------------------------------------------------------------------- another device (progress.mjs)
const savedPrefs = () => { try { return pickPrefs(JSON.parse(localStorage.getItem(SAVE) || '{}')); } catch { return {}; } };
$('transfer').addEventListener('click', async () => {
  // in the #fragment: a browser never sends it to the server, so the counters stay between the two devices
  const link = `${location.origin}${location.pathname}#transfer=${encodeTransfer(savedPrefs(), progress)}`;
  const copied = await copyOut(link, $('transfer-status'));
  $('transfer-status').textContent = copied ? s.transferCopied : s.share.failed;
  event('numsolve_transfer', { step: 'copied', kinds: Object.keys(progress).length });
});
// #transfer=… from another device: nothing changes until the student says yes
function offerTransfer(code) {
  const t = decodeTransfer(code);
  const box = $('transfer-in');
  const drop = () => { box.hidden = true; history.replaceState(null, '', location.pathname + location.search); };
  box.hidden = false;
  showMore('path');
  box.scrollIntoView({ block: 'center' });
  if (!t) { box.innerHTML = `<p>${esc(s.transferBad)}</p><button type="button" class="btn btn-2" id="sv-transfer-no">${esc(s.close)}</button>`; $('transfer-no').onclick = drop; return; }
  box.innerHTML = `<p>${esc(s.transferAsk(Object.keys(t.progress).length))}</p><div class="sv-inline"><button type="button" class="btn" id="sv-transfer-yes">${esc(s.transferYes)}</button><button type="button" class="btn btn-2" id="sv-transfer-no">${esc(s.transferNo)}</button></div>`;
  $('transfer-no').onclick = drop;
  $('transfer-yes').onclick = () => {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(SAVE) || '{}'); } catch { /* start from nothing */ }
    keep(SAVE, { ...saved, ...t.prefs, calc: { ...(saved.calc ?? {}), ...(t.prefs.calc ?? {}) } });
    keep(PROGRESS, mergeProgress(progress, t.progress));
    event('numsolve_transfer', { step: 'imported', kinds: Object.keys(t.progress).length });
    history.replaceState(null, '', location.pathname + location.search);
    location.reload();   // start again with the merged settings and progress
  };
}

// Account sync (058_numsolve_sync.sql, privacy policy 2026-12-05): shown when the page has data-sync="on"
// (db/numgames/runbooks/numsolve-sync.md). The student turns it on; nothing is sent before.
const SYNC = 'numsolve.sync.v1';
const setSync = (v) => { try { localStorage.setItem(SYNC, v); } catch { /* private mode */ } };
const syncOn = () => root.dataset.sync === 'on' && $('sync').checked;
let syncTimer = 0;
async function syncApi() {
  const a = await (await import(GATE).catch(() => null))?.loadAuth();
  if (!a || a.current()?.user == null || !a.current()?.onboarded) return null;
  return { get: () => a.numsolveSync(), save: (p, q) => a.saveNumsolveSync(p, q), erase: () => a.eraseNumsolveSync() };
}
async function runSync() {
  if (!syncOn()) return;
  const api = await syncApi();
  if (!api) { $('sync-status').textContent = s.syncSignIn; return; }
  try {
    const linked = localStorage.getItem(SYNC) === 'linked';
    const r = await syncWithAccount(api, { prefs: savedPrefs(), progress, linked });
    progress = r.progress; keep(PROGRESS, progress);
    if (!linked) { let saved = {}; try { saved = JSON.parse(localStorage.getItem(SAVE) || '{}'); } catch { /* none */ } keep(SAVE, { ...saved, ...r.prefs }); setSync('linked'); restore(); renderControls(); }
    renderPath();
    $('sync-status').textContent = s.syncDone;
  } catch { $('sync-status').textContent = s.syncFailed; }
}
function pushSync() { if (syncOn()) { clearTimeout(syncTimer); syncTimer = setTimeout(runSync, 3000); } }
// unticked: this device stops sending; "Erase from my account" removes what the account holds (delete_my_numsolve)
const showErase = () => { $('sync-erase').hidden = root.dataset.sync !== 'on' || $('sync').checked || localStorage.getItem(SYNC) == null; };
$('sync').addEventListener('change', () => {
  setSync($('sync').checked ? 'on' : 'off');
  if ($('sync').checked) runSync(); else $('sync-status').textContent = '';
  showErase();
});
$('sync-erase').addEventListener('click', async () => {
  const api = await syncApi();
  if (!api) { $('sync-status').textContent = s.syncSignIn; return; }
  try { await api.erase(); try { localStorage.removeItem(SYNC); } catch { /* private mode */ } $('sync-status').textContent = s.syncErased; showErase(); }
  catch { $('sync-status').textContent = s.syncFailed; }
});
function redraw() { if (last?.kind === 'solve') solve(last.input, last.method); }

let focused = $('in');
for (const id of ['in', 'in2']) $(id).addEventListener('focus', () => { focused = $(id); });
for (const b of root.querySelectorAll('[data-insert]')) {
  b.addEventListener('click', () => {
    const el = focused.readOnly ? $('in2') : focused;
    const ins = b.dataset.insert;
    const a = el.selectionStart ?? el.value.length, z = el.selectionEnd ?? el.value.length;
    el.value = el.value.slice(0, a) + ins + el.value.slice(z);
    const at = a + (ins === '()' ? 1 : ins.length);
    el.focus();
    el.setSelectionRange(at, at);
  });
}
$('paper').addEventListener('change', () => { setPaperState((st) => { st.paper = $('paper').value; }); renderPapers(); event('numsolve_paper', { paper: $('paper').value }); });
$('paper-body').addEventListener('change', (e) => {
  const box = e.target.closest('[data-paper-got]');
  const p = currentPaper();
  if (!box || !p) return;
  setPaperState((st) => {
    st.got = st.got && typeof st.got === 'object' ? st.got : {};
    const set = new Set(st.got[p.id] ?? []);
    if (box.checked) set.add(box.dataset.paperGot); else set.delete(box.dataset.paperGot);
    st.got[p.id] = [...set];
  });
  paperScore(p);
});
root.addEventListener('click', (e) => {
  const pq = e.target.closest('[data-paper-q]');
  if (pq) {
    const p = currentPaper();
    const [i, j] = pq.dataset.paperQ.split('.').map(Number);
    const q = p?.exercises[i]?.questions[j];
    const box = $(`psol-${i}-${j}`);
    if (!q || !box) return;
    const open = box.hidden;
    box.hidden = !open;
    pq.textContent = open ? s.paperHide : s.paperShow;
    pq.setAttribute('aria-expanded', String(open));
    if (open && !box.innerHTML) {
      box.innerHTML = resultHtml(ns.solve(q.input, opts()));
      for (const c of box.querySelectorAll('canvas[data-plot]')) drawGraph(c);
    }
    return;
  }
  if (e.target.closest('#sv-paper-reset')) {
    const p = currentPaper();
    if (p) { setPaperState((st) => { if (st.got) delete st.got[p.id]; }); renderPapers(); }
    return;
  }
  const ex = e.target.closest('[data-example]');
  if (ex) {
    if (state.mode !== 'solve') { state.mode = 'solve'; renderControls(); save(); }
    $('in').value = ex.dataset.example;
    solve(ex.dataset.example);
    $('result').scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  const pr = e.target.closest('[data-practice]');
  if (pr) {
    state.mode = 'practice'; state.kind = pr.dataset.practice; state.practice = null;
    renderControls(); save(); newExercise();
    $('work').scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  const sh = e.target.closest('[data-share]');
  if (sh) { share(sh.dataset.share); return; }
  const sol = e.target.closest('[data-solution]');
  if (sol) { const html = resultHtml(ns.solve(sol.dataset.solution, opts())); $('result').insertAdjacentHTML('beforeend', html); for (const c of $('result').querySelectorAll('canvas[data-plot]')) drawGraph(c); sol.remove(); return; }
  const m = e.target.closest('[data-method]');
  if (m && last?.kind === 'solve') { solve(last.input, m.dataset.method); return; }
  if (e.target.closest('[data-more]')) { state.detail = Math.min(2, state.detail + 1); renderControls(); save(); redraw(); }
});

// ------------------------------------------------------------------------------------------------- the calculator
for (const [id, key, num] of [['c-level', 'level', true], ['c-theme', 'theme'], ['c-angle', 'angle'], ['c-detail', 'detail', true]]) {
  $(id).addEventListener('change', () => {
    state.calc[key] = num ? Number($(id).value) : $(id).value;
    if (key === 'level') calcLevelPicked = true;
    save();
  });
}
$('c-learn').addEventListener('change', () => { state.calc.learn = $('c-learn').checked; save(); });

function showError(text) {
  $('error').hidden = !text;
  $('error').textContent = text || '';
}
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
let gateP;
async function accountReady(action) {
  gateP ??= import(GATE).catch(() => null);
  const g = await gateP;
  const a = g && await g.loadAuth();
  if (!a) {
    if (localDev) return true;   // local development without the site's accounts module
    showError(s.accountErr);
    return false;
  }
  const need = g.accountState(a);
  if (need === 'ok') return true;
  save();
  g.goAccount(need, `${location.pathname}?resume=${action}`, locale);
  return false;
}
let templateP;
let busy = false;
if (forTheme) $('send').textContent = s.themeSend;
async function send() {
  if (busy) return;
  showError(null);
  $('status').textContent = '';
  if (!forTheme && !navigator.usb) { showError(s.usbOnly); return; }
  busy = true;
  $('send').disabled = true;
  const progress = $('progress');
  try {
    if (!forTheme && !(await accountReady('send'))) return;
    $('status').textContent = s.building;
    if (!forTheme) event('numsolve_install_started', { rank: curriculum.levels[state.calc.level]?.rank ?? 0 });
    templateP ??= fetch(new URL('numsolve.nwa', assets)).then((r) => r.arrayBuffer()).then((b) => new Uint8Array(b));
    const c = state.calc;
    const app = configure(await templateP, { level: c.level, theme: c.theme, angle: c.angle, detail: c.detail, learn: c.learn,
      decimals: 4, exactFirst: true, complex: false });
    if (forTheme) {
      const { sendThemeApp } = await import(INSTALLER + 'theme-app-transfer.js');
      try { await sendThemeApp('solve', app); }
      catch { showError(s.themeSendError); return; }
      $('status').textContent = s.themeSent;
      return;
    }
    progress.hidden = false;
    progress.value = 0;
    const at = (pct) => { progress.value = pct; $('status').textContent = s.sending(Math.round(pct)); };
    const { installer } = await connect();
    await installer.status();
    await installer.install(app, {
      onProgress: (p) => at(p.phase === 'erase' ? 20 * p.done / p.total : p.phase === 'write' ? 20 + 70 * p.done / p.total
        : p.phase === 'verify' ? 95 : p.phase === 'done' ? 100 : 0),
    });
    $('status').textContent = s.sent;
    event('numsolve_install_completed', { rank: curriculum.levels[c.level]?.rank ?? 0 });   // the installer verified the write
  } catch (e) {
    $('status').textContent = '';
    showError(s.sendErr[e?.code] || s.sendErr.other);
    if (!forTheme) event('numsolve_install_failed', { code: e?.code ?? 'other' });
    console.error(e);
  } finally {
    progress.hidden = true;
    busy = false;
    $('send').disabled = false;
  }
}
$('send').addEventListener('click', send);

// ------------------------------------------------------------------------------------------------- photo input
// Reading a photo of an exercise (photo.mjs, worker/solve-photo.js). Signed-in accounts only. The page shrinks the
// photo to PHOTO_MAX_EDGE px before it leaves the device; the lines read come back for the student to check, and
// solving stays in the browser. Shown when the page has data-photo="on".
async function shrinkPhoto(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const { width, height } = fitEdge(bmp.width, bmp.height);
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, width, height);   // transparent PNGs: white paper, not black
  g.drawImage(bmp, 0, 0, width, height);
  bmp.close?.();
  for (const q of [0.85, 0.7, 0.55]) {
    const blob = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', q));
    if (blob && blob.size <= PHOTO_MAX_BYTES) return blob;
  }
  return null;
}
async function toBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
const PHOTO_ERRORS = { limit: 'photoLimit', busy: 'photoBusy', invalid: 'photoBad' };
async function readPhoto(file) {
  const status = $('photo-status');
  $('photo-go').disabled = true;
  try {
    status.textContent = s.photoShrinking;
    let blob = null;
    try { blob = await shrinkPhoto(file); } catch { /* not an image the browser can open */ }
    if (!blob) { status.textContent = s.photoBad; return; }
    const a = await (await import(GATE).catch(() => null))?.loadAuth();
    const token = a && await a.accessToken();
    if (!token) { photoReady = false; if (await accountReady('photo')) status.textContent = s.photoErr; return; }
    status.textContent = s.photoReading;
    const res = await fetch('/api/solve/photo', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ image: await toBase64(blob), lang: locale }),
    }).catch(() => null);
    const body = res && await res.json().catch(() => null);
    if (!res || !body) { status.textContent = s.photoErr; return; }
    if (body.error === 'login' || body.error === 'signup') { photoReady = false; await accountReady('photo'); status.textContent = ''; return; }
    if (body.error) { status.textContent = s[PHOTO_ERRORS[body.error] ?? 'photoErr']; return; }
    const lines = Array.isArray(body.lines) ? body.lines.filter((l) => typeof l === 'string').slice(0, LIST_MAX) : [];
    const left = Number.isInteger(body.remaining) ? ' ' + s.photoLeft(body.remaining) : '';
    event('numsolve_photo_read', { lines: lines.length, rank: level().rank });
    if (!lines.length) { status.textContent = s.photoNone + left; return; }
    if (lines.length === 1) {
      $('in').value = lines[0].slice(0, ns.maxInput);
      $('in').focus();
      status.textContent = s.photoOne + left;
      return;
    }
    showMore('import');
    $('import-text').value = lines.join('\n');
    importText(lines.join('\n'));
    status.textContent = s.photoMany(lines.length) + left;
    $('import-text').scrollIntoView({ behavior: 'smooth', block: 'center' });
  } finally {
    $('photo-go').disabled = false;
  }
}
// Safari opens a file picker only close to the tap, so when the account is already known to be ready (checked in the
// background by photoAccount() once the button shows) the picker opens with no await in front of it.
let photoReady = false;
async function photoAccount() {
  gateP ??= import(GATE).catch(() => null);
  const g = await gateP;
  const a = g && await g.loadAuth();
  photoReady = !!a && g.accountState(a) === 'ok';
}
$('photo-go').addEventListener('click', async () => {
  if (photoReady) { $('photo').click(); return; }
  if (!(await accountReady('photo'))) return;
  photoReady = true;
  $('photo').click();
});
$('photo').addEventListener('change', () => {
  const f = $('photo').files?.[0];
  $('photo').value = '';
  if (f) readPhoto(f);
});

// ------------------------------------------------------------------------------------------------------------ start
async function start() {
  const json = (name) => fetch(new URL(name, assets)).then((r) => { if (!r.ok) throw new Error(name); return r.json(); });
  [ns, curriculum, methods] = await Promise.all([loadEngine(new URL('numsolve.wasm', assets)), json('curriculum.json'), json('methods.json')]);
  papers = (await json('papers.json').catch(() => ({ papers: [] }))).papers ?? [];   // optional: mock exams
  studyLinks = await json('study.json').catch(() => ({}));   // optional: links to NumStudy AI lessons
  restore();
  loadLocal();
  const params = new URLSearchParams(location.search);
  const q = params.get('q');
  if (q) state.mode = 'solve';   // a link with an exercise (?q=) always opens it in the solver
  $('loading').hidden = true;
  $('workspace').hidden = false;
  $('usb-note').hidden = !!navigator.usb;
  renderControls();
  if (q) { $('in').value = q.slice(0, ns.maxInput); solve($('in').value); }
  else if (state.mode === 'practice') newExercise();
  const hashTransfer = () => new URLSearchParams(location.hash.slice(1)).get('transfer');
  if (hashTransfer()) offerTransfer(hashTransfer());
  addEventListener('hashchange', () => { if (hashTransfer()) offerTransfer(hashTransfer()); });   // opened in the same tab
  $('sync-wrap').hidden = root.dataset.sync !== 'on';
  try { $('sync').checked = ['on', 'linked'].includes(localStorage.getItem(SYNC)); } catch { /* private mode */ }
  try { showErase(); } catch { /* private mode */ }
  runSync();
  event('numsolve_page_view', { rank: level().rank, deepLink: !!q });
  let resume = null;
  try { resume = (await import(GATE)).takeResume(['send', 'photo']); } catch { /* no gate module */ }
  if (resume === 'send') { $('status').textContent = s.resumeSend; $('send').focus(); }
  if (root.dataset.photo === 'on') {
    const r = await fetch('/api/solve/photo', { headers: { accept: 'application/json' } }).then((x) => x.ok ? x.json() : null).catch(() => null);
    photoOn = r?.enabled === true;
    if (photoOn) { renderControls(); photoAccount().catch(() => {}); }
  }
  if (resume === 'photo' && photoOn) { $('photo-status').textContent = s.resumePhoto; $('photo-go').focus(); }
}
start().catch((e) => { console.error(e); $('loading').textContent = s.loadError; });
