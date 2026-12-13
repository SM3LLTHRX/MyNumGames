// The NumRise contest's winner celebration: a full-screen pop-up (confetti, pixel fireworks, the winner's name slamming
// in, the score counting up, the GTA VI cover stamped "Won!"). The app opens it when someone clicks "Win GTA VI" after the
// contest has ended (contest.js celebrating()); Max turns it off with CONTEST.celebrate = false.
//
// The winner comes from the contest board (leaderboard.js top(board, 1)): nothing here is invented. Without a winner
// (the board could not load) the pop-up still says the contest is over and points to the final standings.
// Plain DOM, no framework. English text; French comes from website/i18n/fr.js (the i18n observer translates the text
// nodes), names and numbers are marked translate="no" and formatted here with the page's language.
// prefers-reduced-motion: no confetti, no count-up, everything shown at once.

const nf = (lang) => new Intl.NumberFormat(lang === 'fr' ? 'fr-FR' : 'en-US');

// What the pop-up shows, as plain data (test/winner.test.mjs).
//   row: leaderboard.js top() row { username, score, topFloor } or null
// -> { hasWinner, name, score, floor, scoreText, floorText }
export function winnerView(row, lang = 'en') {
  if (!row || !row.username || !(row.score > 0)) return { hasWinner: false, name: '', score: 0, floor: 0, scoreText: '', floorText: '' };
  const f = nf(lang);
  return { hasWinner: true, name: String(row.username), score: row.score, floor: row.topFloor || 0,
    scoreText: f.format(row.score), floorText: row.topFloor ? f.format(row.topFloor) : '' };
}

