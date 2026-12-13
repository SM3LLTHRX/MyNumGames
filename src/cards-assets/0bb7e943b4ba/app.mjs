// /apps/cards/: pick library decks and make your own (editor, paste/CSV/Quizlet/Anki import), see the space they take,
// practise here, build the NumCards app in the browser and send it over USB in one click (like NumStudy: no .nwa
// download, the account is asked for only at Send, website/accounts/app-gate.js).
// Card text never leaves the browser: decks live in localStorage and the app is built here.
import { LIMITS, entryCount, emptyDeck, makeCard, validateDeck } from './deck.mjs';
import { parseCards, rowsToCards } from './import.mjs';
import { estimatePack, readPack, writePack } from './pack.mjs';
import { embedPack } from './nwa.mjs';
import { review, STATE } from './fsrs.mjs';
import { Session } from './session.mjs';
import { STRINGS } from './strings.mjs';

const root = document.querySelector('[data-numcards]');
const assets = new URL(root.dataset.assets, location.href);
const locale = document.documentElement.lang === 'fr' ? 'fr' : 'en';
const s = STRINGS[locale];
const $ = (id) => root.querySelector('#nc-' + id);
const INSTALLER = '/website/installer/';
const forTheme = new URLSearchParams(location.search).has('themeApp');
const GATE = '/website/accounts/app-gate.js';
const TRACK = '/website/analytics/track.js';
const SAVE = 'numcards.v1', PROGRESS = 'numcards.progress.v1';
const SECTOR = 64 * 1024;
const BUDGETS = [256, 512, 1024, 1536, 1920].map((k) => k * 1024);
const SHOW = 100;   // card rows drawn at once in the editor
const localDev = /^(localhost|127\.|\[::1\])/.test(location.hostname);

const num = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
const size = (b) => b >= 1024 * 1024 ? `${num.format(b / 1048576)} ${locale === 'fr' ? 'Mo' : 'MB'}`
  : `${Math.max(1, Math.round(b / 1024))} ${locale === 'fr' ? 'Ko' : 'KB'}`;
const alignUp = (n) => Math.ceil(n / SECTOR) * SECTOR;
const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const fold = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const track = (name, props) => import(TRACK).then((m) => m.track(name, props)).catch(() => {});   // counts only, never card text

let catalog, glyphs;
const library = new Map();   // id -> deck with cards (fetched when needed)
const state = { stage: '', mine: [], picked: [], title: '', budget: 512 * 1024, calcFree: null };
const ui = { tab: 'library', editing: null, q: '', filter: 'all', limit: SHOW, selected: new Set(), open: new Set(),
  screenCard: null, screenBack: false };
let busy = false;

// ------------------------------------------------------------------------------------------------------- storage
function save() {
  try {
    localStorage.setItem(SAVE, JSON.stringify({ v: 1, mine: state.mine, picked: state.picked, title: state.title,
      budget: state.budget, stage: state.stage }));
  } catch { /* private mode or full: the decks just aren't remembered (the page says nothing is sent anyway) */ }
}
function restore() {
  try {
    const v = JSON.parse(localStorage.getItem(SAVE) || 'null');
    if (!v) return;
    if (Array.isArray(v.mine)) state.mine = v.mine.filter((d) => d && typeof d.id === 'string' && Array.isArray(d.cards));
    const known = (p) => p.src === 'lib' ? catalog.decks.some((d) => d.id === p.id) : state.mine.some((d) => d.id === p.id);
    if (Array.isArray(v.picked)) state.picked = v.picked.filter((p) => p && known(p));
    if (typeof v.title === 'string') state.title = v.title.slice(0, 31);
    if (BUDGETS.includes(v.budget)) state.budget = v.budget;
    if (catalog.stages.includes(v.stage)) state.stage = v.stage;
  } catch { /* a damaged note is ignored */ }
}
let saveTimer;
const saveSoon = () => { clearTimeout(saveTimer); saveTimer = setTimeout(save, 300); };

const takenIds = () => new Set(state.mine.flatMap((d) => d.cards.map((c) => c.id)));
const mineDeck = (id) => state.mine.find((d) => d.id === id);
const isPicked = (src, id) => state.picked.some((p) => p.src === src && p.id === id);
function togglePick(src, id) {
  const at = state.picked.findIndex((p) => p.src === src && p.id === id);
  if (at >= 0) state.picked.splice(at, 1); else state.picked.push({ src, id });
  save();
}
async function libraryDeck(id) {
  if (!library.has(id)) library.set(id, await fetch(new URL(`library/${id}.json`, assets)).then((r) => r.json()));
  return library.get(id);
}
const problemsOf = (deck) => validateDeck(deck, { glyphs });

