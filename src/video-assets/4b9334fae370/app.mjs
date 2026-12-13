import { convertVideo, directVideoURL, fetchVideo, loadVideo, MAX_SOURCE, mediaFailure, trimSettings } from './media.mjs';
import { readClip } from './ngv.mjs';
import { embedClip } from './nwa.mjs';
import { STRINGS } from './strings.mjs';

const app = document.querySelector('[data-numvideo]');
const assets = new URL(app.dataset.assets, location.href);
const locale = document.documentElement.lang === 'fr' ? 'fr' : 'en';
const s = STRINGS[locale];
const byId = (id) => app.querySelector('#nv-' + id);
const video = byId('video');
const poster = byId('poster');
const canvas = byId('canvas');
const sourceStatus = byId('source-status');
const sourceError = byId('source-error');
const sourceCancel = byId('source-cancel');
const buildStatus = byId('build-status');
const buildError = byId('build-error');
const fields = byId('fields');
const progress = byId('progress');
const timeStart = byId('start');
const timeEnd = byId('end');
const scrub = byId('scrub');
const view = byId('view');
const play = byId('play');
const caption = byId('preview-caption');
const sendButton = byId('send');
const sendProgress = byId('send-progress');
const sendStatus = byId('send-status');
const sendError = byId('send-error');
const INSTALLER = '/website/installer/';   // the same one-click installer the games use (published beside the app)
const forTheme = new URLSearchParams(location.search).has('themeApp');
if (forTheme) {
  sendButton.textContent = s.themeSend;
  byId('install-title').textContent = s.themeSend;
  byId('install-steps').hidden = true;
}

const decimal = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
const formatBytes = (size) => size >= 1024 * 1024
  ? decimal.format(size / (1024 * 1024)) + ' MiB'
  : decimal.format(size / 1024) + ' KiB';

let sourceJob;
let buildJob;
let sourceURL;
let outputApp;   // the finished calculator app (.nwa bytes). Never offered as a file: it only goes over USB.
let outputClip;  // the clip inside it (NGV bytes), kept so the work survives a trip to the sign-up
let sending = false;
let packed;
let previewMode = 'source';
let frameNumber = 0;
let frameRequested = 0;
let previewTimer;
let previewEpoch = 0;
let templateRequest;

function showError(node, code, fallback) {
  node.hidden = !code;
  node.textContent = code ? (typeof s[code] === 'string' ? s[code] : s[fallback]) : '';
}

function stopPreview() {
  clearTimeout(previewTimer);
  previewTimer = undefined;
  play.textContent = s.play;
}

function selectPreview(mode) {
  stopPreview();
  previewMode = mode;
  const output = mode === 'output';
  video.pause();
  video.hidden = output || !sourceURL;
  poster.hidden = Boolean(sourceURL);
  canvas.hidden = !output;
  view.textContent = output ? s.sourceView : s.clipView;
  play.hidden = !output;
  scrub.hidden = !output;
  caption.textContent = output ? s.outputPreview : sourceURL ? s.inputPreview : s.emptyPreview;
  if (output) void showFrame(frameNumber);
}

function releaseOutput() {
  packed = undefined;
  frameNumber = 0;
  frameRequested++;
  stopPreview();
  outputApp = undefined;
  outputClip = undefined;
  sendStatus.textContent = '';
  sendProgress.hidden = true;
  sendError.hidden = true;
  byId('result').hidden = true;
  byId('preview-controls').hidden = true;
  selectPreview('source');
}

function releaseSource() {
  const oldURL = sourceURL;
  sourceURL = undefined;
  video.pause();
  video.removeAttribute('src');
  video.load();
  if (oldURL) URL.revokeObjectURL(oldURL);
  byId('settings').hidden = true;
  releaseOutput();
}

async function openSource(getFile, name, remote = false) {
  sourceJob?.abort();
  buildJob?.abort();
  const controller = new AbortController();
  sourceJob = controller;
  const { signal } = controller;
  releaseSource();
  sourceStatus.textContent = remote ? s.fetching : s.loading;
  sourceCancel.hidden = false;
  showError(sourceError, null);
  showError(buildError, null);
  buildStatus.textContent = '';
  const deadline = setTimeout(() => controller.abort(mediaFailure('linkUnavailable')), 45000);
  try {
    const file = await getFile(signal);
    signal.throwIfAborted();
    if (file.size > MAX_SOURCE) throw mediaFailure('sourceTooBig');
    if (!file.size) throw mediaFailure('loadFailed');
    sourceURL = URL.createObjectURL(file);
    sourceStatus.textContent = s.loading;
    await loadVideo(video, sourceURL, signal);
    signal.throwIfAborted();
    const duration = video.duration;
    const limit = (Math.floor(duration * 1000) / 1000).toString();
    timeStart.value = '0';
    timeStart.max = limit;
    timeEnd.max = limit;
    timeEnd.value = String(Math.min(10, Number(limit)));
    byId('settings').hidden = false;
    selectPreview('source');
    sourceStatus.textContent = s.sourceStats({ name, duration: decimal.format(duration) });
  } catch (error) {
    if (sourceJob !== controller) return;
    releaseSource();
    const canceled = error?.name === 'AbortError';
    sourceStatus.textContent = canceled ? s.canceled : '';
    showError(sourceError, canceled ? null : error?.message || 'loadFailed', 'loadFailed');
  } finally {
    clearTimeout(deadline);
    if (sourceJob === controller) {
      sourceJob = undefined;
      sourceCancel.hidden = true;
    }
  }
}