const CSS = `
.ngw{position:fixed;inset:0;z-index:2147483000;display:flex;overflow:auto;padding:16px;
  background:radial-gradient(circle at 50% 40%,rgba(245,96,159,.35),rgba(11,20,22,.94) 60%);
  animation:ngw-fade .35s ease-out both;font-family:inherit;color:#ECF3EF;-webkit-tap-highlight-color:transparent}
.ngw *{box-sizing:border-box}
.ngw-fx{position:fixed;inset:0;width:100%;height:100%;pointer-events:none}
.ngw-rays{position:fixed;left:50%;top:42%;width:220vmax;height:220vmax;margin:-110vmax 0 0 -110vmax;pointer-events:none;opacity:.22;
  background:repeating-conic-gradient(from 0deg,#EBD24A 0 6deg,transparent 6deg 18deg);
  -webkit-mask:radial-gradient(circle,#000 0,transparent 45%);mask:radial-gradient(circle,#000 0,transparent 45%);
  animation:ngw-spin 30s linear infinite}
.ngw-card{position:relative;z-index:1;flex:0 1 560px;min-width:0;width:min(560px,100%);margin:auto;padding:28px clamp(18px,5vw,36px) 26px;text-align:center;
  background:#173336;box-shadow:0 0 0 4px #020707,10px 10px 0 4px #F5609F,0 30px 80px rgba(0,0,0,.6);
  animation:ngw-drop .6s cubic-bezier(.2,1.4,.4,1) .05s both,ngw-shake .5s ease-in-out 1.05s both}
.ngw-x{position:absolute;top:8px;right:8px;width:44px;height:44px;border:0;background:none;color:#A7BDBA;cursor:pointer;
  font:800 30px/1 Handjet,monospace}
.ngw-x:hover,.ngw-x:focus-visible{color:#fff}
.ngw-tag{display:inline-block;margin:0;padding:5px 10px 4px;background:#0B1A1C;color:#EBD24A;
  font:700 17px/1.1 Handjet,monospace;letter-spacing:.08em;text-transform:uppercase}
.ngw-intro{margin:16px 0 0;font:800 clamp(26px,6vw,34px)/1 Handjet,monospace;letter-spacing:.03em;text-transform:uppercase;color:#A7BDBA;
  overflow:hidden;white-space:nowrap;animation:ngw-type .7s steps(18,end) .3s both}
.ngw-crown{display:block;width:84px;height:60px;margin:14px auto 0;image-rendering:pixelated;
  animation:ngw-crown .55s cubic-bezier(.3,1.6,.5,1) 1.25s both,ngw-bob 1.6s ease-in-out 2s infinite}
.ngw-win{display:inline-block;margin:6px 0 0;padding:4px 12px 2px;background:#EBD24A;color:#0B1416;transform:rotate(-3deg);
  font:800 22px/1 Handjet,monospace;letter-spacing:.12em;text-transform:uppercase;animation:ngw-pop .4s cubic-bezier(.3,1.8,.5,1) 1.45s both}
.ngw-name{margin:10px 0 0;font:800 clamp(46px,13vw,84px)/.9 Handjet,monospace;letter-spacing:.01em;color:#FF7DB2;word-break:break-word;
  text-shadow:4px 4px 0 #020707,0 0 24px rgba(245,96,159,.7);animation:ngw-slam .5s cubic-bezier(.2,1.5,.4,1) 1.3s both,ngw-glow 2s ease-in-out 2s infinite}
.ngw-stats{display:flex;justify-content:center;gap:clamp(16px,6vw,40px);margin:20px 0 0;animation:ngw-up .4s ease-out 1.7s both}
.ngw-stat{display:flex;flex-direction:column;align-items:center}
.ngw-num{font:800 clamp(34px,9vw,52px)/1 Handjet,monospace;color:#fff;font-variant-numeric:tabular-nums}
.ngw-num.ngw-done{animation:ngw-pop .35s cubic-bezier(.3,1.8,.5,1) both;color:#EBD24A}
.ngw-lab{margin-top:4px;font:700 15px/1.2 Handjet,monospace;letter-spacing:.1em;text-transform:uppercase;color:#A7BDBA}
.ngw-prize{position:relative;width:min(190px,48vw);margin:22px auto 0;animation:ngw-fly .8s cubic-bezier(.2,1.3,.4,1) 2.3s both}
.ngw-prize img{display:block;width:100%;height:auto;transform:rotate(-4deg);box-shadow:0 0 0 3px #020707,8px 8px 0 3px #EBD24A}
.ngw-stamp{position:absolute;right:-18px;bottom:14px;padding:6px 12px 4px;border:4px solid #63D68F;color:#63D68F;background:rgba(11,20,22,.85);
  font:800 30px/1 Handjet,monospace;letter-spacing:.08em;text-transform:uppercase;transform:rotate(-14deg);
  animation:ngw-stamp .35s cubic-bezier(.3,1.6,.5,1) 3.05s both}
.ngw-line{margin:18px 0 0;font-size:17px;line-height:1.45;font-weight:700;color:#ECF3EF;animation:ngw-up .4s ease-out 2.9s both}
.ngw-go{display:inline-flex;align-items:center;gap:10px;margin-top:20px;padding:13px 20px 11px;border:0;cursor:pointer;background:#F5609F;color:#14080E;
  font:800 24px/1 Handjet,monospace;letter-spacing:.04em;text-transform:uppercase;
  box-shadow:inset -3px -3px 0 0 rgba(0,0,0,.3),inset 3px 3px 0 0 rgba(255,255,255,.3),5px 5px 0 0 #020707;animation:ngw-up .4s ease-out 3.2s both}
.ngw-go:hover{background:#FF7DB2}.ngw-go:active{transform:translate(2px,2px)}
.ngw-go:focus-visible,.ngw-x:focus-visible{outline:3px solid #EBD24A;outline-offset:2px}
.ngw.ngw-out{animation:ngw-fade .25s ease-in reverse both}
@keyframes ngw-fade{from{opacity:0}to{opacity:1}}
@keyframes ngw-spin{to{transform:rotate(360deg)}}
@keyframes ngw-drop{from{opacity:0;transform:translateY(-60px) scale(.85)}to{opacity:1;transform:none}}
@keyframes ngw-shake{0%,100%{transform:none}20%{transform:translate(-6px,2px) rotate(-1deg)}40%{transform:translate(6px,-2px) rotate(1deg)}60%{transform:translate(-4px,1px)}80%{transform:translate(4px,-1px)}}
@keyframes ngw-type{from{max-width:0}to{max-width:100%}}
@keyframes ngw-crown{from{opacity:0;transform:translateY(-120px) rotate(-25deg)}to{opacity:1;transform:none}}
@keyframes ngw-bob{0%,100%{transform:translateY(0) rotate(0)}50%{transform:translateY(-6px) rotate(3deg)}}
@keyframes ngw-pop{from{opacity:0;transform:scale(.3)}to{opacity:1}}
@keyframes ngw-slam{from{opacity:0;transform:scale(3.2)}to{opacity:1;transform:none}}
@keyframes ngw-glow{0%,100%{text-shadow:4px 4px 0 #020707,0 0 18px rgba(245,96,159,.5)}50%{text-shadow:4px 4px 0 #020707,0 0 38px rgba(245,96,159,1)}}
@keyframes ngw-up{from{opacity:0;transform:translateY(16px)}to{opacity:1;transform:none}}
@keyframes ngw-fly{from{opacity:0;transform:translate(60vw,-40px) rotate(200deg) scale(.4)}to{opacity:1;transform:none}}
@keyframes ngw-stamp{from{opacity:0;transform:rotate(-14deg) scale(3)}to{opacity:1;transform:rotate(-14deg)}}
@media (prefers-reduced-motion:reduce){.ngw,.ngw *{animation:none!important}.ngw-intro{max-width:none}}
`;