// ---------------------------------------------------------------------------------------------------------- tabs
function setTab(tab) {
  ui.tab = tab;
  for (const t of ['library', 'mine', 'import']) {
    $('tab-' + t).setAttribute('aria-selected', String(t === tab));
    $('tab-' + t).tabIndex = t === tab ? 0 : -1;
    $('pane-' + t).hidden = t !== tab;
  }
  if (tab === 'import') renderImportTargets();
}
for (const t of ['library', 'mine', 'import']) $('tab-' + t).addEventListener('click', () => setTab(t));
root.querySelector('.nc-tabs').addEventListener('keydown', (e) => {
  const order = ['library', 'mine', 'import'];
  const k = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  if (!k) return;
  const next = order[(order.indexOf(ui.tab) + k + 3) % 3];
  setTab(next);
  $('tab-' + next).focus();
});

// ------------------------------------------------------------------------------------------------------- library
function badge(trust, status) {
  return `<span class="nc-badge nc-trust-${esc(trust)}">${esc(s.trust[trust] ?? trust)}</span>`
    + (status === 'draft' ? ` <span class="nc-badge nc-draft" title="${esc(s.draftHelp)}">${s.draft}</span>` : '');
}
function renderLibrary() {
  $('levels').innerHTML = ['', ...catalog.stages].map((st) =>
    `<button type="button" class="nc-chip" data-stage="${st}" aria-pressed="${state.stage === st}">${st ? s.stages[st] : s.allLevels}</button>`).join('');
  const list = catalog.decks.filter((d) => !state.stage || d.stages.includes(state.stage));
  $('library').innerHTML = list.map((d) => `<li class="nc-deck" style="--deck:${esc(d.color)}">
      <div class="nc-deck-info"><strong>${esc(d.name)}</strong>
        <span class="note">${esc(d.subject)} · ${esc(d.level)} · ${s.cardsN(d.entries)}</span>
        <span>${badge(d.trust, d.status)}</span>
        ${d.description ? `<span class="note">${esc(d.description)}</span>` : ''}</div>
      <div class="nc-deck-actions">
        <button type="button" class="nc-text-button" data-preview="${esc(d.id)}">${s.preview}</button>
        <button type="button" class="nc-text-button" data-copy="${esc(d.id)}">${s.copy}</button>
        <button type="button" class="btn nc-btn${isPicked('lib', d.id) ? ' btn-2' : ''}" data-pick-lib="${esc(d.id)}" aria-pressed="${isPicked('lib', d.id)}">${isPicked('lib', d.id) ? s.added : s.add}</button>
      </div></li>`).join('');
  $('library-none').hidden = list.length > 0;
}
$('pane-library').addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.stage != null) { state.stage = b.dataset.stage; save(); renderLibrary(); return; }
  if (b.dataset.pickLib) {
    togglePick('lib', b.dataset.pickLib);
    renderLibrary(); renderSide();
    $('library').querySelector(`[data-pick-lib="${CSS.escape(b.dataset.pickLib)}"]`)?.focus();
    return;
  }
  if (b.dataset.preview) { showPreview(await libraryDeck(b.dataset.preview)); return; }
  if (b.dataset.copy) {
    const src = await libraryDeck(b.dataset.copy);
    const taken = takenIds();
    const deck = { ...emptyDeck(), name: s.copyName(src.name).slice(0, 48), subject: src.subject, level: src.level,
      color: src.color, cards: src.cards.map(({ id, ...c }) => { const k = makeCard(c, taken); taken.add(k.id); return k; }) };  // eslint-disable-line no-unused-vars
    state.mine.push(deck);
    save();
    renderMine();
    $('i-status').textContent = '';
    openEditor(deck.id);
    setTab('mine');
  }
});

function showPreview(deck) {
  $('preview-title').textContent = deck.name;
  $('preview-meta').innerHTML = `${esc(deck.subject)} · ${esc(deck.level)} · ${s.cardsN(entryCount(deck))} · ${badge(deck.trust, deck.status)}`;
  $('preview-body').innerHTML = deck.cards.map((c) => `<li><span>${esc(c.front)}</span><span aria-hidden="true">${c.type === 'reversible' ? '⇄' : '→'}</span><span>${esc(c.back)}</span></li>`).join('');
  $('preview').showModal();
}
$('preview-close').addEventListener('click', () => $('preview').close());

