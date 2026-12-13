// Home-page intro: the site opens inside a calculator held in two hands. Scrolling (wheel, trackpad, swipe, keys)
// zooms into the calculator's screen until the screen IS the page, then the intro removes itself and the page scrolls
// normally. The page shown in the screen is the real, live app (#dc-root), not a screenshot, so it always matches the
// visitor's language, theme and catalog. README.md in this folder explains the choices.
//
// Smoothness: the intro adds an invisible "runway" the document really scrolls through (momentum, scrollbar and keys
// all work). What is shown follows the scroll with a little inertia, by seeking paused Web Animations on transform /
// opacity. Nothing is ever re-drawn while it moves: the art is drawn once into canvases (GPU textures) and every other
// moving layer is will-change: transform, warmed up at its largest size so it stays sharp. Re-drawing at each zoom step
// was what made the first versions choppy (README.md has the measurements).
//
// Geometry: the art is drawn in "screen units" (the NumWorks screen is 320 x 240, k page px per unit). The page and the
// 3D stage share one transform: translate(screen centre) perspective rotateX/Y/Z scale3d translate(-W/2, -0.375W).
// The screen covers the page's top 0..W x 0..0.75W, so at scale 1 and no rotation the transform is the identity and
// the hand-off can't jump. Inside the stage, layers sit at different depths (palms behind, face, thumbs in front)
// and the body has real side faces, so the tilt reads as 3D.
//
// Slow computers: the 3D version needs a graphics card that can blend about 20 big moving layers each frame. On a
// weak one it drops to a few frames per second (measured: README.md, "Slow computers"). So the intro watches its own
// frame rate: below about 26 frames per second it switches to the lite version (flat calculator, nothing moves at rest,
// about half the layers), and if that is still slow it ends at once and shows the site. The result is remembered on the
// device (localStorage, 30 days), so the next visit starts in the version that worked.
//
// Runs only on the home page without a deep link, once per tab session, never with prefers-reduced-motion.
// ?intro=1 forces it (ignores the session and what was remembered), ?intro=lite forces the lite version,
// ?intro=full the 3D one, ?intro=0 turns it off.

const SEEN = 'ng_intro_seen';
const SLOW = 'ng_intro_slow';                      // localStorage: 'lite:<time>' or 'off:<time>', what this device could hold
const SLOW_DAYS = 14;
const GIVE_UP_MS = 6000;                            // not on screen by then (slow network, a file that never arrives): show the site
const WATCH = { after: 500, ms: 600, frames: 6, lite: 38, off: 60 };  // from 0.5 s after the start, over the last 0.6 s (6 frames or more): the median gap (ms) that is too slow for 3D / for lite
const C = 10;                                      // pixel-art cell for the hands, in screen units
const BODY = { x0: -80, y0: -70, x1: 400, y1: 910 };
const DEPTH = 64;                                  // calculator thickness, screen units (a NumWorks is about 1/6 as thick as wide)
const FRONT = 12;                                  // how far the face stands in front of the screen (the screen is recessed)
const NOTCH = 10;                                  // stepped corners of the body
const SAMPLES = 40;                                // keyframes per scroll animation (linear between them)
const TILT = { x: 20, y: -24, z: -4 };             // starting tilt, degrees
const RUNWAY = 2.4;                                // scroll distance of the whole intro, in viewport heights
const FOLLOW = 5;                                  // how fast what's shown catches up with the scroll (per second)
const SWAY = { deg: 8, ms: 5200 };                 // at rest the calculator turns gently in the hands, so its volume shows

const TEXT = {
  en: { skip: 'Skip intro', hintMouse: 'Scroll to zoom in', hintTouch: 'Swipe up to zoom in', label: 'Num Games intro' },
  fr: { skip: 'Passer l’intro', hintMouse: 'Fais défiler pour entrer', hintTouch: 'Glisse vers le haut pour entrer', label: 'Intro de Num Games' },
};

// Skin tones (base, shade, light, nail); one is picked per visit.
const TONES = [
  ['#F2C9A0', '#D9A27A', '#FBDDBE', '#FBE9D8'],
  ['#E0A878', '#C2865A', '#EEC196', '#F5D9BE'],
  ['#B97B4E', '#99603A', '#CC9467', '#DDB590'],
  ['#8A5634', '#6E4126', '#A06B45', '#C2946F'],
  ['#5E3C25', '#4A2D1A', '#73502F', '#A07A5A'],
];

// What this device could hold last time: 'lite', 'off' or '' (nothing remembered, or too long ago).
function remembered() {
  try {
    const [q, t] = (localStorage.getItem(SLOW) || '').split(':');
    return Date.now() - Number(t) < SLOW_DAYS * 864e5 ? q : '';
  } catch { return ''; }
}
function remember(q) { try { localStorage.setItem(SLOW, q + ':' + Date.now()); } catch { /* storage off */ } }

// A computer that is known to be slow before the first frame: very little memory or one or two processor threads, or
// no working graphics card (the browser then draws everything on the processor, which this intro cannot afford).
function weakDevice() {
  if (navigator.deviceMemory <= 2 || navigator.hardwareConcurrency <= 2) return true;
  try {
    const gl = document.createElement('canvas').getContext('webgl', { failIfMajorPerformanceCaveat: true });
    if (!gl) return true;
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const name = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /swiftshader|llvmpipe|software|basic render/i.test(name);
  } catch { return true; }
}

const MODE = new URLSearchParams(location.search).get('intro');     // '0', '1', 'lite', 'full' or null

function shouldRun() {
  const q = new URLSearchParams(location.search);
  if (MODE === '0') return false;
  const forced = MODE === '1' || MODE === 'lite' || MODE === 'full';
  const home = /^\/(?:fr\/)?(?:index\.html)?$/.test(location.pathname) || /NumGames\.dc\.html$/.test(location.pathname);
  const deepLink = [...q.keys()].some(k => k !== 'lang' && k !== 'intro') || location.hash;
  if (!home || (deepLink && !forced)) return false;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  if (/bot|crawl|spider|lighthouse|headless/i.test(navigator.userAgent) && !forced) return false;
  if (typeof Element.prototype.animate !== 'function') return false;
  if (!forced) { try { if (sessionStorage.getItem(SEEN)) return false; } catch { /* storage off: show it */ } }
  if (!forced && remembered() === 'off') return false;
  return true;
}