// A 14x10 pixel crown (1 = gold, 2 = gem, 3 = shade).
const CROWN = ['10000011000001', '11000011000011', '11100111100111', '11111111111111', '11211112111121', '11111111111111',
  '33333333333333', '11111111111111', '11111111111111', '33333333333333'];
function crownSvg() {
  let r = '';
  CROWN.forEach((row, y) => [...row].forEach((c, x) => {
    if (c !== '0') r += `<rect x="${x}" y="${y}" width="1.05" height="1.05" fill="${c === '2' ? '#F5609F' : c === '3' ? '#B98500' : '#EBD24A'}"/>`;
  }));
  return `<svg class="ngw-crown" viewBox="0 0 14 10" aria-hidden="true" shape-rendering="crispEdges">${r}</svg>`;
}

const el = (tag, attrs = {}, text) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text != null) n.textContent = text;
  return n;
};

// Confetti rain, two cannons from the bottom corners, then pixel fireworks every second or so.
function effects(canvas) {
  const ctx = canvas.getContext('2d');
  const colors = ['#F5609F', '#FF7DB2', '#EBD24A', '#63D68F', '#ECF3EF', '#5FC9D6'];
  const pick = () => colors[(Math.random() * colors.length) | 0];
  const rnd = (a, b) => a + Math.random() * (b - a);
  const parts = [];
  let w = 0, h = 0, raf = 0, last = performance.now(), t = 0, nextBoom = 1.4, alive = true;
  const size = () => {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    w = window.innerWidth; h = window.innerHeight;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  const cannon = (x, dir, n) => {
    for (let i = 0; i < n; i++) {
      const a = (-Math.PI / 2) + dir * rnd(0.15, 0.65), sp = rnd(600, 1100);
      parts.push({ k: 'c', x, y: h + 10, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, s: rnd(6, 11), c: pick(), r: rnd(0, 6.28), vr: rnd(-8, 8) });
    }
  };
  const rain = (n) => { for (let i = 0; i < n; i++) parts.push({ k: 'c', x: rnd(0, w), y: rnd(-h * 0.6, -10), vx: rnd(-30, 30), vy: rnd(60, 160), s: rnd(5, 10), c: pick(), r: rnd(0, 6.28), vr: rnd(-6, 6) }); };
  const boom = (x, y) => {
    const c = pick(), c2 = pick(), n = 44;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rnd(-0.05, 0.05), sp = rnd(140, 320);
      parts.push({ k: 's', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, s: 4, c: i % 3 ? c : c2, age: 0, life: rnd(1, 1.6) });
    }
  };
  const step = (now) => {
    if (!alive) return;
    const dt = Math.min(0.05, (now - last) / 1000); last = now; t += dt;
    if (t > nextBoom && parts.length < 700) { boom(rnd(w * 0.12, w * 0.88), rnd(h * 0.1, h * 0.45)); nextBoom = t + rnd(0.7, 1.4); }
    if (t > 3 && parts.filter((p) => p.k === 'c').length < 90) rain(4);
    ctx.clearRect(0, 0, w, h);
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      if (p.k === 'c') {
        p.vx *= 0.985; p.vy = p.vy * 0.985 + 420 * dt; if (p.vy > 170) p.vy = 170;
        p.x += (p.vx + Math.sin(t * 3 + p.r) * 25) * dt; p.y += p.vy * dt; p.r += p.vr * dt;
        if (p.y > h + 20) { parts.splice(i, 1); continue; }
        ctx.globalAlpha = 1; ctx.fillStyle = p.c;
        ctx.fillRect(Math.round(p.x), Math.round(p.y), Math.max(1, Math.round(p.s * Math.abs(Math.cos(p.r)))), Math.round(p.s * 0.7));
      } else {
        p.age += dt; if (p.age > p.life) { parts.splice(i, 1); continue; }
        p.vx *= 0.97; p.vy = p.vy * 0.97 + 160 * dt; p.x += p.vx * dt; p.y += p.vy * dt;
        ctx.globalAlpha = 1 - p.age / p.life; ctx.fillStyle = p.c;
        ctx.fillRect(Math.round(p.x), Math.round(p.y), p.s, p.s);
      }
    }
    raf = requestAnimationFrame(step);
  };
  size();
  window.addEventListener('resize', size);
  rain(60);
  const t1 = setTimeout(() => { cannon(0, 1, 90); cannon(w, -1, 90); }, 1300); // when the name slams in
  raf = requestAnimationFrame(step);
  return () => { alive = false; cancelAnimationFrame(raf); clearTimeout(t1); window.removeEventListener('resize', size); };
}