// -------------------------------------------------------------------------------------------------- my decks list
function renderMine() {
  $('n-mine').textContent = state.mine.length ? `(${state.mine.length})` : '';
  $('mine-none').hidden = state.mine.length > 0;
  $('mine').innerHTML = state.mine.map((d) => {
    const { errors } = problemsOf(d);
    return `<li class="nc-deck" style="--deck:${esc(d.color)}">
      <div class="nc-deck-info"><strong>${esc(d.name || s.untitled)}</strong>
        <span class="note">${[d.subject, d.level].filter(Boolean).map(esc).join(' · ')}${d.subject || d.level ? ' · ' : ''}${s.cardsN(entryCount(d))}</span>
        ${errors.length ? `<span class="nc-warn">${s.deckProblems(errors.length)}</span>` : ''}</div>
      <div class="nc-deck-actions">
        <button type="button" class="nc-text-button" data-del-deck="${esc(d.id)}">${s.del}</button>
        <button type="button" class="nc-text-button" data-edit="${esc(d.id)}">${s.edit}</button>
        <button type="button" class="btn nc-btn${isPicked('mine', d.id) ? ' btn-2' : ''}" data-pick-mine="${esc(d.id)}" aria-pressed="${isPicked('mine', d.id)}">${isPicked('mine', d.id) ? s.added : s.add}</button>
      </div></li>`;
  }).join('');
}
$('mine').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.edit) openEditor(b.dataset.edit);
  else if (b.dataset.pickMine) {
    togglePick('mine', b.dataset.pickMine);
    renderMine(); renderSide();
    $('mine').querySelector(`[data-pick-mine="${CSS.escape(b.dataset.pickMine)}"]`)?.focus();
  }
  else if (b.dataset.delDeck) {
    const d = mineDeck(b.dataset.delDeck);
    if (!d || !confirm(s.deleteConfirm(d.name || s.untitled))) return;
    state.mine = state.mine.filter((x) => x !== d);
    state.picked = state.picked.filter((p) => !(p.src === 'mine' && p.id === d.id));
    save();
    renderMine();
    renderSide();
  }
});
$('new-deck').addEventListener('click', () => {
  const deck = emptyDeck();
  deck.cards.push(makeCard({}, takenIds()));
  state.mine.push(deck);
  state.picked.push({ src: 'mine', id: deck.id });
  save();
  renderMine();
  renderSide();
  openEditor(deck.id);
  $('d-name').focus();
});

// --------------------------------------------------------------------------------------------------------- editor
const editing = () => mineDeck(ui.editing);
function openEditor(id) {
  ui.editing = id;
  ui.q = ''; ui.filter = 'all'; ui.limit = SHOW; ui.selected.clear(); ui.open.clear(); ui.screenCard = null;
  const d = editing();
  $('mine-list').hidden = true;
  $('editor').hidden = false;
  $('d-name').value = d.name; $('d-subject').value = d.subject; $('d-level').value = d.level;
  $('d-color').value = /^#[0-9a-f]{6}$/i.test(d.color) ? d.color : '#6D5DFC';
  $('c-q').value = ''; $('c-filter').value = 'all';
  renderEditorTitle();
  renderCards();
  renderScreen();
}
function closeEditor() {
  ui.editing = null;
  $('editor').hidden = true;
  $('mine-list').hidden = false;
  renderMine();
}
$('editor-done').addEventListener('click', closeEditor);
const renderEditorTitle = () => { $('editor-title').textContent = editing().name || s.untitled; };
for (const [id, key] of [['d-name', 'name'], ['d-subject', 'subject'], ['d-level', 'level'], ['d-color', 'color']]) {
  $(id).addEventListener('input', () => {
    editing()[key] = $(id).value;
    if (key === 'name') renderEditorTitle();
    refreshProblems();
    saveSoon();
  });
}