// ---- art ----
// Everything is drawn once into canvases. A canvas is a GPU texture, so moving and zooming it never makes the browser
// re-draw it (an SVG or HTML layer is re-rasterized at every zoom step, which is what made the first versions choppy).

// Rasterizes shapes onto the C grid with a one-cell outline, a light top-left rim and a shaded bottom-right rim.
// Returns horizontal runs of cells ({ x, y, w, f } in screen units) and their bounding box.
function pixelLayer(shapes, colors, extra, area) {
  const inside = (x, y) => shapes.some(s => s(x, y));
  const runs = [];
  for (let y = area.y0; y < area.y1; y += C) {
    let run = null;
    for (let x = area.x0; x < area.x1; x += C) {
      const cx = x + C / 2, cy = y + C / 2;
      let f = null;
      if (inside(cx, cy)) {
        f = (extra && extra(cx, cy)) || (!inside(cx + C, cy + C) ? colors[1] : !inside(cx - C, cy - C) ? colors[2] : colors[0]);
      } else if (inside(cx + C, cy) || inside(cx - C, cy) || inside(cx, cy + C) || inside(cx, cy - C)) f = 'var(--ngi-line)';
      if (run && run.f === f) { run.w += C; continue; }
      if (run) runs.push(run);
      run = f ? { x, y, w: C, f } : null;
    }
    if (run) runs.push(run);
  }
  return runs;
}
const boxOf = runs => ({ x0: Math.min(...runs.map(r => r.x)), y0: Math.min(...runs.map(r => r.y)),
  x1: Math.max(...runs.map(r => r.x + r.w)), y1: Math.max(...runs.map(r => r.y + C)) });
// Pixel art is drawn at one canvas pixel per cell and scaled up with hard edges (image-rendering: pixelated).
const cellsLayer = (cls, runs, z) => {
  const box = boxOf(runs);
  return { cls, box, z, res: 1 / C, pixelated: true, cells: true,
    draw: (g, col) => { for (const r of runs) { g.fillStyle = col(r.f); g.fillRect((r.x - box.x0) / C, (r.y - box.y0) / C, r.w / C, 1); } } };
};