function chooseFile(file) {
  if (file) void openSource(() => file, file.name);
}

byId('file').addEventListener('change', ({ target }) => {
  chooseFile(target.files[0]);
  target.value = '';
});
const drop = byId('drop');
drop.addEventListener('dragover', (event) => {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  drop.dataset.dragging = '';
});
drop.addEventListener('dragleave', (event) => {
  if (!drop.contains(event.relatedTarget)) delete drop.dataset.dragging;
});
drop.addEventListener('drop', (event) => {
  event.preventDefault();
  delete drop.dataset.dragging;
  chooseFile(event.dataTransfer.files[0]);
});

byId('link-form').addEventListener('submit', (event) => {
  event.preventDefault();
  try {
    const url = directVideoURL(byId('url').value);
    void openSource((signal) => fetchVideo(url, signal), url.hostname, true);
  } catch (error) {
    showError(sourceError, error.message, 'badLink');
  }
});
byId('demo').addEventListener('click', () => {
  void openSource((signal) => fetchVideo(new URL('demo.mp4', assets), signal), s.demo, true);
});
sourceCancel.addEventListener('click', () => sourceJob?.abort());

function resetBuild() {
  if (packed) releaseOutput();
  buildStatus.textContent = '';
  showError(buildError, null);
}

for (const id of ['start', 'end', 'preset', 'fit', 'budget']) byId(id).addEventListener('input', resetBuild);
for (const [button, input] of [['mark-start', timeStart], ['mark-end', timeEnd]]) {
  byId(button).addEventListener('click', () => {
    input.value = String(Math.min(Number(input.max), Math.round(video.currentTime * 1000) / 1000));
    resetBuild();
  });
}

function playerTemplate() {
  if (templateRequest) return templateRequest;
  templateRequest = (async () => {
    try {
      const [player, metadata] = await Promise.all([
        fetch(new URL('player.nwa', assets)), fetch(new URL('manifest.json', assets)),
      ]);
      if (!player.ok || !metadata.ok) throw mediaFailure('playerInvalid');
      const manifest = await metadata.json();
      const bytes = await player.arrayBuffer();
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      const hex = Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('');
      if (manifest.format !== 1 || manifest.playerSha256 !== hex) throw mediaFailure('playerInvalid');
      return new Uint8Array(bytes);
    } catch {
      templateRequest = undefined;
      throw mediaFailure('playerInvalid');
    }
  })();
  return templateRequest;
}

// Sends the finished app to the calculator over WebUSB, adding it without touching the apps already there.
sendButton.addEventListener('click', async () => {
  if (sending || !outputApp) return;
  sendError.hidden = true;
  sendStatus.textContent = '';
  if (!forTheme && !navigator.usb) { showSendError('usbOnly'); return; }
  if (!forTheme && !(await needAccount())) return;
  sending = true;
  sendButton.disabled = true;
  if (forTheme) {
    try {
      const { sendThemeApp } = await import(INSTALLER + 'theme-app-transfer.js');
      await sendThemeApp('video', outputApp);
      sendStatus.textContent = s.themeSent;
    } catch { showSendError('theme-transfer'); }
    finally { sending = false; sendButton.disabled = false; }
    return;
  }
  sendProgress.hidden = false;
  sendProgress.value = 0;
  const at = (pct) => { sendProgress.value = pct; sendStatus.textContent = s.sendProgress(Math.round(pct)); };
  let calculator;
  try {
    const [{ Calculator }, { Installer }, linker] = await Promise.all([
      import(INSTALLER + 'calculator.js'), import(INSTALLER + 'installer.js'), import(INSTALLER + 'nwa-link.js'),
    ]);
    calculator = (await Calculator.reconnect()) || await Calculator.request();
    const installer = new Installer(calculator, linker);
    await installer.status();
    await installer.install(outputApp, {
      onProgress: (p) => at(p.phase === 'erase' ? 20 * p.done / p.total : p.phase === 'write' ? 20 + 70 * p.done / p.total : p.phase === 'verify' ? 95 : p.phase === 'done' ? 100 : 0),
    });
    sendProgress.hidden = true;
    sendStatus.textContent = s.sent;
  } catch (error) {
    sendProgress.hidden = true;
    sendStatus.textContent = '';
    showSendError(error && error.code);
  } finally {
    sending = false;
    sendButton.disabled = false;
  }
});