const FIELDS = ['front', 'back', 'hint', 'explanation', 'example', 'mnemonic', 'source'];
const EXTRA = ['hint', 'explanation', 'example', 'mnemonic', 'source'];
function noteList(problems, i) {
  const notes = [];
  for (const e of problems.errors) if (e.card === i) notes.push(`<li class="nc-err">${esc(typeof s.errors[e.code] === 'function' ? s.errors[e.code](e.field) : s.errors[e.code] ?? e.code)}${e.code === 'tooLong' ? ` (${esc(s[e.field] ?? e.field)})` : ''}</li>`);
  for (const w of problems.warnings) if (w.card === i) {
    const t = w.code === 'duplicate' ? s.warnings.duplicate(w.detail + 1) : w.code === 'glyph' ? s.warnings.glyph(w.detail) : s.warnings[w.code];
    notes.push(`<li class="nc-wn">${esc(t)}</li>`);
  }
  return notes.join('');
}
function visibleCards(d, problems) {
  const q = fold(ui.q.trim());
  const bad = new Set([...problems.errors, ...problems.warnings].map((p) => p.card));
  const out = [];
  d.cards.forEach((c, i) => {
    if (ui.filter === 'problems' && !bad.has(i)) return;
    if (ui.filter === 'reversible' && c.type !== 'reversible') return;
    if (q && !FIELDS.some((k) => fold(c[k]).includes(q))) return;
    out.push(i);
  });
  return out;
}
const iconBtn = (act, label, path) => `<button type="button" class="nc-icon" data-act="${act}" aria-label="${esc(label)}" title="${esc(label)}"><svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18"><path fill="currentColor" d="${path}"/></svg></button>`;
function cardRow(c, i, problems) {
  const open = ui.open.has(c.id) || EXTRA.some((k) => c[k]);
  return `<li class="nc-card" data-i="${i}" data-id="${c.id}">
    <div class="nc-card-top">
      <input type="checkbox" class="nc-sel" aria-label="${esc(s.select)} ${i + 1}"${ui.selected.has(c.id) ? ' checked' : ''}>
      <span class="nc-handle" draggable="true" title="${esc(s.drag)}" aria-hidden="true">⠿</span>
      <span class="nc-card-n">${s.cardN(i + 1)}</span>
      <label class="nc-inline" title="${esc(s.reversibleHelp)}"><input type="checkbox" data-f="reversible"${c.type === 'reversible' ? ' checked' : ''}> ${s.reversible}</label>
      <span class="nc-card-tools">${iconBtn('up', s.moveUp, 'M12 4l-7 7h4v9h6v-9h4z')}${iconBtn('down', s.moveDown, 'M12 20l7-7h-4V4H9v9H5z')}${iconBtn('dup', s.duplicate, 'M16 1H4a2 2 0 0 0-2 2v14h2V3h12zm3 4H8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2zm0 16H8V7h11z')}${iconBtn('del', s.deleteCard, 'M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6zM19 4h-3.5l-1-1h-5l-1 1H5v2h14z')}</span>
    </div>
    <div class="nc-fb">
      <label class="nc-field">${s.front}<textarea rows="2" data-f="front">${esc(c.front)}</textarea></label>
      <label class="nc-field">${s.back}<textarea rows="2" data-f="back">${esc(c.back)}</textarea></label>
    </div>
    <button type="button" class="nc-text-button nc-more" data-act="more" aria-expanded="${open}">${open ? s.less : s.more}</button>
    <div class="nc-extra"${open ? '' : ' hidden'}>
      ${EXTRA.map((k) => `<label class="nc-field">${s[k]}<textarea rows="${k === 'explanation' ? 2 : 1}" data-f="${k}">${esc(c[k])}</textarea></label>`).join('')}
    </div>
    <ul class="nc-notes">${noteList(problems, i)}</ul>
  </li>`;
}
function renderCards() {
  const d = editing();
  const problems = problemsOf(d);
  const vis = visibleCards(d, problems);
  const shown = vis.slice(0, ui.limit);
  $('cards').innerHTML = shown.map((i) => cardRow(d.cards[i], i, problems)).join('')
    + (vis.length > shown.length ? `<li class="nc-more-row"><button type="button" class="nc-text-button" data-act="show-more">${s.previewMore(vis.length - shown.length)}</button></li>` : '');
  $('cards-none').hidden = vis.length > 0;
  $('cards-none').textContent = d.cards.length ? s.noMatch : s.noCards;
  $('c-count').textContent = s.shown(vis.length, d.cards.length);
  renderSelection();
  showDeckErrors(problems);
}
function showDeckErrors(problems) {
  const deckErr = problems.errors.filter((e) => e.card < 0).map((e) => s.errors[e.code]);
  $('d-error').hidden = !deckErr.length;
  $('d-error').textContent = deckErr.join(' ');
}
// After typing: only the notes change, so the focus and the caret stay where they are.
function refreshProblems() {
  const d = editing();
  const problems = problemsOf(d);
  for (const li of $('cards').querySelectorAll('.nc-card')) li.querySelector('.nc-notes').innerHTML = noteList(problems, Number(li.dataset.i));
  showDeckErrors(problems);
  renderSide();
}
function renderSelection() {
  const n = ui.selected.size;
  $('c-delete').hidden = !n;
  $('c-delete').textContent = s.deleteSelected(n);
  const d = editing();
  $('c-all').checked = n > 0 && n === d.cards.length;
  $('c-all').indeterminate = n > 0 && n < d.cards.length;
}
const cardAt = (el) => { const li = el.closest('.nc-card'); return li && { li, i: Number(li.dataset.i), card: editing().cards[Number(li.dataset.i)] }; };
function touch(card) { card.updated = new Date().toISOString(); saveSoon(); }

