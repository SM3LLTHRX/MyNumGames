import { games } from './catalog.mjs';
const query = new URLSearchParams(location.search);
// Every game runs its real .nwa in an emulated calculator (nwa/, the games in nwa/games.json), and playing needs a
// finished Num Games account (nwa/gate.mjs; Max, 2026-11-29: "all games must need an account").
// ?engine=web: the 9 games rebuilt for the web (games/*.nwb), kept only for the NumRise contest page, which reads
// the climbs that build saves. Visitors play inside the main app (/?view=play&game=<id>, NumGames.dc.html), which embeds
// this page with ?inapp=1; /play/ itself forwards there (index.html). Opened directly without ?game= (local
// development), this page lists every game itself.
const nwaEngine = query.get('engine') !== 'web';
const pretendMips = Math.max(0, Number(query.get('slow')) || 0);   // ?slow=<MIPS>: see the comment at ?stats=1
const nwaGames = nwaEngine
  ? await fetch(new URL('./nwa/games.json', import.meta.url), {
      cache: 'no-cache', // revalidated each visit: after a deploy, a stale list would point at old files
    }).then((r) => r.json())
  : [];
const gameList = nwaEngine
  ? Object.fromEntries(nwaGames.map((g) => [g.id, g.title]))
  : games;
const fr = query.get('lang') === 'fr';
// ?inapp=1: inside the main app's Play view. The app gives the page (header, menu, breadcrumb, game choice, account
// dialog); this page shows only the player, in the app's colours (?theme=light|dark), tells the app its height so the
// frame fits, and asks the app to open its account dialog when playing needs an account.
const inapp = window.parent !== window && query.get('inapp') === '1';
const preview = window.parent !== window && query.get('preview') === '1';
// ?screen=1: only the game screen, as big as the frame allows (the NumRise contest page). Keyboard when the screen
// has focus; on touch screens, a row of big buttons under it.
const screenOnly = query.get('screen') === '1';
const hub = nwaEngine && !query.get('game') && window.parent === window && !screenOnly;
document.documentElement.classList.toggle('hub', hub);
document.documentElement.classList.toggle('inapp', inapp);
document.documentElement.classList.toggle('light', inapp && query.get('theme') === 'light');
document.documentElement.classList.toggle('screen-only', screenOnly);
document.documentElement.classList.toggle(
  'scanlines',
  query.get('scan') === '1',
);
document.documentElement.lang = fr ? 'fr' : 'en';
if (window.parent !== window && !inapp)
  document.documentElement.classList.add('embedded');
const select = document.querySelector('select'),
  canvas = document.querySelector('.bezel canvas');
const status = document.querySelector('#status'),
  restart = document.querySelector('#restart');
const context = canvas.getContext('2d');
const largeDisplay = document.querySelector('#game-display');
const widePlayer = (window.parent === window || inapp) && matchMedia('(min-width: 860px)');
const largeContext = widePlayer ? largeDisplay.getContext('2d') : null;
function updateLargeDisplay() {
  if (!widePlayer?.matches) return;
  largeContext.clearRect(0, 0, largeDisplay.width, largeDisplay.height);
  largeContext.drawImage(canvas, 0, 0);
}
if (widePlayer) widePlayer.addEventListener('change', updateLargeDisplay);
if (window.parent !== window && !preview && !inapp) {
  const expand = document.createElement('a');
  expand.target = '_top';
  expand.textContent = fr ? 'Agrandir' : 'Open full size';
  expand.href = location.href;
  expand.id = 'expand';
  document.querySelector('.bar').append(expand);
}
select.setAttribute('aria-label', fr ? 'Jeu' : 'Game');
canvas.setAttribute('aria-label', fr ? 'Écran du jeu' : 'Game screen');
document.title = fr
  ? 'Jouer sur la calculatrice · NumGames'
  : 'Play on the calculator · NumGames';
restart.textContent = fr ? 'Rejouer' : 'Restart';
document.querySelector('#instructions').textContent = nwaEngine
  ? fr
    ? 'Joue au clavier ou touche les touches de la calculatrice.'
    : 'Play with your keyboard or tap the calculator’s keys.'
  : fr
    ? 'Flèches pour bouger, Entrée pour OK. Tu peux aussi toucher les touches.'
    : 'Arrow keys to move, Enter for OK. You can also tap the keys.';
for (const [id, title] of Object.entries(gameList))
  select.add(new Option(title, id));