// 0 -> value, easing out, then a little pop.
function countUp(node, value, lang, delay, reduced) {
  const f = nf(lang);
  if (reduced) { node.textContent = f.format(value); return () => {}; }
  let raf = 0, start = 0;
  const run = (now) => {
    if (!start) start = now;
    const k = Math.min(1, (now - start) / 1400), e = 1 - Math.pow(1 - k, 3);
    node.textContent = f.format(Math.round(value * e));
    if (k < 1) raf = requestAnimationFrame(run); else node.classList.add('ngw-done');
  };
  node.textContent = f.format(0);
  const t = setTimeout(() => { raf = requestAnimationFrame(run); }, delay);
  return () => { clearTimeout(t); cancelAnimationFrame(raf); };
}

let open = null;

// Opens the pop-up (one at a time) and returns a function that closes it.
//   winner: winnerView() output   lang: 'en' | 'fr'   image: the GTA VI cover's URL
//   onStandings: the "See the final standings" button (the pop-up closes first)
export function showWinner({ winner, lang = 'en', image = '', prize = 'GTA VI', onStandings = null } = {}) {
  if (typeof document === 'undefined') return () => {};
  if (open) open();
  if (!document.getElementById('ngw-css')) document.head.appendChild(el('style', { id: 'ngw-css' }, CSS));
  const reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const W = winner || winnerView(null);
  const back = document.activeElement;

  const root = el('div', { class: 'ngw', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'ngw-title' });
  const canvas = el('canvas', { class: 'ngw-fx', 'aria-hidden': 'true' });
  const card = el('div', { class: 'ngw-card' });
  const x = el('button', { class: 'ngw-x', type: 'button', 'aria-label': 'Close' }, '×');
  card.append(x, el('p', { class: 'ngw-tag' }, 'The NumRise contest is over'));
  const stops = [];
  if (W.hasWinner) {
    card.append(el('p', { class: 'ngw-intro' }, 'And the winner is…'));
    card.insertAdjacentHTML('beforeend', crownSvg());
    card.append(el('p', { class: 'ngw-win' }, 'Winner!'));
    card.append(el('h2', { id: 'ngw-title', class: 'ngw-name', translate: 'no' }, W.name));
    const stats = el('div', { class: 'ngw-stats' });
    const stat = (value, label) => {
      const s = el('div', { class: 'ngw-stat' }), n = el('span', { class: 'ngw-num', translate: 'no' });
      s.append(n, el('span', { class: 'ngw-lab' }, label));
      stops.push(countUp(n, value, lang, 1750, reduced));
      return s;
    };
    stats.append(stat(W.score, 'points'));
    if (W.floor) stats.append(stat(W.floor, 'floor reached'));
    card.append(stats);
  } else {
    card.append(el('h2', { id: 'ngw-title', class: 'ngw-name', style: 'font-size:clamp(40px,10vw,64px);color:#EBD24A' }, 'The contest is over'));
  }
  if (image) {
    const p = el('div', { class: 'ngw-prize' });
    p.append(el('img', { src: image, alt: `${prize} cover`, width: '554', height: '554' }));
    if (W.hasWinner) p.append(el('span', { class: 'ngw-stamp' }, 'Won!'));
    card.append(p);
  }
  card.append(el('p', { class: 'ngw-line' }, W.hasWinner ? 'Congratulations, champion! The best climb of the whole contest.' : 'The final standings are on the contest leaderboard.'));
  const go = el('button', { class: 'ngw-go', type: 'button' }, 'See the final standings');
  card.append(go);
  root.append(el('div', { class: 'ngw-rays', 'aria-hidden': 'true' }), canvas, card);

  const overflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';
  document.body.appendChild(root);
  if (!reduced) stops.push(effects(canvas));

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true; open = null;
    stops.forEach((s) => s());
    document.removeEventListener('keydown', onKey, true);
    document.body.style.overflow = overflow;
    root.classList.add('ngw-out');
    setTimeout(() => root.remove(), reduced ? 0 : 250);
    if (back && back.focus) try { back.focus({ preventScroll: true }); } catch (e) { /* gone */ }
  };
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key === 'Tab') { // keep focus inside: two buttons
      const f = [x, go], i = f.indexOf(document.activeElement);
      e.preventDefault(); f[(i + (e.shiftKey ? f.length - 1 : 1)) % f.length].focus();
    }
  };
  x.addEventListener('click', close);
  go.addEventListener('click', () => { close(); if (onStandings) onStandings(); });
  root.addEventListener('click', (e) => { if (e.target === root) close(); });
  document.addEventListener('keydown', onKey, true);
  setTimeout(() => go.focus({ preventScroll: true }), 30);
  open = close;
  return close;
}