$('cards').addEventListener('input', (e) => {
  const at = cardAt(e.target);
  const f = e.target.dataset.f;
  if (!at || !f) return;
  if (f === 'reversible') at.card.type = e.target.checked ? 'reversible' : 'basic';
  else at.card[f] = e.target.value;
  touch(at.card);
  refreshProblems();
  if (ui.screenCard === at.card.id) renderScreen();
});
$('cards').addEventListener('change', (e) => {
  if (!e.target.classList.contains('nc-sel')) return;
  const at = cardAt(e.target);
  if (e.target.checked) ui.selected.add(at.card.id); else ui.selected.delete(at.card.id);
  renderSelection();
});
$('cards').addEventListener('focusin', (e) => {
  const at = cardAt(e.target);
  if (!at || ui.screenCard === at.card.id) return;
  ui.screenCard = at.card.id;
  ui.screenBack = e.target.dataset.f === 'back';
  renderScreen();
});
$('cards').addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const d = editing();
  if (b.dataset.act === 'show-more') { ui.limit += SHOW; renderCards(); return; }
  const at = cardAt(b);
  if (!at) return;
  const { i, card } = at;
  if (b.dataset.act === 'more') {
    const box = at.li.querySelector('.nc-extra');
    box.hidden = !box.hidden;
    if (box.hidden) ui.open.delete(card.id); else ui.open.add(card.id);
    b.setAttribute('aria-expanded', String(!box.hidden));
    b.textContent = box.hidden ? s.more : s.less;
    return;
  }
  if (b.dataset.act === 'up' || b.dataset.act === 'down') {
    const j = i + (b.dataset.act === 'up' ? -1 : 1);
    if (j < 0 || j >= d.cards.length) return;
    [d.cards[i], d.cards[j]] = [d.cards[j], d.cards[i]];
    saveSoon();
    renderCards();
    $('cards').querySelector(`[data-i="${j}"] [data-act="${b.dataset.act}"]`)?.focus();
    return;
  }
  if (b.dataset.act === 'dup') {
    const { id, created, updated, ...rest } = card;   // eslint-disable-line no-unused-vars
    d.cards.splice(i + 1, 0, makeCard(rest, takenIds()));
  } else if (b.dataset.act === 'del') {
    d.cards.splice(i, 1);
    ui.selected.delete(card.id);
    if (ui.screenCard === card.id) ui.screenCard = null;
  }
  saveSoon();
  renderCards();
  renderScreen();
  renderSide();
});
// Drag and drop by the handle (the up/down buttons do the same from the keyboard).
let dragFrom = -1;
$('cards').addEventListener('dragstart', (e) => {
  const at = e.target.classList?.contains('nc-handle') && cardAt(e.target);
  if (!at) { e.preventDefault(); return; }
  dragFrom = at.i;
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', String(at.i));
  e.dataTransfer.setDragImage(at.li, 20, 20);
  at.li.classList.add('nc-dragging');
});
$('cards').addEventListener('dragover', (e) => {
  if (dragFrom < 0) return;
  const at = cardAt(e.target);
  if (!at) return;
  e.preventDefault();
  for (const li of $('cards').querySelectorAll('.nc-drop-before, .nc-drop-after')) li.classList.remove('nc-drop-before', 'nc-drop-after');
  const r = at.li.getBoundingClientRect();
  at.li.classList.add(e.clientY < r.top + r.height / 2 ? 'nc-drop-before' : 'nc-drop-after');
});
$('cards').addEventListener('drop', (e) => {
  const at = cardAt(e.target);
  if (dragFrom < 0 || !at) return;
  e.preventDefault();
  const r = at.li.getBoundingClientRect();
  let to = at.i + (e.clientY < r.top + r.height / 2 ? 0 : 1);
  const d = editing();
  const [card] = d.cards.splice(dragFrom, 1);
  if (to > dragFrom) to--;
  d.cards.splice(to, 0, card);
  saveSoon();
  renderCards();
});
$('cards').addEventListener('dragend', () => { dragFrom = -1; renderCards(); });

$('add-card').addEventListener('click', () => {
  const d = editing();
  const card = makeCard({}, takenIds());
  d.cards.push(card);
  ui.q = ''; ui.filter = 'all'; $('c-q').value = ''; $('c-filter').value = 'all';
  ui.limit = Math.max(ui.limit, d.cards.length);
  saveSoon();
  renderCards();
  renderSide();
  $('cards').querySelector(`[data-id="${card.id}"] textarea`)?.focus();
});
$('c-q').addEventListener('input', () => { ui.q = $('c-q').value; ui.limit = SHOW; renderCards(); });
$('c-filter').addEventListener('change', () => { ui.filter = $('c-filter').value; ui.limit = SHOW; renderCards(); });
$('c-all').addEventListener('change', () => {
  ui.selected = $('c-all').checked ? new Set(editing().cards.map((c) => c.id)) : new Set();
  renderCards();
});
$('c-delete').addEventListener('click', () => {
  const n = ui.selected.size;
  if (!n || !confirm(s.deleteCardsConfirm(n))) return;
  const d = editing();
  d.cards = d.cards.filter((c) => !ui.selected.has(c.id));
  if (ui.selected.has(ui.screenCard)) ui.screenCard = null;
  ui.selected.clear();
  saveSoon();
  renderCards();
  renderScreen();
  renderSide();
});

// The calculator screen (engine/src/ui.c card screen, dark theme): deck bar, the side shown, the keys line.
function renderScreen() {
  const d = editing();
  const card = d && d.cards.find((c) => c.id === ui.screenCard);
  $('calc-flip').hidden = !card;
  if (!card) { $('calc').innerHTML = `<p class="nc-calc-empty">${s.screenEmpty}</p>`; return; }
  const back = ui.screenBack;
  $('calc').innerHTML = `<div class="nc-calc-bar">${esc(d.name || s.untitled)}</div>
    <div class="nc-calc-face"><p class="nc-calc-q">${esc(card.front)}</p>${card.hint && !back ? `<p class="nc-calc-hint">${esc(s.hintLabel)} : ${esc(card.hint)}</p>` : ''}
    ${back ? `<hr><p class="nc-calc-a">${esc(card.back)}</p>` : ''}</div>
    <div class="nc-calc-keys">${back ? s.grades.map((g, i) => `<span class="nc-g${i + 1}">${i + 1} ${esc(g)}</span>`).join('') : '<span>OK</span>'}</div>`;
}
$('calc-flip').addEventListener('click', () => { ui.screenBack = !ui.screenBack; renderScreen(); });