function showSendError(code) {
  sendError.hidden = false;
  sendError.textContent = s.sendErr[code] || s.sendErr.other;
}

byId('build-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (buildJob || !sourceURL || sourceJob) return;
  releaseOutput();
  showError(buildError, null);
  buildStatus.textContent = '';
  const controller = new AbortController();
  buildJob = controller;
  const { signal } = controller;
  const inputURL = sourceURL;
  fields.disabled = true;
  video.controls = false;
  byId('build-progress').hidden = false;
  progress.value = 0;
  try {
    const trim = trimSettings(timeStart.value, timeEnd.value, video.duration);
    const settings = {
      ...trim, preset: byId('preset').value, fit: byId('fit').value, budget: Number(byId('budget').value),
    };
    const bytes = await convertVideo(video, settings, signal, (current, total, size) => {
      if (signal.aborted) return;
      progress.max = total;
      progress.value = current;
      if (current === 1 || current % 5 === 0 || current === total) {
        buildStatus.textContent = s.progress({ current, total, size: formatBytes(size) });
      }
    });
    buildStatus.textContent = s.packaging;
    const template = await playerTemplate();
    signal.throwIfAborted();
    const renderedClip = readClip(bytes);
    const nwa = embedClip(template, bytes);
    showOutput(nwa, bytes, renderedClip);
    buildStatus.textContent = s.built;
    byId('install-title').focus();
  } catch (error) {
    if (sourceURL !== inputURL) return;
    buildStatus.textContent = signal.aborted ? s.canceled : '';
    showError(buildError, signal.aborted ? null : error.message || 'buildFailed', 'buildFailed');
  } finally {
    fields.disabled = false;
    video.controls = true;
    byId('build-progress').hidden = true;
    buildJob = undefined;
  }
});

function showOutput(nwa, clipBytes, clip) {
  outputApp = nwa;
  outputClip = clipBytes;
  packed = clip;
  byId('result-stats').textContent = s.result({
    duration: decimal.format(packed.duration), fps: packed.fps, size: formatBytes(nwa.length),
  });
  scrub.max = packed.frames.length - 1;
  scrub.value = '0';
  byId('preview-controls').hidden = false;
  byId('result').hidden = false;
  selectPreview('output');
  view.hidden = !sourceURL;   // a clip brought back from the sign-up has no source video beside it
  if (!sourceURL) poster.hidden = true;
}

byId('build-cancel').addEventListener('click', () => buildJob?.abort());