if (nwaEngine && !screenOnly && window.parent === window && !inapp) {
  const all = document.createElement('a');
  all.id = 'all-games';
  all.href = './frame.html' + (fr ? '?lang=fr' : '');
  all.textContent = fr ? 'Tous les jeux' : 'All games';
  document.querySelector('.bar').prepend(all);
}
select.value = Object.hasOwn(gameList, query.get('game'))
  ? query.get('game')
  : 'numdash';
let worker;
const pressed = new Map();
const pointers = new Map();
const minimumPressMs = 90;
const keymap = {
  ArrowLeft: 0,
  ArrowUp: 1,
  ArrowDown: 2,
  ArrowRight: 3,
  Enter: 4,
  ' ': 4,
  Escape: 5,
  Home: 6,
  Shift: 12,
  Backspace: 17,
  0: 48,
  1: 42,
  2: 43,
  3: 44,
  4: 36,
  5: 37,
  6: 38,
  7: 30,
  8: 31,
  9: 32,
  '+': 45,
  '-': 46,
};
// The nwa engine runs every game, and many need more than OK and Back: EXE, alpha, toolbox, var, Home...
// (shown on the page by showControls). Letters are matched in lower case, so Shift + X is still EXE.
if (nwaEngine)
  Object.assign(keymap, {
    x: 52,
    '=': 52,
    Delete: 17,
    a: 13,
    t: 16,
    v: 15,
    h: 6,
    '*': 39,
    '/': 40,
    '.': 49,
    ',': 22,
    '(': 33,
    ')': 34,
  });
function send() {
  let mask = 0n;
  for (const k of pressed.values()) mask |= 1n << BigInt(k);
  worker?.postMessage({ keys: mask });
  for (const b of document.querySelectorAll('[data-key]'))
    b.toggleAttribute('data-down', !!(mask & (1n << BigInt(b.dataset.key))));
}
const view = document.querySelector('#view');
const device = document.querySelector('.device');
const orbit = document.querySelector('#orbit');
const orbitHelp = document.querySelector('#orbit-help');
const face = document.querySelector('.face');
const shell = document.querySelector('.shell');
const shellCorner = 4.2;
// Depth and setback from the case perimeter, each as a percentage of case width.
const sideProfile = [
  { depth: 0, inset: 3.35, color: '#fdfbf5' },
  { depth: 0.65, inset: 1.75, color: '#fbf9f1' },
  { depth: 2.05, inset: 0.65, color: '#eeeae0' },
  { depth: 3.8, inset: 0, color: '#e4ded0' },
  { depth: 7, inset: 0, color: '#dcd6c7' },
  { depth: 9.6, inset: 0.45, color: '#e5dfd1' },
  { depth: 11.25, inset: 1.5, color: '#e4ded0' },
  { depth: 12.2, inset: 2.7, color: '#e9e4d8' },
];
shell.style.setProperty('--corner', shellCorner + 'cqw');
shell.style.setProperty('--face-inset', sideProfile[0].inset + 'cqw');
shell.style.setProperty('--back-inset', sideProfile.at(-1).inset + 'cqw');