// --------------------------------------------------------------------------------------------------------- import
const SEP = (v) => (v === 'tab' ? '\t' : v);
let importRows = [];
function renderImportTargets() {
  const keep = $('i-target').value;
  $('i-target').innerHTML = `<option value="">${s.importNew}</option>`
    + state.mine.map((d) => `<option value="${esc(d.id)}">${esc(d.name || s.untitled)}</option>`).join('');
  if (state.mine.some((d) => d.id === keep)) $('i-target').value = keep;
}
function parseImport() {
  const text = $('i-text').value;
  if (!text.trim()) {
    importRows = [];
    for (const id of ['i-detected', 'i-ready', 'i-more']) $(id).textContent = '';
    $('i-skipped').hidden = true; $('i-table-wrap').hidden = true; $('i-more').hidden = true;
    $('i-add').disabled = true; $('i-add').textContent = s.addCards(0);
    return;
  }
  const res = parseCards(text, { separator: SEP($('i-sep').value), cardSeparator: $('i-cardsep').value });
  importRows = res.rows;
  const name = Object.entries(s.seps).find(([k]) => k === res.separator)?.[1] ?? `« ${res.separator} »`;
  $('i-detected').textContent = res.detected === 'anki' ? s.detectedAnki : $('i-sep').value === 'auto' ? s.detected(name) : '';
  const ready = importRows.filter((r) => !r.problem).length;
  const skipped = importRows.length - ready;
  $('i-ready').textContent = s.importReady(ready);
  $('i-skipped').hidden = !skipped;
  $('i-skipped').textContent = skipped ? s.importSkipped(skipped) : '';
  // Problem lines first, so nothing is dropped without being seen.
  const order = [...importRows.filter((r) => r.problem), ...importRows.filter((r) => !r.problem)];
  const shown = order.slice(0, 60);
  $('i-rows').innerHTML = shown.map((r) => `<tr class="${r.problem ? 'nc-bad' : ''}"><td>${r.line}</td><td>${esc(r.front)}</td><td>${esc(r.back)}</td>
    <td>${r.problem ? esc(s.problems[r.problem]) : r.cloze ? s.cloze : s.ok}</td></tr>`).join('');
  $('i-table-wrap').hidden = !importRows.length;
  $('i-more').hidden = order.length <= shown.length;
  $('i-more').textContent = s.previewMore(order.length - shown.length);
  $('i-add').disabled = !ready;
  $('i-add').textContent = s.addCards(ready);
}
let importTimer;
$('i-text').addEventListener('input', () => { clearTimeout(importTimer); importTimer = setTimeout(parseImport, 150); $('i-status').textContent = ''; });
$('i-sep').addEventListener('change', parseImport);
$('i-cardsep').addEventListener('change', parseImport);
$('i-file').addEventListener('change', async () => {
  const file = $('i-file').files[0];
  if (!file) return;
  if (file.size > 2 * 1024 * 1024) { $('i-status').textContent = s.fileTooBig; return; }
  try {
    const buf = new Uint8Array(await file.arrayBuffer());
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); }
    catch { text = new TextDecoder('windows-1252').decode(buf); }   // Excel's CSV on Windows
    $('i-text').value = text;
    if (/\.tsv$/i.test(file.name) && $('i-sep').value === 'auto') $('i-sep').value = 'tab';
    parseImport();
  } catch { $('i-status').textContent = s.fileError; }
});
$('i-add').addEventListener('click', () => {
  const taken = takenIds();
  const cards = rowsToCards(importRows, makeCard, taken);
  if (!cards.length) return;
  let deck = mineDeck($('i-target').value);
  if (!deck) {
    deck = { ...emptyDeck(), name: s.importNewName };
    state.mine.push(deck);
    state.picked.push({ src: 'mine', id: deck.id });
  }
  deck.cards.push(...cards);
  save();
  track('cards_import', { rows: importRows.length, added: cards.length, skipped: importRows.length - cards.length });
  $('i-text').value = '';
  $('i-file').value = '';
  parseImport();
  $('i-status').textContent = s.imported(cards.length, deck.name || s.untitled);
  renderMine();
  renderSide();
  renderImportTargets();
  setTab('mine');
  openEditor(deck.id);
});