async function showFrame(index) {
  const frames = packed?.frames;
  if (!frames) return;
  frameNumber = index;
  const request = ++frameRequested;
  const url = URL.createObjectURL(new Blob([frames[index]], { type: 'image/jpeg' }));
  const picture = new Image();
  picture.src = url;
  try {
    await picture.decode();
    if (request === frameRequested && previewMode === 'output' && frames === packed?.frames) {
      canvas.getContext('2d', { alpha: false }).drawImage(picture, 0, 0);
      scrub.value = String(index);
    }
  } catch {
    if (request === frameRequested) {
      stopPreview();
      showError(buildError, 'clipInvalid', 'buildFailed');
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

function runPreview() {
  if (!packed || previewMode !== 'output') return;
  const period = 1000 / packed.fps;
  const elapsed = performance.now() - previewEpoch;
  const order = Math.floor(elapsed / period);
  const next = order % packed.frames.length;
  if (next !== frameNumber) void showFrame(next);
  previewTimer = setTimeout(runPreview, Math.max(2, (order + 1) * period - elapsed));
}

view.addEventListener('click', () => selectPreview(previewMode === 'output' ? 'source' : 'output'));
play.addEventListener('click', () => {
  if (!packed) return;
  if (previewTimer !== undefined) {
    stopPreview();
    return;
  }
  play.textContent = s.pause;
  previewEpoch = performance.now() - frameNumber * 1000 / packed.fps;
  runPreview();
});
scrub.addEventListener('input', () => {
  stopPreview();
  void showFrame(Number(scrub.value));
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopPreview();
});

// ---- the Num Games account, asked for only here, at Send (Max, 2026-11-28; website/accounts/app-gate.js) ----
// Choosing, trimming, building and previewing need no account. Before leaving for the sign-up the finished clip is
// stashed in IndexedDB; the main app sends the person back with ?resume=send and the clip is shown again, ready to send
// (sending itself needs a tap: the browser only opens its USB picker after a click).
const GATE = '/website/accounts/app-gate.js';
const STASH_MAX_AGE = 3 * 3600 * 1000;
const localDev = /^(localhost|127\.|\[::1\])/.test(location.hostname);
let gateModule;
function gateLib() {
  gateModule ??= import(GATE).catch(() => null);
  return gateModule;
}
async function accountNeed() {
  const g = await gateLib();
  const a = g && await g.loadAuth();
  if (!a) return localDev ? 'ok' : 'error';
  return g.accountState(a);
}

function stashDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('numvideo', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('stash');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function stash(op, value) {
  const db = await stashDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('stash', op === 'get' ? 'readonly' : 'readwrite');
      const store = tx.objectStore('stash');
      const req = op === 'get' ? store.get('clip') : op === 'put' ? store.put(value, 'clip') : store.delete('clip');
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
    });
  } finally { db.close(); }
}
async function keepClip() {
  try {
    await stash('put', { nwa: outputApp, clip: outputClip, t: Date.now() });
    const back = await stash('get');
    return !!back && back.nwa?.length === outputApp.length;
  } catch { return false; }
}

const gate = document.createElement('dialog');
gate.className = 'nv-gate';
gate.setAttribute('aria-labelledby', 'nv-gate-title');
document.body.append(gate);
let gateKind = null;

function openGate(kind, note = '') {
  gateKind = kind;
  const T = s.gate;
  const [title, body] = { signup: [T.signupTitle, T.signupBody], survey: [T.surveyTitle, T.surveyBody], error: [T.errorTitle, T.errorBody], away: [T.awayTitle, T.awayBody] }[kind];
  const buttons = kind === 'signup' ? [['signup', T.signup, 'btn'], ['login', T.login, 'btn btn-2']]
    : kind === 'survey' ? [['survey', T.survey, 'btn']]
    : [['retry', kind === 'away' ? T.done : T.retry, 'btn']];
  gate.replaceChildren();
  const h = Object.assign(document.createElement('h2'), { id: 'nv-gate-title', textContent: title });
  const p = Object.assign(document.createElement('p'), { textContent: body });
  gate.append(h, p);
  if (note) gate.append(Object.assign(document.createElement('p'), { className: 'nv-error', role: 'alert', textContent: note }));
  const row = Object.assign(document.createElement('div'), { className: 'nv-gate-actions' });
  for (const [go, label, cls] of buttons) {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: cls, textContent: label });
    b.dataset.go = go;
    row.append(b);
  }
  const close = Object.assign(document.createElement('button'), { type: 'button', className: 'nv-text-button', textContent: T.close });
  close.dataset.go = 'close';
  row.append(close);
  gate.append(row);
  if (!gate.open) gate.showModal();
}

gate.addEventListener('click', async (event) => {
  if (event.target === gate) { gate.close(); return; }
  const go = event.target.closest?.('[data-go]')?.dataset.go;
  if (!go) return;
  if (go === 'close') { gate.close(); return; }
  if (go === 'retry') {
    const need = await accountNeed();
    if (need === 'ok') { gate.close(); sendStatus.textContent = s.gate.back; sendButton.focus(); } else openGate(need);
    return;
  }
  const g = await gateLib();
  if (!g) { openGate('error'); return; }
  const kept = await keepClip();
  const back = kept ? `${location.pathname}?resume=send` : location.pathname;
  const ok = g.goAccount(go, back, locale, { newTab: !kept });
  if (!kept) openGate(ok ? 'away' : gateKind, ok ? '' : s.gate.popup);
});

// Back on this tab after signing up in another one.
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || gateKind !== 'away' || !gate.open) return;
  if ((await accountNeed()) === 'ok') { gate.close(); sendStatus.textContent = s.gate.back; }
});

async function needAccount() {
  const need = await accountNeed();
  if (need === 'ok') return true;
  openGate(need);
  return false;
}

// Back from the sign-up with ?resume=send: show the stashed clip again, ready to send.
(async () => {
  const resume = new URLSearchParams(location.search).has('resume');
  const g = await gateLib();
  if (g) void g.loadAuth();   // warm, so pressing Send doesn't wait (the USB picker needs the click to be recent)
  if (!resume) return;
  g?.takeResume(['send']);
  let kept;
  try { kept = await stash('get'); } catch { kept = null; }
  if (!kept || Date.now() - kept.t > STASH_MAX_AGE || outputApp) return;
  try {
    showOutput(new Uint8Array(kept.nwa), new Uint8Array(kept.clip), readClip(new Uint8Array(kept.clip)));
  } catch { return; }
  caption.textContent = s.outputPreview;
  if ((await accountNeed()) === 'ok') sendStatus.textContent = s.gate.back;
  try { await stash('delete'); } catch { /* it expires anyway */ }
  byId('install-title').focus();
})();