const ellipse = (cx, cy, rx, ry) => (x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
const capsule = (ax, ay, bx, by, r) => (x, y) => {
  const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  return (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2 <= r * r;
};
const polygon = pts => (x, y) => {
  let inn = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inn = !inn;
  }
  return inn;
};

// One hand; side = 1 for the left hand, -1 for the right (mirrored around the screen's centre, x = 160).
// The left hand sits a little higher, its thumb resting on the d-pad's down key: scrolling presses it.
function hand(side) {
  const X = x => (side === 1 ? x : 320 - x), dy = side === 1 ? -50 : 0, Y = y => y + dy;
  const P = pts => polygon(pts.map(([x, y]) => [X(x), Y(y)]));
  const base = [X(-44), Y(650)], tip = side === 1 ? [30, 446] : [X(66), 486];
  const at = f => [base[0] + (tip[0] - base[0]) * f, base[1] + (tip[1] - base[1]) * f];
  return {
    behind: [ellipse(X(-96), Y(590), 92, 180), P([[-182, 640], [-20, 690], [-60, 1000], [-260, 960]])],
    sleeve: [P([[-270, 900], [-40, 940], [-10, 1800], [-440, 1800]])],
    cuff: P([[-275, 890], [-35, 930], [-38, 975], [-282, 945]]),
    front: [ellipse(X(-72), Y(668), 66, 92), capsule(base[0], base[1], tip[0], tip[1], 30)],
    nail: capsule(...at(0.84), tip[0], tip[1], 15),
    area: side === 1 ? { x0: -480, x1: 160, y0: 320, y1: 1780 } : { x0: 160, x1: 800, y0: 380, y1: 1780 },
  };
}

// The calculator's front, as drawing steps in screen units. part 'face' = the body (bevel, bezel, the keys' shadows);
// part 'keys' = the key tops, on their own layer a little in front so they stand off the body; part 'down' = the
// d-pad's down key alone (the left thumb presses it while you scroll). The gloss is a separate moving layer.
function drawFront(g, col, part) {
  const path = (d, fill, stroke, width, rule) => {
    const p = new Path2D(d);
    if (fill) { g.fillStyle = col(fill); g.fill(p, rule || 'nonzero'); }
    if (stroke) { g.strokeStyle = col(stroke); g.lineWidth = width; g.lineJoin = 'miter'; g.stroke(p); }
  };
  const rect = (x, y, w, h, fill, stroke, width) => path(`M${x} ${y}h${w}v${h}h${-w}z`, fill, stroke, width);
  const text = (str, x, y, size, fill) => { g.fillStyle = col(fill); g.font = `700 ${size}px Handjet, monospace`; g.textAlign = 'center'; g.fillText(str, x, y); };
  const keys = part !== 'face';
  const key = (x, y, w, h, label, kind) => {
    const fill = kind === 'exe' ? 'var(--ngi-accent)' : kind === 'shift' ? 'var(--ngi-yellow)' : kind === 'num' ? 'var(--ngi-keylight)' : 'var(--ngi-key)';
    const ink = kind === 'fn' ? 'var(--ngi-keyink)' : 'var(--ngi-dark)';
    const fs = kind === 'num' || kind === 'exe' ? 30 : 19;
    if (!keys) { rect(x + 6, y + 7, w, h, 'rgba(2,7,7,.55)'); return; }      // the key's shadow on the body
    rect(x, y, w, h, fill, 'var(--ngi-line)', 4);
    rect(x + 4, y + 4, w - 8, 3, 'rgba(255,255,255,.28)');                   // lit top edge
    rect(x + 4, y + h - 9, w - 8, 5, 'rgba(0,0,0,.2)');                      // shaded bottom edge
    text(label, x + w / 2, y + h / 2 + fs * 0.34, fs, ink);
  };

  const { x0, y0, x1, y1 } = BODY, n = NOTCH;
  const outline = `M${x0 + n} ${y0}H${x1 - n}V${y0 + n}H${x1}V${y1 - n}H${x1 - n}V${y1}H${x0 + n}V${y1 - n}H${x0}V${y0 + n}H${x0 + n}Z`;
  const hole = 'M0 0V240H320V0Z';
  const pad = 'M10 312h40v34h34v40h-34v34h-40v-34h-34v-40h34z';
  if (!keys) {
    path(outline + hole, 'var(--ngi-calc)', null, 0, 'evenodd');
    // Pixel bevel, clipped to the body: two lit steps along the top and left edges, two shaded steps along the bottom
    // and right.
    g.save();
    g.clip(new Path2D(outline + hole), 'evenodd');
    const W = x1 - x0, H = y1 - y0;
    rect(x0, y0, W, 10, 'rgba(255,255,255,.55)'); rect(x0, y0, 10, H, 'rgba(255,255,255,.55)');
    rect(x0, y0 + 10, W, 8, 'rgba(255,255,255,.22)'); rect(x0 + 10, y0, 8, H, 'rgba(255,255,255,.22)');
    rect(x0, y1 - 10, W, 10, 'rgba(0,0,0,.16)'); rect(x1 - 10, y0, 10, H, 'rgba(0,0,0,.16)');
    rect(x0, y1 - 18, W, 8, 'rgba(0,0,0,.07)'); rect(x1 - 18, y0, 8, H, 'rgba(0,0,0,.07)');
    g.restore();
    path(outline + hole, null, 'var(--ngi-line)', 6);
    // Bezel around the recessed screen, lit along its bottom-right inner edge (light comes from the top left).
    path('M-26 -26H346V266H-26Z' + hole, 'var(--ngi-bezel)', 'var(--ngi-line)', 4, 'evenodd');
    path('M-4 244H324V-4h6V250H-4Z', 'rgba(255,255,255,.1)');
    rect(296, 276, 8, 8, 'var(--ngi-yellow)'); rect(308, 280, 8, 4, 'var(--ngi-accent)');
    g.save(); g.translate(6, 7); path(pad, 'rgba(2,7,7,.55)'); g.restore();
  } else if (part === 'down') {
    path('M10 386h40v34h-40z', 'var(--ngi-key)', 'var(--ngi-line)', 4);
    path('M30 410l-9-12h18z', 'var(--ngi-keyink)');
    return;
  } else {
    path('M10 312h40v34h34v40H-24v-40h34z', 'var(--ngi-key)', 'var(--ngi-line)', 4);    // the d-pad without its down key
    path('M30 322l-9 12h18zM-14 366l12-9v18zM74 366l-12-9v18z', 'var(--ngi-keyink)');
  }
  key(120, 316, 76, 38, '⌂', 'shift'); key(120, 372, 76, 30, 'ON', 'fn');
  key(226, 316, 66, 40, 'OK', 'fn'); key(304, 316, 66, 40, '↩', 'fn');
  const fn = [['shift', 'alpha', 'x,n,t', 'var', 'tool', '⌫'], ['eˣ', 'ln', 'log', 'i', ',', 'xʸ'], ['sin', 'cos', 'tan', 'π', '√', 'x²']];
  fn.forEach((row, r) => row.forEach((l, i) => key(-56 + i * 74, 450 + r * 50, 62, 36, l, r === 0 && i === 0 ? 'shift' : 'fn')));
  const num = [['7', '8', '9', '(', ')'], ['4', '5', '6', '×', '÷'], ['1', '2', '3', '+', '−'], ['0', '.', '×10', 'Ans', 'EXE']];
  num.forEach((row, r) => row.forEach((l, i) => key(-56 + i * 89, 614 + r * 70, 76, 54, l, r === 3 && i === 4 ? 'exe' : 'num')));
}

// All the canvas layers, back to front: { cls, box (screen units), z (screen units), res (canvas px per unit), draw }.
function artLayers(tone) {
  const L = hand(1), R = hand(-1);
  const skin = [tone[0], tone[1], tone[2]];
  const sleeveCols = ['var(--ngi-accent)', 'var(--ngi-accent-dk)', 'var(--ngi-accent-hi)'];
  const cuffOf = h => (x, y) => (h.cuff(x, y) ? 'var(--ngi-yellow)' : null);
  const nailOf = h => (x, y) => (h.nail(x, y) ? tone[3] : null);
  const behind = h => [...pixelLayer(h.sleeve, sleeveCols, cuffOf(h), h.area), ...pixelLayer(h.behind, skin, null, h.area)];
  const dpr = window.devicePixelRatio || 1;
  const { x0, y0, x1, y1 } = BODY, n = NOTCH;
  const body = { x0, y0, x1, y1 };
  // The page is painted under the whole stage, so anything behind the screen plane would cover it: layers behind the
  // face get a hole around the screen, wide enough (m units) for the parallax of their depth at the starting tilt.
  const silhouette = (fill, alpha, m) => (g, col) => {
    g.globalAlpha = alpha;
    g.fillStyle = col(fill);
    g.fill(new Path2D(`M${x0 + n} ${y0}H${x1 - n}V${y0 + n}H${x1}V${y1 - n}H${x1 - n}V${y1}H${x0 + n}V${y1 - n}H${x0}V${y0 + n}H${x0 + n}Z`
      + `M${-m} ${-m}V${240 + m}H${320 + m}V${-m}Z`), 'evenodd');
  };
  const back = FRONT - DEPTH;                        // z of the calculator's back
  return [
    cellsLayer('ngi-behind', behind(L), back - 8),
    cellsLayer('ngi-behind', behind(R), back - 8),
    { cls: 'ngi-back', box: body, z: back, res: 0.5, pixelated: true, draw: silhouette('var(--ngi-side3)', 1, 60) },
    { cls: 'ngi-face', box: { x0: x0 - 4, y0: y0 - 4, x1: x1 + 4, y1: y1 + 4 }, z: FRONT, res: Math.min(4, 2.5 * dpr), draw: (g, col) => drawFront(g, col, 'face') },
    { cls: 'ngi-keys', box: { x0: -64, y0: 304, x1: 384, y1: 900 }, z: FRONT + 6, res: Math.min(3, 2 * dpr), draw: (g, col) => drawFront(g, col, 'keys') },
    { cls: 'ngi-down', box: { x0: 4, y0: 380, x1: 56, y1: 426 }, z: FRONT + 6, res: Math.min(3, 2 * dpr), draw: (g, col) => drawFront(g, col, 'down') },
    cellsLayer('ngi-thumb', pixelLayer(L.front, skin, nailOf(L), L.area), FRONT + 24),
    cellsLayer('ngi-thumb', pixelLayer(R.front, skin, nailOf(R), R.area), FRONT + 24),
  ];
}

// ---- styles ----

const CSS = `
html.ngi-on{overflow-x:hidden}
html.ngi-on #dc-root{position:fixed;left:0;top:0;width:100%;z-index:1;transform-origin:0 0;will-change:transform}
html.ngi-on:not(.ngi-ready):not(.ngi-warm) #dc-root,html.ngi-on:not(.ngi-ready):not(.ngi-warm) .ngi-scene,html.ngi-on:not(.ngi-ready) .ngi-ui{visibility:hidden}
.ngi-cover{position:fixed;inset:0;z-index:10;background:var(--ngi-bg)}
.ngi{--ngi-bg:#0F2224;--ngi-dot:rgba(255,255,255,.06);--ngi-line:#020707;--ngi-ink:#ECF3EF;--ngi-panel:#173336;
  --ngi-accent:#F5609F;--ngi-accent-hi:#FF7DB2;--ngi-accent-dk:#C8467E;--ngi-yellow:#EBD24A;--ngi-focus:#EBD24A;
  --ngi-calc:#E9E4D8;--ngi-calc2:#D3CCBC;--ngi-side:#BDB4A1;--ngi-side2:#A39A86;--ngi-side3:#8A8170;--ngi-side4:#6E6758;--ngi-bezel:#0A1416;
  --ngi-key:#27333A;--ngi-keyink:#ECF3EF;--ngi-keylight:#FAF7EF;--ngi-dark:#14080E}
.ngi[data-theme="light"]{--ngi-bg:#F1ECE1;--ngi-dot:rgba(16,32,33,.09);--ngi-line:#102021;--ngi-ink:#102021;--ngi-panel:#FFFCF5;
  --ngi-calc:#FFFFFF;--ngi-calc2:#E7E1D3;--ngi-side:#D9D1BF;--ngi-side2:#C6BDA9;--ngi-side3:#ADA48F;--ngi-side4:#918874;--ngi-bezel:#1A2A2C;--ngi-focus:#B3205F}
.ngi-runway{position:relative;pointer-events:none}
.ngi-bg{position:fixed;inset:0;z-index:0;overflow:hidden;background-color:var(--ngi-bg);
  background-image:radial-gradient(var(--ngi-dot) 1.5px,transparent 1.6px);background-size:22px 22px}
.ngi-bg div{position:absolute;inset:0;will-change:transform}
.ngi-bg i{position:absolute;display:block;width:var(--sz);height:var(--sz);background:var(--c);box-shadow:3px 3px 0 0 var(--ngi-line)}
.ngi-scene{position:fixed;inset:0;z-index:2;overflow:hidden;cursor:zoom-in;user-select:none;-webkit-user-select:none}
.ngi-stage{position:absolute;left:0;top:0;width:0;height:0;transform-origin:0 0;transform-style:preserve-3d;will-change:transform}
.ngi-stage>*{position:absolute;display:block;transform-origin:0 0;will-change:transform}
.ngi-stage canvas.px{image-rendering:pixelated}
.ngi-side,.ngi-wall{box-shadow:inset 0 0 0 var(--ngi-edge) var(--ngi-line)}
.ngi-side.t{background:linear-gradient(to top,var(--ngi-calc) 0 22%,var(--ngi-calc2) 22% 62%,var(--ngi-side) 62%)}
.ngi-side.l{background:linear-gradient(to left,var(--ngi-calc2) 0 22%,var(--ngi-side) 22% 62%,var(--ngi-side2) 62%)}
.ngi-side.r{background:linear-gradient(to right,var(--ngi-side) 0 22%,var(--ngi-side2) 22% 62%,var(--ngi-side3) 62%)}
.ngi-side.b{background:linear-gradient(to bottom,var(--ngi-side2) 0 22%,var(--ngi-side3) 22% 62%,var(--ngi-side4) 62%)}
.ngi-wall{background:#163331;box-shadow:none}
.ngi-wall.t,.ngi-wall.l{background:#030909}
.ngi-glass{overflow:hidden;pointer-events:none;background-image:linear-gradient(rgba(0,0,0,.28) 50%,transparent 50%)}
.ngi-glass b{position:absolute;top:-20%;left:0;width:16%;height:140%;background:rgba(255,255,255,.07);transform:skewX(-18deg);will-change:transform}
.ngi-gloss{overflow:hidden;pointer-events:none}
.ngi-gloss b{position:absolute;top:0;left:-50%;width:200%;height:100%;will-change:transform;
  background:linear-gradient(112deg,transparent 0 36%,rgba(255,255,255,.22) 36% 42.5%,transparent 42.5% 46%,rgba(255,255,255,.16) 46% 48%,transparent 48%)}
.ngi-side i{position:absolute;inset:0;background:#000;opacity:0;will-change:opacity}
html.ngi-lite .ngi-stage{transform-style:flat}
html.ngi-lite .ngi-side,html.ngi-lite .ngi-wall,html.ngi-lite .ngi-back,html.ngi-lite .ngi-gloss,html.ngi-lite .ngi-glass b,html.ngi-lite .ngi-bg div{display:none}
.ngi-ui{position:fixed;inset:0;z-index:3;pointer-events:none;font-family:Handjet,monospace;color:var(--ngi-ink)}
.ngi-mark{position:absolute;left:clamp(16px,4vw,32px);top:18px;font-weight:800;font-size:32px;letter-spacing:.03em;line-height:1}
.ngi-mark b{font-weight:800;color:var(--ngi-accent-hi)}
.ngi[data-theme="light"] .ngi-mark b{color:#B3205F}
.ngi-skip{pointer-events:auto;position:absolute;right:clamp(16px,4vw,32px);top:16px;font:700 20px/1 Handjet,monospace;letter-spacing:.04em;
  text-transform:uppercase;color:var(--ngi-ink);background:var(--ngi-panel);border:0;padding:9px 14px;cursor:pointer;
  box-shadow:0 -3px 0 0 var(--ngi-line),0 3px 0 0 var(--ngi-line),-3px 0 0 0 var(--ngi-line),3px 0 0 0 var(--ngi-line),5px 5px 0 0 var(--ngi-line)}
.ngi-skip:active{translate:2px 2px}
.ngi-skip:focus-visible{outline:3px solid var(--ngi-focus);outline-offset:4px}
.ngi-hint{position:absolute;left:0;right:0;bottom:clamp(16px,4vh,36px);display:flex;flex-direction:column;align-items:center;gap:8px;
  font-weight:700;font-size:22px;letter-spacing:.04em;text-transform:uppercase}
.ngi-hint span{background:var(--ngi-bg);padding:2px 8px}
.ngi-arrow{width:24px;height:24px;animation:ngi-bob 1.1s steps(2,jump-none) infinite}
@keyframes ngi-bob{0%{transform:translateY(0)}100%{transform:translateY(6px)}}
`;

// ---- run ----

const clamp = v => Math.max(0, Math.min(1, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const sine = v => 0.5 - Math.cos(Math.PI * clamp(v)) / 2;
const zoomOf = p => sine((p - 0.12) / 0.88);       // the zoom starts once the turn is under way; gentle in, gentle out
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };
const wait = ms => new Promise(r => setTimeout(r, ms));

async function start() {
  const doc = document.documentElement;
  const style = el('style');
  style.id = 'ngi-style';
  style.textContent = CSS;
  document.head.appendChild(style);
  doc.classList.add('ngi-on');
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  // (finish() can run before the intro is built, when the app never arrives: everything it touches is declared here.)
  let anims = [], swayAnims = [], pressAnims = [], extras = [], G = null, done = false, page = null, onKey = null, onResize = null, tap = null, lockWatch = null;
  // Lite: the version for slow computers. Chosen before the first frame when it is already known (asked for, remembered,
  // or a weak device), otherwise by watch() when the frames come too slowly.
  let lite = MODE === 'lite' || (MODE !== 'full' && ((MODE !== '1' && remembered() === 'lite') || weakDevice()));
  if (lite) doc.classList.add('ngi-lite');

  // Background (under the page), runway (what the document scrolls through), 3D scene and UI (over the page).
  const sparkles = near => Array.from({ length: 8 }, (_, i) => {
    const j = i + (near ? 8 : 0), a = j * 2.39996, r = 0.3 + ((j * 37) % 23) / 23 * 0.5, sz = near ? 10 + (i % 2) * 4 : 6;
    const c = j % 3 === 0 ? 'var(--ngi-accent)' : j % 3 === 1 ? 'var(--ngi-yellow)' : 'var(--ngi-dot)';
    const at = v => Math.max(3, Math.min(95, v)).toFixed(1);
    return `<i style="left:${at(50 + Math.cos(a) * r * 100)}%;top:${at(48 + Math.sin(a) * r * 90)}%;--sz:${sz}px;--c:${c}"></i>`;
  }).join('');
  const bg = el('div', 'ngi ngi-bg', `<div class="far">${sparkles(false)}</div><div class="near">${sparkles(true)}</div>`);
  bg.setAttribute('aria-hidden', 'true');
  const runway = el('div', 'ngi-runway');
  runway.setAttribute('aria-hidden', 'true');
  const scene = el('div', 'ngi ngi-scene');
  scene.setAttribute('aria-hidden', 'true');
  const stage = el('div', 'ngi-stage');
  scene.appendChild(stage);
  const ui = el('div', 'ngi ngi-ui', `<div class="ngi-mark" aria-hidden="true">NUM<b>GAMES</b></div>
    <button type="button" class="ngi-skip"></button>
    <div class="ngi-hint" aria-hidden="true"><span></span>
      <svg class="ngi-arrow" viewBox="0 0 8 8" shape-rendering="crispEdges"><path d="M3 0h2v4h2v1H6v1H5v1H3V6H2V5H1V4h2z" fill="currentColor"/></svg></div>`);
  ui.setAttribute('translate', 'no');
  ui.setAttribute('role', 'region');
  const skipBtn = ui.querySelector('.ngi-skip'), hint = ui.querySelector('.ngi-hint');
  document.body.append(bg, runway, scene, ui);

  // The art: one element per depth layer, plus the four side faces and the screen glass.
  const tone = TONES[Math.floor(Math.random() * TONES.length)];
  const layers = artLayers(tone).map(l => {
    const e = el('canvas', l.cls + (l.pixelated ? ' px' : ''));
    e.width = Math.round((l.box.x1 - l.box.x0) * l.res); e.height = Math.round((l.box.y1 - l.box.y0) * l.res);
    stage.appendChild(e);
    return { ...l, e };
  });
  const sides = ['l', 'r', 't', 'b'].map(s => { const e = el('div', 'ngi-side ' + s, '<i></i>'); stage.prepend(e); return { s, e }; });
  const walls = ['l', 'r', 't', 'b'].map(s => { const e = el('div', 'ngi-wall ' + s); stage.appendChild(e); return { s, e }; });
  const glass = el('div', 'ngi-glass', '<b></b><b></b>');
  const gloss = el('div', 'ngi-gloss', '<b></b>');
  stage.append(glass, gloss);
  const thumbs = layers.filter(l => l.cls === 'ngi-thumb').map(l => l.e);     // left, right
  const downKey = layers.find(l => l.cls === 'ngi-down').e;

  // Skip ends the intro at once: it must not depend on scrolling or on animation frames.
  skipBtn.addEventListener('click', () => finish());

  // The app locks page scrolling (html.ng-lock) while a dialog is open. Under the intro that dialog can't be used and
  // the runway can't scroll, so the intro gives way to it.
  const yieldToDialog = () => { if (doc.classList.contains('ng-lock')) finish(); };
  if (typeof MutationObserver === 'function') {
    lockWatch = new MutationObserver(yieldToDialog);
    lockWatch.observe(doc, { attributes: true, attributeFilter: ['class'] });
  }

  // Text and theme come from the app once it has picked them (it shows the page only then).
  const touch = matchMedia('(pointer: coarse)').matches;
  const applyText = lang => {
    const t = TEXT[lang] || TEXT.en;
    skipBtn.textContent = t.skip;
    hint.querySelector('span').textContent = touch ? t.hintTouch : t.hintMouse;
    ui.setAttribute('aria-label', t.label);
  };
  applyText(doc.lang === 'fr' || (navigator.language || '').toLowerCase().startsWith('fr') ? 'fr' : 'en');

  // Everything below waits on the network (the app, its language file, the font). A visitor must never be left looking
  // at an empty page: if the intro is not on screen after GIVE_UP_MS, it removes itself and the site shows as usual.
  setTimeout(() => { if (!doc.classList.contains('ngi-ready')) finish(); }, GIVE_UP_MS);
  for (let i = 0; i < 200 && !done && !(page = document.getElementById('dc-root')); i++) await wait(20);
  for (let i = 0; i < 60 && !done && doc.style.visibility === 'hidden'; i++) await wait(50);
  if (done) return;
  if (!page) return finish();
  page.inert = true;
  try { applyText((await Promise.race([import('/website/i18n/i18n.js'), wait(1500).then(() => null)])).current()); } catch { /* keep the guess */ }
  if (done) return;
  const themed = page.querySelector('[data-theme]');
  if (themed) for (const e of [bg, scene, ui]) e.dataset.theme = themed.getAttribute('data-theme');

  // Draw the art once colours (theme) and the font are known.
  const cs = getComputedStyle(scene);
  const col = c => (c.startsWith('var(') ? cs.getPropertyValue(c.slice(4, -1)).trim() : c);
  try { await Promise.race([document.fonts.load('700 30px Handjet'), wait(1500)]); } catch { /* fallback font */ }
  if (done) return;
  for (const l of layers) {
    const g = l.e.getContext('2d');
    if (!l.cells) g.setTransform(l.res, 0, 0, l.res, -l.box.x0 * l.res, -l.box.y0 * l.res);   // cell layers draw in cells
    l.draw(g, col);
  }

  // ---- geometry + animations (rebuilt on resize) ----

  const layout = () => {
    const W = doc.clientWidth, H = doc.clientHeight, k = W / 320;
    const sw = Math.min(0.33 * H * 4 / 3, (W < H ? 0.5 : 0.56) * W); // screen width on screen at the start (narrow: room for the side)
    const s0 = sw / W, unit = sw / 320;
    const top0 = 70 * unit + Math.max(64, (H - 980 * unit) / 2);     // 64px keeps the logo and Skip clear
    const R = Math.round(RUNWAY * H);                                // runway: scroll distance of the whole zoom
    G = { W, H, k, s0, R, y0: top0 + 0.375 * sw, P: Math.round(1.6 * Math.max(W, H)), tilt: lite ? 0 : W < H ? 0.85 : 1 };  // narrow windows lean a little less; lite is flat
    // Fly-through: at the end the calculator keeps growing (about the screen's centre) until its screen opening covers
    // the whole window, so the body slides out past the edges while the page settles at its normal place.
    G.fly = 1.18 * Math.max(1, (H - 0.375 * W) / (0.375 * W));

    runway.style.height = R + H + 'px';
    page.style.clipPath = `inset(0 0 calc(100% - ${0.75 * W}px) 0)`;

    const place = (e, b, z) => Object.assign(e.style, {
      left: b.x0 * k + 'px', top: b.y0 * k + 'px', width: (b.x1 - b.x0) * k + 'px', height: (b.y1 - b.y0) * k + 'px',
      transform: lite ? 'none' : `translateZ(${z * k}px)`,           // lite: one flat stack, in document order
    });
    for (const l of layers) place(l.e, l.box, l.z);
    place(glass, { x0: 0, y0: 0, x1: 320, y1: 240 }, 1);
    {
      const { x0, y0, x1, y1 } = BODY, n = NOTCH, q = (x, y) => `${((x - x0) * k).toFixed(1)} ${((y - y0) * k).toFixed(1)}`;
      place(gloss, BODY, FRONT + 1);                                 // on the plastic, under the raised keys
      gloss.style.clipPath = `path(evenodd, 'M${q(x0 + n, y0)} L${q(x1 - n, y0)} L${q(x1 - n, y0 + n)} L${q(x1, y0 + n)} L${q(x1, y1 - n)} `
        + `L${q(x1 - n, y1 - n)} L${q(x1 - n, y1)} L${q(x0 + n, y1)} L${q(x0 + n, y1 - n)} L${q(x0, y1 - n)} L${q(x0, y0 + n)} L${q(x0 + n, y0 + n)} Z `
        + `M${q(0, 0)} L${q(320, 0)} L${q(320, 240)} L${q(0, 240)} Z')`;
    }
    glass.style.backgroundSize = `100% ${2 * k}px`;
    stage.style.setProperty('--ngi-edge', Math.max(1, 3 * k * 0.6) + 'px');
    // A face of depth d standing on an edge of a rectangle, pointing back (d < 0) or forward (d > 0) from the plane z.
    // Each one is a flat div turned 90 degrees around that edge.
    const wall = (e, side, r, d, z) => {
      const dd = Math.abs(d) * k, sgn = Math.sign(d);
      Object.assign(e.style, side === 'l' || side === 'r'
        ? { left: (side === 'l' ? r.x0 * k - (sgn < 0 ? dd : 0) : r.x1 * k - (sgn > 0 ? dd : 0)) + 'px', top: r.y0 * k + 'px', width: dd + 'px', height: (r.y1 - r.y0) * k + 'px',
          transformOrigin: (side === 'l') === (sgn < 0) ? '100% 0' : '0 0',
          transform: `translateZ(${z * k}px) rotateY(${(side === 'l' ? -90 : 90) * (sgn < 0 ? 1 : -1)}deg)` }
        : { left: r.x0 * k + 'px', top: (side === 't' ? r.y0 * k - (sgn < 0 ? dd : 0) : r.y1 * k - (sgn > 0 ? dd : 0)) + 'px', width: (r.x1 - r.x0) * k + 'px', height: dd + 'px',
          transformOrigin: (side === 't') === (sgn < 0) ? '0 100%' : '0 0',
          transform: `translateZ(${z * k}px) rotateX(${(side === 't' ? 90 : -90) * (sgn < 0 ? 1 : -1)}deg)` });
    };
    const { x0, y0, x1, y1 } = BODY, n = NOTCH;
    for (const { s, e } of sides) {
      const v = s === 'l' || s === 'r';
      wall(e, s, v ? { x0, x1, y0: y0 + n, y1: y1 - n } : { x0: x0 + n, x1: x1 - n, y0, y1 }, -DEPTH, FRONT);
    }
    // Inside the screen opening: walls from the face (z = FRONT) back to the page (z = 0). They face inward, so they
    // stand on the opening's edges pointing back from the face.
    for (const { s, e } of walls) wall(e, s === 'l' ? 'r' : s === 'r' ? 'l' : s === 't' ? 'b' : 't',
      s === 'l' ? { x0: -320, x1: 0, y0: 0, y1: 240 } : s === 'r' ? { x0: 320, x1: 640, y0: 0, y1: 240 } : s === 't' ? { x0: 0, x1: 320, y0: -240, y1: 0 } : { x0: 0, x1: 320, y0: 240, y1: 480 },
      -FRONT, FRONT);
  };

  // Camera transform at progress p (0 = calculator in hands, 1 = the page at its normal place).
  // Two overlapping beats so it reads as deliberate: the calculator turns to face you first, then the zoom takes over.
  const tiltOf = p => (1 - smooth(0, 0.55, p)) * G.tilt;
  const camera = p => {
    const { W, s0, y0, P } = G, e = zoomOf(p);
    const s = s0 ** (1 - e), u = (s - s0) / (1 - s0);               // u is linear in s: zooms about one fixed point
    const t = tiltOf(p);
    const y = y0 + (0.375 * W - y0) * u;
    if (lite) return `translate(${W / 2}px,${y}px) scale(${s}) translate(${-W / 2}px,${-0.375 * W}px)`;   // plain 2D: cheap to blend
    return `translate(${W / 2}px,${y}px) perspective(${P}px) rotateX(${TILT.x * t}deg) rotateY(${TILT.y * t}deg) rotateZ(${TILT.z * t}deg) `
      + `scale3d(${s},${s},${s}) translate(${-W / 2}px,${-0.375 * W}px)`;
  };
  // Appended to the stage only (in the calculator's own space, about the screen's centre): the fly-through.
  const fly = p => {
    const { W } = G, f = 1 + (G.fly - 1) * smooth(0.74, 1, zoomOf(p)) ** 1.6;
    if (lite) return ` translate(${W / 2}px,${0.375 * W}px) scale(${f}) translate(${-W / 2}px,${-0.375 * W}px)`;
    return ` translate(${W / 2}px,${0.375 * W}px) scale3d(${f},${f},${f}) translate(${-W / 2}px,${-0.375 * W}px)`;
  };
  const track = (fn, steps = SAMPLES) => Array.from({ length: steps + 1 }, (_, i) => ({ ...fn(i / steps), offset: i / steps }));
  const pOf = eTarget => { let lo = 0, hi = 1; for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (zoomOf(m) < eTarget) lo = m; else hi = m; } return lo; };

  const build = () => {
    for (const a of anims) a.cancel();
    anims = [];
    layout();
    for (const a of [...swayAnims, ...pressAnims]) a.cancel();
    const seekable = (target, frames, composite = 'replace') => { const a = target.animate(frames, { duration: 1000, fill: 'both', composite }); a.pause(); return a; };
    const run = (target, frames) => anims.push(seekable(target, frames));
    const { W, k } = G;
    run(page, track(p => ({ transform: camera(p) })));
    run(stage, track(p => ({ transform: camera(p) + fly(p) })));
    // Light follows the turn: the gloss slides across the plastic (6 units per degree of turn), and each side face
    // darkens as it turns away from you.
    const glossAt = deg => `${-deg * 6 * k}px 0`;
    run(gloss.firstElementChild, track(p => ({ translate: glossAt(TILT.y * tiltOf(p)) }), 20));
    for (const { s, e } of sides) if (s === 'l' || s === 'r') {
      run(e.firstElementChild, track(p => ({ opacity: 0.5 * (1 - clamp(((s === 'r' ? -1 : 1) * TILT.y * tiltOf(p)) / 30)) }), 20));
    }
    run(scene, track(p => ({ opacity: 1 - smooth(0.965, 1, zoomOf(p)) }), 20));
    // The glass goes last: scanlines fade only at the very end, and a second glare crosses it on the way through.
    run(glass, track(p => ({ opacity: 1 - smooth(0.86, 0.985, zoomOf(p)) }), 20));
    run(glass.children[0], track(p => ({ translate: `${-150 + 900 * smooth(0, 0.55, p)}% 0` }), 10));
    run(glass.children[1], track(p => ({ translate: `${-150 + 900 * smooth(0.8, 0.96, zoomOf(p))}% 0` }), 20));
    // The idle sway is added on top (composite: add appends it in the calculator's own space, turning it around the
    // screen's centre), and moves the gloss with it. Seeked by idle() from -1 to 1.
    const sway = u => ({ transform: `translate(${W / 2}px,${0.375 * W}px) rotateY(${u * SWAY.deg}deg) rotateX(${u * SWAY.deg * 0.25}deg) translate(${-W / 2}px,${-0.375 * W}px)` });
    swayAnims = lite ? [] : [seekable(page, [sway(-1), sway(1)], 'add'), seekable(stage, [sway(-1), sway(1)], 'add'),
      seekable(gloss.firstElementChild, [{ translate: glossAt(-SWAY.deg) }, { translate: glossAt(SWAY.deg) }], 'add')];
    // The press: the left thumb pushes in toward the down key, which sinks into the body. Seeked by tick() from 0 to 1.
    // (Lite: the same move without depth.)
    const depth = z => (lite ? '' : ` ${z * k}px`);
    pressAnims = [seekable(thumbs[0], [{ translate: lite ? '0 0' : '0 0 0' }, { translate: `${-3 * k}px ${-5 * k}px${depth(-17)}` }]),
      seekable(downKey, [{ translate: lite ? '0 0' : '0 0 0' }, { translate: `${0.5 * k}px ${1.5 * k}px${depth(-6)}` }])];
    setPress(press);
    run(ui, track(p => ({ opacity: 1 - smooth(0, 0.08, p) }), 10));
    run(bg.querySelector('.far'), track(p => ({ transform: `scale(${1 + 0.5 * zoomOf(p)})` }), 10));
    run(bg.querySelector('.near'), track(p => ({ transform: `scale(${1 + 1.6 * zoomOf(p)})`, opacity: 1 - smooth(0.4, 0.9, p) }), 10));
    G.pNoClip = pOf(0.75);                                           // from here the calculator body covers everything outside the screen
    shown = Math.min(shown, progress());
    apply(shown);
  };

  // The page scrolls for real through the runway; what is shown follows that scroll position with a little inertia
  // (FOLLOW per second), so wheel notches and uneven trackpad input become one continuous glide. Each frame only seeks
  // the animations: no style or layout work outside the animated elements, and no re-drawing (every moving layer is
  // will-change: transform or a canvas, so the GPU just moves textures).
  let shown = 0, raf = 0, lastT = 0, idleRaf = 0, press = 0;
  const setPress = v => { for (const a of pressAnims) a.currentTime = v * 1000; };
  const progress = () => clamp(window.scrollY / (G.R - 2));
  function apply(p) {
    const t = p * 1000;
    for (const a of anims) a.currentTime = t;
    const noClip = p >= G.pNoClip;
    if (noClip !== (page.style.clipPath === 'none')) page.style.clipPath = noClip ? 'none' : `inset(0 0 calc(100% - ${0.75 * G.W}px) 0)`;
  }
  // Frame watch. tick() and idle() report each frame they run. When the middle one of the gaps of the last 0.6 s is
  // too long, this computer cannot hold what is shown: the 3D version becomes the lite one, and the lite one ends the
  // intro. A median, so the few long frames every computer has while the app loads its pictures don't count; a gap
  // over 400 ms is a hidden tab or a one-off stall, not a frame rate.
  let seenAt = 0, gaps = [], gapSum = 0, watchFrom = Infinity;
  function watch(now) {
    if (now === seenAt || done || now < watchFrom) return;
    const gap = seenAt ? now - seenAt : 0;
    seenAt = now;
    if (!gap || gap > 400) return;
    gaps.push(gap);
    gapSum += gap;
    while (gapSum - gaps[0] >= WATCH.ms) gapSum -= gaps.shift();
    if (gapSum < WATCH.ms || gaps.length < WATCH.frames) return;
    const mid = [...gaps].sort((a, b) => a - b)[gaps.length >> 1];
    if (mid < (lite ? WATCH.off : WATCH.lite)) return;
    gaps = [];
    gapSum = 0;
    if (lite) { remember('off'); finish(); return; }
    lite = true;
    remember('lite');
    doc.classList.add('ngi-lite');
    tap?.cancel();
    build();
  }
  // At rest, a slow back-and-forth turn; it fades out over the first 12% of the scroll (and stops there).
  function idle(now) {
    idleRaf = 0;
    if (done || lite) return;
    watch(now);
    if (done || lite) return;
    const env = 1 - smooth(0, 0.12, shown), u = Math.sin((2 * Math.PI * now) / SWAY.ms) * env;
    for (const a of swayAnims) a.currentTime = (u + 1) * 500;
    if (env > 0) idleRaf = requestAnimationFrame(idle);
  }
  function tick(now) {
    raf = 0;
    if (done) return;
    watch(now);
    if (done) return;
    const target = progress(), dt = lastT ? Math.min(0.05, (now - lastT) / 1000) : 1 / 60;
    lastT = now;
    shown += (target - shown) * (1 - Math.exp(-dt * FOLLOW));
    if (Math.abs(target - shown) < 0.0005) shown = target;
    apply(shown);
    // The thumb holds the key down while the view is still catching up with the scroll, and lets go when it settles.
    press += (smooth(0.002, 0.03, Math.abs(target - shown)) - press) * (1 - Math.exp(-dt * 16));
    if (press < 0.002) press = 0;
    setPress(press);
    if (!idleRaf && !lite && shown < 0.12) idleRaf = requestAnimationFrame(idle);
    if (shown >= 1) { finish(); return; }
    if (shown !== target || press > 0) raf = requestAnimationFrame(tick); else lastT = 0;
  }
  function onScroll() {
    if (done || raf) return;
    if (!idleRaf) { seenAt = 0; gaps = []; gapSum = 0; }               // nothing was running: the pause is not a slow frame
    raf = requestAnimationFrame(tick);
  }
  const goToPage = () => window.scrollTo({ top: G.R, behavior: 'smooth' });
  onKey = ev => { if (ev.key === 'Escape') finish(); };
  let resizeTimer = 0;
  onResize = () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { if (!done) build(); }, 120); };

  // Warm-up: Chrome draws a will-change layer once, at the size it has when first shown, then only moves and scales that
  // texture. So the page is shown at full size (and the background pixels and the stage near their largest) under a
  // cover for two frames before the intro starts: they stay sharp as they zoom in, and the page only ever shrinks.
  const cover = el('div', 'ngi ngi-cover');
  cover.dataset.theme = scene.dataset.theme || 'dark';
  document.body.appendChild(cover);
  window.scrollTo(0, 0);
  layout();
  bg.querySelector('.far').style.transform = 'scale(1.5)';
  bg.querySelector('.near').style.transform = 'scale(2.6)';
  stage.style.transform = camera(0.75);
  doc.classList.add('ngi-warm');
  await Promise.race([new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))), wait(200)]);
  if (done) return;
  build();
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onResize);
  window.addEventListener('keydown', onKey);
  scene.addEventListener('click', goToPage);

  yieldToDialog();                                                     // one that opened before the intro was built
  if (done) return;

  // Entrance: the calculator rises into view; thumbs tap now and then. Both are compositor animations.
  doc.classList.add('ngi-ready');
  watchFrom = performance.now() + WATCH.after;                         // the first half second is the app loading its pictures
  doc.classList.remove('ngi-warm');
  cover.remove();
  const rise = [{ translate: '0 45vh' }, { translate: '0 0' }];
  const riseTiming = { duration: 1100, easing: 'cubic-bezier(.16,.84,.24,1)' };
  extras = [page.animate(rise, riseTiming), scene.animate(rise, riseTiming)];
  if (!lite) {
    idleRaf = requestAnimationFrame(idle);
    tap = thumbs[1].animate(           // the right thumb taps now and then (the left one is the scroll's)
      [{ translate: '0 0 0' }, { translate: '0 0 0', offset: 0.78 }, { translate: `0 ${2 * G.k}px ${-9 * G.k}px`, offset: 0.84 }, { translate: '0 0 0', offset: 0.92 }],
      { duration: 2600, delay: 1900, iterations: Infinity });
    extras.push(tap);
  }

  function finish() {
    if (done) return;
    done = true;
    lockWatch?.disconnect();
    const y = window.scrollY - (G ? G.R : 0);
    for (const a of [...anims, ...swayAnims, ...pressAnims, ...extras]) a.cancel();
    window.removeEventListener('scroll', onScroll);
    if (onResize) window.removeEventListener('resize', onResize);
    if (onKey) window.removeEventListener('keydown', onKey);
    for (const e of [bg, runway, scene, ui, style, document.querySelector('.ngi-cover')]) e?.remove();
    if (page) { page.style.removeProperty('clip-path'); page.inert = false; }
    doc.classList.remove('ngi-on', 'ngi-ready', 'ngi-warm', 'ngi-lite');
    window.scrollTo(0, Math.max(0, y));                                // the page was at its normal place: no jump
    if ('scrollRestoration' in history) history.scrollRestoration = 'auto';
    try { sessionStorage.setItem(SEEN, '1'); } catch { /* storage off */ }
  }
}

if (shouldRun()) start();