// ------------------------------------------------------------------------------------------------- the app panel
function pickedDecks() {
  return state.picked.map((p) => {
    if (p.src === 'lib') {
      const m = catalog.decks.find((d) => d.id === p.id);
      return { p, name: m.name, color: m.color, entries: m.entries, bytes: m.bytes, errors: 0 };
    }
    const d = mineDeck(p.id);
    return { p, deck: d, name: d.name || s.untitled, color: d.color, entries: entryCount(d), bytes: estimatePack([d]).bytes,
      errors: problemsOf(d).errors.length };
  });
}
function renderBudget() {
  $('budget').innerHTML = BUDGETS.map((b, i) => `<option value="${b}"${b === state.budget ? ' selected' : ''}>${i === BUDGETS.length - 1 ? `Max. (${size(b)})` : size(b)}</option>`).join('');
  $('budget').disabled = state.calcFree != null;
}
function blocker(list) {
  if (!list.length) return '';
  const bad = list.find((x) => x.errors);
  if (bad) return s.blocked(bad.name);
  const empty = list.find((x) => !x.entries);
  if (empty) return s.emptyDeck(empty.name);
  if (list.reduce((n, x) => n + x.entries, 0) > LIMITS.cards) return s.tooManyEntries;
  return '';
}
function renderSide() {
  const list = pickedDecks();
  $('picked').innerHTML = list.map((x) => `<li style="--deck:${esc(x.color)}"><span>${esc(x.name)} <span class="note">${s.cardsN(x.entries)}</span></span>
    <button type="button" class="nc-x" data-unpick="${x.p.src}:${esc(x.p.id)}" aria-label="${esc(s.removeFrom(x.name))}">×</button></li>`).join('');
  $('picked-empty').hidden = list.length > 0;
  const engine = catalog.templateBytes;
  const content = list.reduce((n, x) => n + x.bytes, 0);
  const entries = list.reduce((n, x) => n + x.entries, 0);
  const limit = state.calcFree ?? state.budget;
  const total = alignUp(engine + content);
  const scale = Math.max(limit, total);
  $('m-engine').style.width = `${100 * engine / scale}%`;
  $('m-content').style.width = `${Math.max(content ? 1 : 0, 100 * content / scale)}%`;
  $('meter').classList.toggle('nc-over', total > limit);
  $('meter').setAttribute('aria-label', `${size(engine + content)} / ${size(limit)}`);
  $('total').textContent = list.length ? s.total(size(engine + content), entries) : '';
  const why = total > limit ? s.over(size(total - limit)) : blocker(list);
  $('blocked').hidden = !why;
  $('blocked').textContent = why;
  $('send').disabled = busy || !list.length || !!why;
  $('practice').disabled = busy || !list.length || !!blocker(list);
}
$('picked').addEventListener('click', (e) => {
  const b = e.target.closest('[data-unpick]');
  if (!b) return;
  const [src, ...id] = b.dataset.unpick.split(':');
  togglePick(src, id.join(':'));
  renderLibrary(); renderMine(); renderSide();
});
$('title').addEventListener('input', () => { state.title = $('title').value; saveSoon(); });
$('budget').addEventListener('change', () => { state.budget = Number($('budget').value); save(); renderSide(); });

// The decks in the app, in the order picked, and the pack the calculator will get.
async function packBytes() {
  const decks = [];
  for (const p of state.picked) decks.push(p.src === 'lib' ? await libraryDeck(p.id) : mineDeck(p.id));
  const date = Number(new Date().toISOString().slice(0, 10).replace(/-/g, ''));
  return writePack({ title: state.title.trim() || s.appNameDefault, decks, date });
}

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
if (forTheme) {
  $('send').textContent = s.themeSend;
  $('read-calc').hidden = true;
}
$('read-calc').addEventListener('click', async () => {
  if (forTheme) return;
  if (!navigator.usb) { $('calc-status').textContent = s.usbOnly; return; }
  $('calc-status').textContent = s.budgetReading;
  try {
    const { installer } = await connect();
    const st = await installer.status();
    const mine = st.apps.find((a) => a.name === 'NumCards');   // replaced in place, so its space counts as free
    state.calcFree = st.space.free + (mine ? mine.footprint : 0);
    $('calc-status').textContent = s.budgetCalc(size(state.calcFree));
  } catch (e) {
    state.calcFree = null;
    $('calc-status').textContent = e?.code === 'cancelled' ? '' : s.budgetCalcError;
  }
  renderBudget();
  renderSide();
});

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
function showError(text) {
  $('error').hidden = !text;
  $('error').textContent = text || '';
}