const walls = [
  { name: 'top', angle: 0 },
  { name: 'right', angle: 90, long: true },
  { name: 'bottom', angle: 180 },
  { name: 'left', angle: 270, long: true },
];
const corners = [
  { name: 'top-right', angle: 0 },
  { name: 'bottom-right', angle: 90 },
  { name: 'bottom-left', angle: 180 },
  { name: 'top-left', angle: 270 },
];
const curvedWalls = corners.flatMap(({ name, angle }) =>
  [15, 45, 75].map(offset => ({ name, angle: angle + offset, corner: true })),
);
const cos15 = Math.cos(Math.PI / 12);
const sin15 = Math.sin(Math.PI / 12);
const casePanels = document.createDocumentFragment();
for (const { name, angle, corner, long } of [...walls, ...curvedWalls]) {
  const shade = (5 + 5 * Math.sin(angle * Math.PI / 180)) + '%';
  for (const [index, front] of sideProfile.slice(0, -1).entries()) {
    const rear = sideProfile[index + 1];
    const frontRadius = (shellCorner - front.inset) * (corner ? cos15 : 1);
    const rearRadius = (shellCorner - rear.inset) * (corner ? cos15 : 1);
    const radialChange = rearRadius - frontRadius;
    const depthChange = rear.depth - front.depth;
    const slope = Math.atan2(depthChange, radialChange) * 180 / Math.PI;
    const panel = document.createElement('div');
    panel.className = 'case-edge case-' + name;
    panel.style.setProperty('--panel-angle', angle + 'deg');
    panel.style.setProperty('--panel-slope', slope + 'deg');
    panel.style.setProperty('--panel-depth', -rear.depth + 'cqw');
    panel.style.setProperty('--panel-offset', -rearRadius + 'cqw');
    panel.style.setProperty('--panel-height', Math.hypot(radialChange, depthChange) + 'cqw');
    panel.style.setProperty('--panel-shade', shade);
    panel.style.setProperty('--panel-front', front.color);
    panel.style.setProperty('--panel-rear', rear.color);
    if (corner) {
      const rearWidth = (shellCorner - rear.inset) * 2 * sin15;
      const frontWidth = (shellCorner - front.inset) * 2 * sin15;
      const width = Math.max(rearWidth, frontWidth);
      panel.style.setProperty('--panel-width', 'calc(' + width + 'cqw + 0.5px)');
      const rearCut = (width - rearWidth) / 2 + 'cqw';
      const frontCut = (width - frontWidth) / 2 + 'cqw';
      panel.style.clipPath = `polygon(${rearCut} 0, calc(100% - ${rearCut}) 0,
        calc(100% - ${frontCut}) 100%, ${frontCut} 100%)`;
    } else {
      const span = long ? '160 / 82 * 100cqw' : '100cqw';
      panel.style.setProperty('--panel-width', 'calc(' + span + ' - 2 * var(--corner) + 0.5px)');
    }
    if (index === 4) panel.classList.add('case-seam');
    if (index === 4 && name === 'right') panel.classList.add('case-notch');
    if (index === 3 && name === 'bottom') panel.classList.add('case-port');
    casePanels.append(panel);
  }
}
shell.append(casePanels);
const orbitLabel = fr ? 'Vue 3D' : '3D view';
const playLabel = fr ? 'Revenir au jeu' : 'Back to game';
view.textContent = orbitLabel;
orbit.setAttribute(
  'aria-label',
  fr ? 'Rotation de la calculatrice' : 'Rotate the calculator',
);
orbitHelp.textContent = fr
  ? 'Glisse ou utilise les flèches pour tourner. Échap revient au jeu.'
  : 'Drag or use the arrow keys to rotate. Escape returns to the game.';