let templateP;
async function send() {
  if (busy || !state.picked.length) return;
  showError(null);
  $('status').textContent = '';
  if (!forTheme && !navigator.usb) { showError(s.usbOnly); return; }
  busy = true;
  renderSide();
  const progress = $('progress');
  try {
    if (!forTheme && !(await accountReady('send'))) return;
    $('status').textContent = s.building;
    templateP ??= fetch(new URL('numcards.nwa', assets)).then((r) => r.arrayBuffer()).then((b) => new Uint8Array(b));
    const app = embedPack(await templateP, await packBytes());
    if (forTheme) {
      const { sendThemeApp } = await import(INSTALLER + 'theme-app-transfer.js');
      try { await sendThemeApp('cards', app); }
      catch { showError(s.themeSendError); return; }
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
    track('cards_send_ok', { decks: state.picked.length, library: state.picked.filter((p) => p.src === 'lib').length, bytes: app.length });
  } catch (e) {
    $('status').textContent = '';
    showError(s.sendErr[e?.code] || s.sendErr.other);
    if (!forTheme) track('cards_send_fail', { code: String(e?.code || 'error').slice(0, 30) });
    console.error(e);
  } finally {
    progress.hidden = true;
    busy = false;
    renderSide();
  }
}
$('send').addEventListener('click', send);

// -------------------------------------------------------------------------------------------------------- practice
// Same scheduler and queue as the calculator (fsrs.mjs, session.mjs), on the exact cards of the pack, counted in days.
const today = () => {
  const n = new Date();
  return Math.max(1, Math.round((Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()) - Date.UTC(2024, 0, 1)) / 864e5));
};
function loadProgress() {
  const map = new Map();
  try { for (const e of JSON.parse(localStorage.getItem(PROGRESS) || '[]')) if (Number.isInteger(e?.id)) map.set(e.id, e); } catch { /* fresh */ }
  return map;
}
const storeProgress = (map) => { try { localStorage.setItem(PROGRESS, JSON.stringify([...map.values()])); } catch { /* full */ } };
let practice = null;   // { session, pack, progress, back }
async function startPractice() {
  showError(null);
  let pack;
  try { pack = readPack(await packBytes()); } catch (e) { showError(s.sendErr.other); console.error(e); return; }
  const progress = loadProgress();
  // A card whose text changed starts again (FORMAT.md "When a card changes"), like on the calculator.
  const now = today();
  for (const c of pack.cards) {   // same steps as engine/src/prog.c nc_prog_reconcile()
    const e = progress.get(c.id);
    if (!e || e.hash === c.hash) continue;
    const n = { ...e, hash: c.hash };
    if (n.state !== STATE.NEW) Object.assign(n, { sq: Math.min(n.sq, 16), state: STATE.RELEARNING, due: now });
    progress.set(c.id, n);
  }
  practice = { session: new Session(pack.cards, progress, now, { size: 20, newLimit: 10 }), pack, progress, back: false };
  $('r-done').hidden = true;
  $('r-card').hidden = false;
  $('review').showModal();
  renderPractice();
  track('cards_practice', { cards: pack.cards.length });
}
function renderPractice() {
  const { session, pack, back } = practice;
  const done = session.done;
  $('r-left').textContent = done ? '' : s.left(session.queue.length - session.pos);
  $('r-undo').disabled = !session.undoState;
  if (done) {
    $('r-card').hidden = true; $('r-show').hidden = true; $('r-grades').hidden = true;
    $('r-done').hidden = false;
    $('r-done-text').textContent = session.stats.reviewed ? s.doneText(session.stats.reviewed, session.stats.grades[0]) : s.nothing;
    return;
  }
  const c = pack.cards[session.current];
  const deck = pack.decks[c.deck];
  $('r-card').hidden = false; $('r-done').hidden = true;
  $('r-deck').textContent = deck.name;
  $('r-front').textContent = c.front;
  $('r-hint').hidden = !c.hint || back;
  $('r-hint').textContent = c.hint ? `${s.hintLabel} : ${c.hint}` : '';
  $('r-line').hidden = !back;
  $('r-back').hidden = !back;
  $('r-back').textContent = c.back;
  $('r-extra').hidden = !back || !c.extra;
  $('r-extra').textContent = c.extra;
  $('r-show').hidden = back;
  $('r-grades').hidden = !back;
  (back ? $('r-grades').querySelector('.nc-g3') : $('r-show')).focus();
}
function grade(g) {
  if (!practice || practice.session.done || !practice.back) return;
  practice.session.rate(g, review);
  storeProgress(practice.progress);
  practice.back = false;
  renderPractice();
}
$('practice').addEventListener('click', startPractice);
$('r-show').addEventListener('click', () => { practice.back = true; renderPractice(); });
$('r-grades').addEventListener('click', (e) => { const b = e.target.closest('[data-grade]'); if (b) grade(Number(b.dataset.grade)); });
$('r-undo').addEventListener('click', () => {
  if (practice?.session.undo()) { storeProgress(practice.progress); practice.back = true; renderPractice(); }
});
$('r-close').addEventListener('click', () => $('review').close());
$('review').addEventListener('keydown', (e) => {
  if (!practice || e.target.closest('input, textarea, select')) return;
  if ((e.key === ' ' || e.key === 'Enter') && !practice.back && !practice.session.done && e.target === $('r-show')) return;   // the button does it
  if ((e.key === ' ' || e.key === 'Enter') && !practice.back && !practice.session.done) { e.preventDefault(); practice.back = true; renderPractice(); }
  else if (/^[1-4]$/.test(e.key)) { e.preventDefault(); grade(Number(e.key)); }
  else if (e.key === 'Backspace') { e.preventDefault(); $('r-undo').click(); }
});

// ----------------------------------------------------------------------------------------------------------- start
function renderAll() {
  renderLibrary();
  renderMine();
  renderBudget();
  renderSide();
  $('title').value = state.title;
}
async function start() {
  [catalog, glyphs] = await Promise.all([
    fetch(new URL('catalog.json', assets)).then((r) => r.json()),
    fetch(new URL('glyphs.json', assets)).then((r) => r.json()).then((a) => new Set(a)),
  ]);
  restore();
  $('workspace').hidden = false;
  $('usb-note').hidden = !!navigator.usb;
  renderAll();
  setTab(state.mine.length && !state.picked.some((p) => p.src === 'lib') ? 'mine' : 'library');
  let resume = null;
  try { resume = (await import(GATE)).takeResume(['send']); } catch { /* no gate module */ }
  if (resume === 'send' && state.picked.length) { $('status').textContent = s.resumeSend; $('send').focus(); }
}
start().catch((e) => { console.error(e); $('load-error').hidden = false; });