const orbitStart = { yaw: -34, pitch: 32 };
let { yaw, pitch } = orbitStart;
let drag;
function setAngle() {
  // Keep the return animation within half a turn after any number of spins.
  yaw = ((((yaw + 180) % 360) + 360) % 360) - 180;
  pitch = ((((pitch + 180) % 360) + 360) % 360) - 180;
  device.style.setProperty('--pitch', pitch + 'deg');
  device.style.setProperty('--yaw', yaw + 'deg');
}
function toggleOrbit(active) {
  if (active) {
    ({ yaw, pitch } = orbitStart);
    setAngle();
  } else {
    device.removeAttribute('data-dragging');
  }
  drag = null;
  device.toggleAttribute('data-angled', active);
  device.toggleAttribute('data-orbiting', active);
  view.setAttribute('aria-pressed', String(active));
  view.textContent = active ? playLabel : orbitLabel;
  face.inert = active;
  orbit.hidden = !active;
  orbitHelp.hidden = !active;
  (active ? orbit : canvas).focus({ preventScroll: true });
}
view.addEventListener('click', () => toggleOrbit(orbit.hidden));
orbit.addEventListener('pointerdown', (event) => {
  if (drag || event.button !== 0) return;
  orbit.setPointerCapture(event.pointerId);
  orbit.focus({ preventScroll: true });
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
  device.setAttribute('data-dragging', '');
});
orbit.addEventListener('pointermove', (event) => {
  if (drag?.id !== event.pointerId) return;
  yaw = (yaw + (event.clientX - drag.x) * 0.85) % 360;
  pitch = (pitch - (event.clientY - drag.y) * 0.75) % 360;
  drag.x = event.clientX;
  drag.y = event.clientY;
  setAngle();
});
orbit.addEventListener('lostpointercapture', (event) => {
  if (drag?.id !== event.pointerId) return;
  drag = null;
  device.removeAttribute('data-dragging');
});
orbit.addEventListener('keydown', (event) => {
  const steps = {
    ArrowLeft: [0, -18],
    ArrowRight: [0, 18],
    ArrowUp: [18, 0],
    ArrowDown: [-18, 0],
  };
  if (event.key === 'Escape') {
    toggleOrbit(false);
  } else if (Object.hasOwn(steps, event.key)) {
    pitch = (pitch + steps[event.key][0]) % 360;
    yaw = (yaw + steps[event.key][1]) % 360;
    setAngle();
  } else {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
});

const navigation = [
  [0, '◁'],
  [1, '△'],
  [2, '▽'],
  [3, '▷'],
  [4, 'OK'],
  [5, '↩'],
  [6, '⌂'],
  [8, '⏻'],
];
const functions = [
  [12, 'shift'],
  [13, 'alpha', 'ALPHA', ''],
  [14, 'x,n,t', 'cut', ':'],
  [15, 'var', 'copy', ';'],
  [16, '▣', 'paste', '"'],
  [17, '⌫', 'clear', '%'],
  [18, 'eˣ', '[', 'A'],
  [19, 'ln', ']', 'B'],
  [20, 'log', '{', 'C'],
  [21, 'i', '}', 'D'],
  [22, ',', '_', 'E'],
  [23, 'xʸ', '→', 'F'],
  [24, 'sin', 'asin', 'G'],
  [25, 'cos', 'acos', 'H'],
  [26, 'tan', 'atan', 'I'],
  [27, 'π', '=', 'J'],
  [28, '√', '<', 'K'],
  [29, 'x²', '>', 'L'],
];
const numbers = [
  [30, '7', '', 'M'],
  [31, '8', '', 'N'],
  [32, '9', '', 'O'],
  [33, '(', '', 'P'],
  [34, ')', '', 'Q'],
  [36, '4', '', 'R'],
  [37, '5', '', 'S'],
  [38, '6', '', 'T'],
  [39, '×', '', 'U'],
  [40, '÷', '', 'V'],
  [42, '1', '', 'W'],
  [43, '2', '', 'X'],
  [44, '3', '', 'Y'],
  [45, '+', '', 'Z'],
  [46, '−', '', '␣'],
  [48, '0', '', '?'],
  [49, '.', '', '!'],
  [50, '×10ˣ'],
  [51, 'Ans'],
  [52, 'EXE'],
];
const keypad = document.querySelector('#keys');
const groups = { navigation, functions, numbers };
for (const [group, keys] of Object.entries(groups)) {
  const row = document.createElement('div');
  row.className = 'keys-' + group;
  for (const [key, label, shift, alpha] of keys)
    addKey(row, key, label, shift, alpha);
  keypad.append(row);
}

function addKey(row, k, label, shift, alpha) {
  const b = document.createElement('button');
  b.type = 'button';
  b.dataset.key = k;
  b.textContent = label;
  b.classList.toggle('has-legends', Boolean(shift || alpha));
  for (const [modifier, legend] of [
    ['shift', shift],
    ['alpha', alpha],
  ]) {
    if (!legend) continue;
    const mark = document.createElement('span');
    mark.className = modifier + '-legend';
    mark.textContent = legend;
    mark.setAttribute('aria-hidden', 'true');
    b.append(mark);
  }
  const nav = fr
    ? ['Gauche', 'Haut', 'Bas', 'Droite', 'OK', 'Retour']
    : ['Left', 'Up', 'Down', 'Right', 'OK', 'Back'];
  const labels = fr
    ? { 6: 'Accueil', 8: 'Marche / arrêt', 16: 'Boîte à outils' }
    : { 6: 'Home', 8: 'Power', 16: 'Toolbox' };
  b.setAttribute('aria-label', nav[k] || labels[k] || label);
  row.append(b);
  if (preview) return;
  b.onpointerdown = (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    b.setPointerCapture(event.pointerId);
    const press = { token: Symbol(), start: performance.now() };
    pointers.set(event.pointerId, press);
    pressed.set(press.token, k);
    send();
  };
  b.onlostpointercapture = (event) => {
    const press = pointers.get(event.pointerId);
    if (!press) return;
    pointers.delete(event.pointerId);
    const remaining = Math.max(
      0,
      minimumPressMs - (performance.now() - press.start),
    );
    setTimeout(() => {
      pressed.delete(press.token);
      send();
    }, remaining);
  };
  b.onclick = (event) => {
    if (event.detail !== 0) return;
    const token = Symbol();
    pressed.set(token, k);
    send();
    setTimeout(() => {
      pressed.delete(token);
      send();
    }, minimumPressMs);
  };
}
function keyboard(e, down) {
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (
    !orbit.hidden ||
    e.target === select ||
    e.altKey ||
    e.ctrlKey ||
    e.metaKey ||
    !Object.hasOwn(keymap, key)
  )
    return;
  if (e.target.tagName === 'BUTTON' && (e.key === ' ' || e.key === 'Enter'))
    return;
  e.preventDefault();
  if (down) pressed.set(e.code, keymap[key]);
  else pressed.delete(e.code);
  send();
}
onkeydown = (e) => keyboard(e, true);
onkeyup = (e) => keyboard(e, false);
onblur = () => {
  pointers.clear();
  pressed.clear();
  send();
};
// Saved files of games that save (NumRise: numrise.sav and numrise_log.sav), kept in this browser between
// visits. Every write is also given to the page this player is embedded in (same site only), so the contest
// page can send a finished climb's log to the score service like a plugged-in calculator.
const filesKey = (slug) => (nwaEngine ? 'ng_play_files_nwa_' : 'ng_play_files_') + slug;
const b64 = (bytes) => btoa(String.fromCharCode(...bytes));
const unb64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
function loadFiles(slug) {
  try {
    const saved = JSON.parse(localStorage.getItem(filesKey(slug))) || {};
    return Object.fromEntries(
      Object.entries(saved).map(([name, text]) => [name, unb64(text)]),
    );
  } catch {
    return {};
  }
}
function keepFile(slug, name, data) {
  try {
    const saved = JSON.parse(localStorage.getItem(filesKey(slug))) || {};
    saved[name] = b64(data);
    localStorage.setItem(filesKey(slug), JSON.stringify(saved));
  } catch {
    /* private mode or full storage: the game still runs, it just forgets */
  }
  if (window.parent !== window)
    window.parent.postMessage(
      { type: 'numgames:file', game: slug, name, data },
      location.origin,
    );
}
function start() {
  if (!orbit.hidden) toggleOrbit(false);
  worker?.terminate();
  worker = null;
  pointers.clear();
  pressed.clear();
  send();
  const url = new URL(location.href);
  url.searchParams.set('game', select.value);
  history.replaceState(null, '', url);
  const expand = document.querySelector('#expand');
  if (expand) expand.href = url;
  context.clearRect(0, 0, canvas.width, canvas.height);
  updateLargeDisplay();
  say(fr ? 'Chargement…' : 'Loading…');
  if (nwaEngine) {
    const game = nwaGames.find((g) => g.id === select.value);
    const mb = (game.size / 1e6).toFixed(1);
    say(
      fr
        ? `Chargement de ${game.title} (${mb.replace('.', ',')} Mo)…`
        : `Loading ${game.title} (${mb} MB)…`,
    );
    showControls(game);
  }
  worker = new Worker(
    new URL(nwaEngine ? './nwa/runtime.mjs' : './runtime.mjs', import.meta.url),
    { type: 'module' },
  );
  const fail = (e) => {
    console.error(e);
    say(
      fr ? 'Le jeu a rencontré une erreur.' : 'The game encountered an error.',
      true,
    );
  };
  worker.onerror = fail;
  worker.onmessage = ({ data }) => {
    if (data.frame) {
      context.drawImage(data.frame, 0, 0);
      updateLargeDisplay();
      data.frame.close();
      if (status.textContent) say('');
    }
    if (data.ended) say(fr ? 'Partie terminée.' : 'Game closed.', true);
    if (data.error) fail(data.error);
    if (data.file) keepFile(slug, data.file.name, data.file.data);
    if (data.stats && speed)
      speed.textContent =
        (fr ? 'Vitesse ' : 'Speed ') +
        Math.round(data.stats.speed * 100) +
        ' % · ' +
        Math.round(data.stats.mips) +
        ' MIPS · ' +
        (fr ? 'processeur ' : 'CPU ') +
        Math.round((data.stats.cpu ?? 1) * 100) +
        ' %';
  };
  const slug = select.value;
  if (nwaEngine) {
    const current = worker;
    showGate(null);
    loadNwa(slug).then(
      (nwa) => {
        if (worker === current)
          current.postMessage({ game: slug, nwa, files: loadFiles(slug), slow: pretendMips }, [nwa]);
      },
      (e) => {
        if (worker !== current) return;
        current.terminate();
        worker = null;
        if (['signup', 'survey', 'expired'].includes(e.code)) {
          say('');
          showGate(e.code);
          return;
        }
        console.error(e);
        say(
          e.code === 'missing'
            ? fr
              ? 'Ce jeu n’est pas encore jouable ici. Réessaie plus tard.'
              : 'This game can’t be played here yet. Try again later.'
            : e.code === 'bad-file'
              ? fr
                ? 'Le fichier du jeu est abîmé.'
                : 'The game file is damaged.'
              : fr
                ? 'Le jeu n’a pas pu se charger.'
                : 'The game couldn’t load.',
          e.code !== 'missing',
        );
      },
    );
  } else worker.postMessage({ game: slug, files: loadFiles(slug) });
  if (window.parent !== window || document.activeElement !== document.body)
    canvas.focus({ preventScroll: true });
}
// The game's .nwa for the nwa engine, through the account gate (nwa/gate.mjs): a finished Num Games account, the
// private bucket numgames-builds, size and sha256 checked against games.json. Plays are not counted as downloads.
let authP = null;
function loadAuth() {
  if (!authP)
    authP = import('/website/accounts/app-gate.js')
      .then((m) => m.loadAuth())
      .catch(() => null);
  return authP;
}
async function loadNwa(slug) {
  const [{ fetchNwa }, auth] = await Promise.all([
    import('./nwa/gate.mjs'),
    loadAuth(),
  ]);
  return fetchNwa(nwaGames.find((g) => g.id === slug), auth);
}
// Shown instead of the game when playing needs an account: the main app runs the sign-up / log-in / survey and
// sends the person back here (?auth=...&return=..., accountReturn in NumGames.dc.html), to the same game.
const gate = nwaEngine ? document.createElement('section') : null;
if (gate) {
  gate.id = 'gate';
  gate.hidden = true;
  gate.setAttribute('aria-live', 'polite');
  document.querySelector('.bar').after(gate);
}
function showGate(kind) {
  if (!gate) return;
  gate.hidden = !kind;
  if (!kind) return;
  if (inapp) window.parent.postMessage({ type: 'numgames:account', kind }, location.origin);
  const text = {
    signup: fr
      ? ['Crée un compte gratuit pour jouer', 'Tous les jeux se jouent ici, dans ton navigateur. Le compte prend une minute.']
      : ['Create a free account to play', 'Every game plays right here in your browser. The account takes a minute.'],
    survey: fr
      ? ['Termine ton inscription pour jouer', 'Il reste quelques questions, puis tu reviens à ce jeu.']
      : ['Finish signing up to play', 'A few questions are left, then you come back to this game.'],
    expired: fr
      ? ['Reconnecte-toi pour jouer', 'Ta session a expiré.']
      : ['Log in again to play', 'Your session has ended.'],
  }[kind];
  const buttons =
    kind === 'signup'
      ? [['signup', fr ? 'Créer un compte' : 'Create an account'], ['login', fr ? 'Se connecter' : 'Log in']]
      : kind === 'survey'
        ? [['survey', fr ? 'Terminer l’inscription' : 'Finish signing up']]
        : [['login', fr ? 'Se connecter' : 'Log in']];
  gate.replaceChildren();
  const h = document.createElement('h2');
  h.textContent = text[0];
  const p = document.createElement('p');
  p.textContent = text[1];
  const row = document.createElement('div');
  for (const [mode, label] of buttons) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.dataset.mode = mode;
    b.onclick = () => goAccount(mode);
    row.append(b);
  }
  gate.append(h, p, row);
}
async function goAccount(mode) {
  if (inapp) {
    // the app opens its own sign-up / log-in / survey dialog and reloads this frame afterwards
    window.parent.postMessage({ type: 'numgames:account', kind: mode, asked: true }, location.origin);
    return;
  }
  const m = await import('/website/accounts/app-gate.js');
  // Embedded on the site (same origin): the whole page goes to the sign-up and comes back to itself.
  let here = location, top = window;
  try {
    if (window.top !== window && window.top.location.origin === location.origin) {
      top = window.top;
      here = top.location;
    }
  } catch {
    /* another site: stay in the frame */
  }
  const back = here.pathname + here.search;
  const url = m.accountUrl(mode, back, fr ? 'fr' : 'en');
  try {
    localStorage.setItem('ng_return', JSON.stringify({ path: back, t: Date.now() }));
  } catch {
    /* storage off: ?return= still works */
  }
  top.location.assign(url);
}
// ?stats=1: the emulation speed under the player (for measuring on a Chromebook or a phone), never shown otherwise.
// ?slow=70: play as on a computer that emulates only 70 million instructions a second (a school PC does roughly that;
// a recent laptop 250 or more), to see on a fast machine what a slow one gets. For testing; nothing links to it.
// The status line, with a "Play again" button when the game has closed or failed.
function say(text, replay = false) {
  status.replaceChildren(text);
  if (!replay) return;
  const again = document.createElement('button');
  again.type = 'button';
  again.className = 'again';
  again.textContent = fr ? 'Rejouer' : 'Play again';
  again.onclick = start;
  status.append(' ', again);
  again.focus({ preventScroll: true });
}
// Keys of the running game (games.json `controls`, from the catalog or the game's README), with the computer key
// for each calculator key; every game also gets the keyboard summary. Only for the nwa engine.
const KEY_NAMES = {
  arrows: ['◁ △ ▽ ▷', 'arrows'],
  left: ['◁', 'ArrowLeft'], right: ['▷', 'ArrowRight'], up: ['△', 'ArrowUp'], down: ['▽', 'ArrowDown'],
  ok: ['OK', 'Enter'], exe: ['EXE', 'X'], back: ['↩', 'Esc'], home: ['⌂', 'H'], shift: ['shift', 'Shift'],
  alpha: ['alpha', 'A'], toolbox: ['▣', 'T'], var: ['var', 'V'], backspace: ['⌫', '⌫'], del: ['⌫', '⌫'],
  xnt: ['x,n,t', ''], log: ['log', ''], comma: [',', ','], pi: ['π', ''], sqrt: ['√', ''], square: ['x²', ''],
  mul: ['×', '*'], div: ['÷', '/'], plus: ['+', '+'], minus: ['−', '-'], '+': ['+', '+'], '-': ['−', '-'],
};
const keyLabel = (k) => {
  if (/^\d-\d$/.test(k)) return [k.replace('-', '–'), k.replace('-', '–')];
  if (/^\d$/.test(k)) return [k, k];
  return KEY_NAMES[k] || [k, ''];
};
const pcName = (k) => ({ arrows: '← ↑ ↓ →', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Enter: fr ? 'Entrée' : 'Enter', Esc: fr ? 'Échap' : 'Esc', Shift: fr ? 'Maj' : 'Shift' })[k] || k;
const controlsBox = nwaEngine ? document.createElement('section') : null;
if (controlsBox) {
  controlsBox.id = 'controls';
  controlsBox.setAttribute('aria-label', fr ? 'Commandes' : 'Controls');
  document.querySelector('.play-layout').after(controlsBox);
}
function chip(k) {
  const [calc, pc] = keyLabel(k);
  const el = document.createElement('kbd');
  el.textContent = calc;
  if (pc && pc !== calc) {
    const small = document.createElement('small');
    small.textContent = pcName(pc);
    el.append(small);
  }
  return el;
}
function showControls(game) {
  if (!controlsBox) return;
  controlsBox.replaceChildren();
  const h = document.createElement('h2');
  h.textContent = fr ? 'Commandes de ' + game.title : game.title + ' controls';
  controlsBox.append(h);
  const rows = game.controls && game.controls[fr ? 'fr' : 'en'];
  if (rows) {
    const list = document.createElement('dl');
    for (const { keys, label } of rows) {
      const dt = document.createElement('dt');
      const all4 = ['left', 'right', 'up', 'down'].every((k) => keys.includes(k));
      const shown = all4 ? ['arrows', ...keys.filter((k) => !['left', 'right', 'up', 'down'].includes(k))] : keys;
      shown.forEach((k, i) => dt.append(...(i ? [' ', chip(k)] : [chip(k)])));
      const dd = document.createElement('dd');
      dd.textContent = label;
      list.append(dt, dd);
    }
    controlsBox.append(list);
  } else {
    const p = document.createElement('p');
    p.textContent = fr
      ? 'Ce jeu montre ses touches sur son écran titre ou dans son aide.'
      : 'This game shows its keys on its title screen or in its help.';
    controlsBox.append(p);
  }
  const map = document.createElement('p');
  map.className = 'keymap';
  map.append(fr ? 'Au clavier : ' : 'On your keyboard: ');
  const summary = ['arrows', 'ok', 'exe', 'back', 'home', 'backspace', 'shift', 'alpha', 'toolbox', 'var'];
  summary.forEach((k, i) => map.append(...(i ? [' ', chip(k)] : [chip(k)])));
  map.append(fr ? ' · chiffres, + − × ÷ : les mêmes touches.' : ' · digits, + − × ÷: the same keys.');
  controlsBox.append(map);
}
const speed = nwaEngine && query.get('stats') === '1' ? document.createElement('span') : null;
if (speed) {
  speed.id = 'speed';
  document.querySelector('.ng-player > footer').append(' · ', speed);
}
if (screenOnly) {
  // The screen leaves the calculator drawing; the canvas keeps its context and keyboard handling.
  const wrap = document.createElement('div');
  wrap.className = 'screen-wrap';
  const box = document.createElement('div');
  box.className = 'screen-box';
  box.append(canvas);
  const hint = document.createElement('button');
  hint.type = 'button';
  hint.className = 'focus-hint';
  hint.textContent = fr
    ? 'Clique sur l’écran pour jouer au clavier'
    : 'Click the screen to play with the keyboard';
  hint.onclick = () => canvas.focus({ preventScroll: true });
  box.append(hint);
  const pad = document.createElement('div');
  pad.className = 'touch-pad';
  for (const [k, label] of [[0, '◀'], [1, '▲'], [2, '▼'], [3, '▶'], [5, '↩'], [4, 'OK']])
    addKey(pad, k, label);
  wrap.append(box, pad);
  document.body.append(wrap);
  canvas.addEventListener('pointerdown', () => canvas.focus({ preventScroll: true }));
  const focused = () => wrap.toggleAttribute('data-focused', document.hasFocus());
  addEventListener('focus', focused);
  addEventListener('blur', focused);
  focused();
}
setAngle();
// The player's own page (/play/ without ?game=): every game, with its calculator icon, a search box, and the rule.
function renderHub() {
  document.title = fr ? 'Joue dans ton navigateur · NumGames' : 'Play in your browser · NumGames';
  const section = document.createElement('section');
  section.id = 'hub';
  const h1 = document.createElement('h1');
  h1.textContent = fr ? 'Joue dans ton navigateur' : 'Play in your browser';
  const lead = document.createElement('p');
  lead.className = 'lead';
  lead.textContent = fr
    ? `${nwaGames.length} jeux tournent ici sur une calculatrice NumWorks émulée : les mêmes fichiers que sur la vraie. Choisis un jeu. Il faut un compte gratuit pour jouer.`
    : `${nwaGames.length} games run here on an emulated NumWorks calculator: the same files as on the real one. Pick a game. You need a free account to play.`;
  const search = document.createElement('input');
  search.type = 'search';
  search.placeholder = fr ? 'Chercher un jeu' : 'Search a game';
  search.setAttribute('aria-label', search.placeholder);
  const list = document.createElement('ul');
  const cards = nwaGames.map((g) => {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = '?game=' + encodeURIComponent(g.id) + (fr ? '&lang=fr' : '');
    const img = document.createElement('img');
    img.alt = '';
    img.width = 55;
    img.height = 56;
    img.loading = 'lazy';
    img.src = '/icons/' + g.id + '.png';
    // local development serves the repository: the icons are in the prototype folder there
    img.onerror = () => {
      img.onerror = null;
      img.src = '/website/prototype/project/icons/' + g.id + '.png';
    };
    const name = document.createElement('span');
    name.textContent = g.title;
    a.append(img, name);
    li.append(a);
    list.append(li);
    return [li, g.title.toLowerCase()];
  });
  const none = document.createElement('p');
  none.className = 'none';
  none.textContent = fr ? 'Aucun jeu ne correspond.' : 'No game matches.';
  none.hidden = true;
  search.oninput = () => {
    const q = search.value.trim().toLowerCase();
    let shown = 0;
    for (const [li, title] of cards) shown += (li.hidden = !!q && !title.includes(q)) ? 0 : 1;
    none.hidden = shown > 0;
  };
  section.append(h1, lead, search, list, none);
  document.querySelector('.ng-player > header').after(section);
}
if (hub) {
  renderHub();
} else if (preview) {
  document.documentElement.classList.add('preview');
  document.querySelector('.stage').inert = true;
  device.toggleAttribute(
    'data-angled',
    !matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  const screenshot = new Image();
  screenshot.onload = () =>
    context.drawImage(screenshot, 0, 0, canvas.width, canvas.height);
  screenshot.src = '/shots/' + select.value + '-1.png';
} else {
  select.onchange = start;
  restart.onclick = start;
  onpagehide = () => worker?.terminate();
  onpageshow = (event) => {
    if (event.persisted) start();
  };
  start();
}
// Inside the app: the frame's height follows the page's, so the app shows the whole player without a scroll bar.
if (inapp && 'ResizeObserver' in window) {
  let last = 0;
  const report = () => {
    const height = Math.ceil(document.documentElement.scrollHeight);
    if (Math.abs(height - last) < 2) return;
    last = height;
    window.parent.postMessage({ type: 'numgames:height', height }, location.origin);
  };
  new ResizeObserver(report).observe(document.body);
  report();
}
