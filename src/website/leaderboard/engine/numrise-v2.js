// NumRise gameplay version 2 (GAME_VER 2 in games/numrise/src/runlog.h), the server-side copy used to replay
// a climb from its recorded inputs. It is a line-by-line port of games/numrise/src/world.c (+ game.h tuning):
// the same operations in the same order. Every float operation of the C code is rounded to float32 here with
// Math.fround, so the results agree bit for bit with the calculator (checked against the game's own simulator
// by test/engine.test.mjs, which replays hundreds of climbs and compares score, floor and the whole tower).
//
// Only what can change the score is ported. Drawing, particles, sounds-that-are-not, camera shake, the ghost,
// medals and every other purely visual thing in world.c are left out on purpose. If world.c changes, this
// file changes with it (and GAME_VER goes up, and a new numrise-vN.js is added: v2 stays for v2 logs).

import { POW07 } from './numrise-powtab.js';

const F = Math.fround;

// ---- tuning (world.c, game.h, common.h) ----
const DT = F(1 / 60);
const G_ACC = 1150, RUN_ACC = 600, AIR_ACC = 480, RUN_MAX = 300, FRICTION = 1400, ICE_ACC = 200, ICE_FRIC = 80;
const JUMP_V0 = 360, JUMP_K = 1, MAX_FALL = 760, SPRING_MUL = F(1.3), SHOES_MUL = F(1.15);
const ROCKET_TIME = F(1.5), ROCKET_V = 600, CLOCK_TIME = 6, CLOCK_SLOW = F(0.4);
const STUN_TIME = F(0.3), STOMP_V = 430, SURGE_TIME = F(2.2), SURGE_MUL = F(2.6), FB_G = 920;
const WALL_BOUNCE = F(0.92);
const FLOOR_H = 40, FLOOR0 = 16, WALL_L = 14, WALL_R = 306, HALF_W = 5, SCREEN_H = 240;
const LAVA_LAG = 90, COMBO_TIME = 3, LEVEL_TIME = 20;
const PRING = 64, MAX_FB = 4;
const PI_F = F(3.14159265);

const PT_NORMAL = 0, PT_CRUMBLE = 1, PT_ICE = 2, PT_SPRING = 3, PT_MOVE = 4, PT_CONVL = 5, PT_CONVR = 6, PT_BLINK = 7;
const IT_NONE = 0, IT_ROCKET = 1, IT_SPRING = 2, IT_WINGS = 3, IT_CLOCK = 4;
const PF_GATE = 1, PF_MILE = 2, PF_SIGN = 4, PF_BIG = 8, PF_GAP = 16, PF_SPIKE = 32;
const EN_BEETLE = 1, EN_SLIME = 2, EN_BOT = 3;

const K_LEFT = 1, K_RIGHT = 2, K_JUMP = 4;

// Per zone: start floor, % crumble, ice, spring, moving, conveyor, blinking; % spikes, % walker, % missing; gravity.
const ZONES = [
  [0, 10, 0, 0, 0, 0, 0, 14, 12, 10, 1.0],
  [50, 22, 0, 0, 0, 0, 0, 12, 14, 10, 1.0],
  [100, 8, 50, 0, 0, 0, 0, 10, 12, 10, 1.0],
  [175, 8, 0, 14, 26, 0, 0, 8, 14, 12, 1.0],
  [250, 8, 0, 0, 16, 28, 0, 12, 12, 12, 1.0],
  [350, 0, 0, 0, 14, 8, 32, 10, 14, 12, 1.0],
  [450, 0, 20, 6, 28, 0, 14, 10, 14, 14, 1.0],
  [575, 16, 0, 8, 28, 0, 10, 10, 14, 14, 0.74],
  [700, 13, 12, 7, 18, 10, 14, 12, 16, 16, 0.9],
].map(([start, crumble, ice, spring, move, conv, blink, spike, enemy, gap, grav]) =>
  ({ start, crumble, ice, spring, move, conv, blink, spike, enemy, gap, grav: F(grav) }));
const ZONE_ENEMY = [EN_BEETLE, EN_BEETLE, EN_SLIME, EN_SLIME, EN_BOT, EN_BOT, EN_SLIME, EN_BOT, EN_BOT];

const zoneOfFloor = (n) => {
  let z = 0;
  for (let i = 1; i < ZONES.length; i++) if (n >= ZONES[i].start) z = i;
  return z;
};

// ---- hashing and maths (common.h, detmath.h) ----
function hash32(x) {
  x = (x ^ (x >>> 16)) >>> 0;
  x = Math.imul(x, 0x7feb352d) >>> 0;
  x = (x ^ (x >>> 15)) >>> 0;
  x = Math.imul(x, 0x846ca68b) >>> 0;
  return (x ^ (x >>> 16)) >>> 0;
}
const challengeSeed = (code) => (hash32((Math.imul(code, 2654435761) + 0x4e554d52) >>> 0) | 1) >>> 0;

const C_INV2PI = F(0.15915494), C_HALF = F(0.5), C_2PI = F(6.2831853), C_HPI = F(1.5707964), C_PI = F(3.1415927);
const S1 = F(2.7557319e-6), S2 = F(-0.0001984127), S3 = F(0.008333333), S4 = F(-0.16666667);
function dsinf(x) {
  const k = Math.floor(F(F(x * C_INV2PI) + C_HALF));
  x = F(x - F(k * C_2PI));
  if (x > C_HPI) x = F(C_PI - x);
  else if (x < -C_HPI) x = F(-C_PI - x);
  const x2 = F(x * x);
  let p = S1;
  p = F(F(x2 * p) + S2);
  p = F(F(x2 * p) + S3);
  p = F(F(x2 * p) + S4);
  p = F(F(x2 * p) + 1);
  return F(x * p);
}
const pow07Floor = (n) => POW07[n < 0 ? 0 : n > 900 ? 900 : n];

const floorTop = (n) => n * FLOOR_H + FLOOR0;
const floorAt = (h) => Math.floor(F(F(h - FLOOR0) / FLOOR_H));
const clampf = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const clampi = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerpf = (a, b, t) => F(a + F(F(b - a) * t));

function scrollSpeed(lv) {
  if (lv <= 0) return 0;
  if (lv <= 12) return F(36 + F(9 * (lv - 1)));
  return F(135 + F(6 * (lv - 12)));
}

const K26 = F(2.6), K17 = F(1.7), K08 = F(0.8), K04 = F(0.4), K07 = F(0.7), K005 = F(0.01), K013 = F(0.13), K008 = F(0.08);
const K115 = F(0.15), K05 = F(0.5), K012 = F(0.12), K025 = F(0.25), K24 = F(2.4), K055 = F(0.55);
const K16 = F(1.6), K09 = F(0.9), K15 = F(1.5), K12 = F(1.2);

class Sim {
  constructor(seed, opts = {}) {
    this.seed = seed >>> 0;
    this.ring = Array.from({ length: PRING }, () => ({ floor: -1 }));
    this.god = !!opts.god;
    this.noScroll = !!opts.noScroll;
    // the climber (P)
    this.P = {
      x: 160, y: floorTop(0), vx: 0, vy: 0, ground: true, floor: 0, fromFloor: 0, plat: 0, coyote: 0, buffer: 0,
      wallT: 0, inv: 0, stun: 0, comboJump: false,
    };
    // the run (R)
    this.R = {
      score: 0, bonus: 0, maxFloor: 0, gems: 0, kicks: 0, closeCalls: 0, comboFloors: 0, comboJumps: 0, bestCombo: 0,
      comboT: 0, fever: false, time: 0, levelT: 0, level: 0, scrolling: false, cam: 0, lava: -40, rocketT: 0, clockT: 0,
      springN: 0, wings: false, nearLava: false, wind: 0, windT: 6, surge: 0, surgeNext: 0, surgeN: 0,
      fb: Array.from({ length: MAX_FB }, () => ({ on: 0, x: 0, y: 0, vy: 0, warn: 0 })), fbNext: 0, fbN: 0,
      stomps: 0, hits: 0,
    };
    this.platAt(0);
  }

  // ---- hashing for the tower ----
  fh(n, salt) {
    return hash32((Math.imul(this.seed, 0x9e3779b1) ^ Math.imul(n, 0x85ebca77) ^ Math.imul(salt, 0xc2b2ae3d)) >>> 0);
  }
  fr(n, salt) { return (this.fh(n, salt) >>> 8) / 16777216; }

  // ---- tower generation ----
  specialFloor(n) { return n === 0 || n % 50 === 0 || n === ZONES[zoneOfFloor(n)].start; }
  gapRaw(n) {
    return n >= 15 && !this.specialFloor(n) && n % 10 !== 0 && this.fh(n, 20) % 100 < ZONES[zoneOfFloor(n)].gap;
  }
  gapFloor(n) { return this.gapRaw(n) && !this.gapRaw(n - 1); }

  gen(p, n) {
    p.floor = n;
    p.x = p.x0 = p.w = p.type = p.item = p.flags = p.itemX = p.gems = p.gemTaken = p.gemX = p.gemDir = 0;
    p.gone = p.itemTaken = p.bigTaken = p.bigX = p.bigH = 0;
    p.amp = p.speed = p.phase = p.crumble = 0;
    p.spkX = p.spkW = p.enemy = p.enDead = p.enPhase = p.enSpeed = 0;
    const z = zoneOfFloor(n), Z = ZONES[z];
    p.type = PT_NORMAL;
    const d = clampf(F(n / 900), 0, 1);
    if (this.specialFloor(n)) {
      p.x0 = WALL_L;
      p.w = WALL_R - WALL_L;
      p.flags = (n === 0 || n === Z.start) ? PF_GATE : PF_MILE;
    } else {
      let w = Math.trunc(F(lerpf(120, 48, pow07Floor(n)) * F(K08 + F(K04 * this.fr(n, 1)))));
      if (n < 6) w += 24;
      w = clampi(w, 40, 170);
      p.w = w;
      const third = (2 * n + (this.fh(n, 2) & 1)) % 3;
      const span = WALL_R - WALL_L - w;
      const lo = F(F(span * third) / 3), hi = F(F(span * (third + 1)) / 3);
      p.x0 = WALL_L + Math.trunc(F(lo + F(this.fr(n, 22) * F(hi - lo))));
      const roll = this.fh(n, 3) % 100;
      let acc = 0;
      const kinds = [PT_CRUMBLE, PT_ICE, PT_SPRING, PT_MOVE, PT_CONVR, PT_BLINK];
      const pct = [Z.crumble, Z.ice, Z.spring, Z.move, Z.conv, Z.blink];
      if (n >= 8) {
        for (let i = 0; i < 6; i++) {
          acc += pct[i];
          if (roll < acc) { p.type = kinds[i]; break; }
        }
      }
      if (p.type === PT_BLINK) p.phase = F(this.fr(n, 6) * K26);
      if (p.type === PT_CONVR && (this.fh(n, 9) & 1)) p.type = PT_CONVL;
      if (p.type === PT_MOVE) {
        const room = F(span * 0.5);
        p.amp = Math.min(F(26 + F(46 * this.fr(n, 4))), room);
        p.x0 = Math.trunc(clampf(p.x0, F(WALL_L + p.amp), F(WALL_R - w - p.amp)));
        p.speed = F(F(F(0.9) + F(F(1.3) * this.fr(n, 5))) + F(d * K08));
        p.phase = F(F(this.fr(n, 6) * 2) * PI_F);
      }
    }
    if (n > 0 && n % 10 === 0) p.flags |= PF_SIGN;
    p.x = p.x0;
    if (this.gapFloor(n)) { p.flags |= PF_GAP; p.gone = 1; }
    const plain = !(p.flags & (PF_GATE | PF_GAP)) && p.type !== PT_BLINK && p.type !== PT_SPRING &&
      p.type !== PT_CONVL && p.type !== PT_CONVR;
    if (plain && n >= 12 && !(p.flags & PF_MILE) && this.fh(n, 23) % 100 < Z.spike && p.w >= 48) {
      p.flags |= PF_SPIKE;
      p.spkW = 16 * clampi(Math.trunc(F(F(p.w * K04) / 16)), 1, 3);
      const side = this.fh(n, 24) % 3;
      p.spkX = side === 0 ? 0 : side === 1 ? p.w - p.spkW : Math.trunc((p.w - p.spkW) / 2);
    } else if (plain && n >= 12 && this.fh(n, 25) % 100 < Z.enemy && p.w >= 52) {
      p.enemy = ZONE_ENEMY[z];
      const span = p.w - 14;
      p.enSpeed = F(F(F(26 + F(22 * this.fr(n, 26))) + F(3 * z)) / F(2 * span));
      p.enPhase = this.fr(n, 27);
    }
    if (n >= 12 && !(p.flags & (PF_GATE | PF_GAP | PF_SPIKE)) && p.type !== PT_BLINK && this.fh(n, 7) % 29 === 0) {
      const r = this.fh(n, 8) % 100;
      p.item = r < 18 ? IT_ROCKET : r < 48 ? IT_SPRING : r < 70 ? IT_WINGS : IT_CLOCK;
      p.itemX = Math.trunc(p.w / 2);
      if (p.flags & PF_MILE) p.itemX = 40 + Math.trunc(F(this.fr(n, 10) * (p.w - 80)));
    }
    if (n > 2 && this.fh(n, 11) % 100 < 36) {
      p.gems = 3 + this.fh(n, 12) % 3;
      p.gemDir = (this.fh(n, 13) & 1) ? 1 : -1;
      p.gemX = p.x0 + Math.trunc(p.w / 2);
    }
    if (n > 15 && this.fh(n, 14) % 100 < 6) {
      p.flags |= PF_BIG;
      p.bigX = WALL_L + 24 + Math.trunc(F(this.fr(n, 15) * (WALL_R - WALL_L - 48)));
      p.bigH = 58 + Math.trunc(F(this.fr(n, 16) * 34));
    }
  }

  platAt(n) {
    const p = this.ring[n & (PRING - 1)];
    if (p.floor !== n) this.gen(p, n);
    return p;
  }

  platSolid(p) {
    if (p.gone) return false;
    if (p.type === PT_BLINK) return F(F(this.R.time + p.phase) % K26) < K17;
    return true;
  }

  enemyX(p) {
    const t = F(p.enPhase + F(this.R.time * p.enSpeed));
    const f = F(t - Math.floor(t));
    const k = f < 0.5 ? F(f * 2) : F(2 - F(f * 2));
    return F(F(p.x + 7) + F(F(p.w - 14) * k));
  }

  gemPos(p, i) {
    const n = p.gems;
    const t = n > 1 ? F(i / (n - 1)) : 0.5;
    const x = clampf(F(p.gemX + p.gemDir * i * 14), WALL_L + 8, WALL_R - 8);
    const h = F(F(floorTop(p.floor) + 22) + F(26 * dsinf(F(t * PI_F))));
    return [x, h];
  }

  // ---- scoring ----
  endCombo() {
    const R = this.R;
    if (R.comboJumps >= 2) {
      const pts = R.comboFloors * R.comboFloors;
      R.score += pts;
      R.bonus += pts;
      if (R.comboFloors > R.bestCombo) R.bestCombo = R.comboFloors;
    }
    R.comboJumps = 0;
    R.comboFloors = 0;
    R.comboT = 0;
    R.fever = false;
  }

  reachFloor(n) {
    const R = this.R;
    if (n <= R.maxFloor) return;
    R.score += 10 * (n - R.maxFloor);
    R.maxFloor = n;
  }

  // ---- the climber ----
  doJump(mul) {
    const P = this.P, R = this.R;
    let v = F(F(JUMP_V0 + F(JUMP_K * Math.abs(P.vx))) * mul);
    if (R.springN > 0) { v = F(v * SHOES_MUL); R.springN--; }
    P.vy = v;
    P.ground = false;
    P.coyote = 0;
    P.buffer = 0;
    P.fromFloor = P.floor;
    P.plat = -1;
    P.comboJump = true;
  }

  wallKick() {
    const P = this.P;
    const v = F(330 + F(K055 * Math.abs(P.vx)));
    if (P.vy < v) P.vy = v;
    P.wallT = 0;
    P.buffer = 0;
    this.R.kicks++;
  }

  wallHit(side) {
    const P = this.P;
    if (Math.abs(P.vx) > 60) {
      P.vx = F(-P.vx * WALL_BOUNCE);
      if (!P.ground) {
        P.wallT = K115;
        if (P.buffer > 0 && Math.abs(P.vx) > 140) this.wallKick();
      }
    } else {
      P.vx = 0;
    }
  }

  land(p, n) {
    const P = this.P, R = this.R;
    P.y = floorTop(n);
    P.vy = 0;
    P.ground = true;
    P.plat = n & (PRING - 1);
    P.floor = n;
    if (P.comboJump) {
      const delta = n - P.fromFloor;
      if (delta >= 2) {
        R.comboJumps++;
        R.comboFloors += delta;
        R.comboT = COMBO_TIME;
        if (!R.fever && R.comboFloors >= 25) R.fever = true;
      } else if (R.comboJumps > 0) {
        this.endCombo();
      }
      P.comboJump = false;
    }
    this.reachFloor(n);
    if (p.type === PT_CRUMBLE && p.crumble <= 0) p.crumble = F(0.45);
    if (p.type === PT_SPRING) this.doJump(SPRING_MUL);
  }

  hurt(away) {
    const P = this.P, R = this.R;
    if (P.stun > 0 || P.inv > 0 || R.rocketT > 0) return;
    P.ground = false;
    P.plat = -1;
    P.vy = 300;
    P.vx = F(away * 110);
    P.stun = STUN_TIME;
    P.buffer = 0;
    P.coyote = 0;
    P.fromFloor = P.floor;
    P.comboJump = true;
    R.hits++;
  }

  walkers(oy) {
    const P = this.P, R = this.R;
    const f0 = Math.max(floorAt(P.y) - 1, 0), f1 = floorAt(P.y) + 1;
    for (let n = f0; n <= f1; n++) {
      const p = this.platAt(n);
      if (!p.enemy || p.enDead || p.gone) continue;
      const ex = this.enemyX(p), top = floorTop(n);
      if (Math.abs(F(ex - P.x)) > 7 + HALF_W) continue;
      if (P.vy <= 0 && oy >= F(top + 6) && P.y <= F(top + 13)) {
        p.enDead = 1;
        P.vy = STOMP_V;
        P.ground = false;
        P.plat = -1;
        R.stomps++;
        R.score += 100;
        return true;
      }
      if (P.y < F(top + 11) && F(P.y + 22) > top) this.hurt(P.x < ex ? -1 : 1);
    }
    return false;
  }

  onSpikes(p) {
    if (!(p.flags & PF_SPIKE)) return false;
    const P = this.P;
    const a = F(F(p.x + p.spkX) + 2), b = F(F(p.x + (p.spkX + p.spkW)) - 2);
    return F(P.x + HALF_W - 2) > a && F(P.x - HALF_W + 2) < b;
  }

  takeItem(p) {
    const R = this.R;
    p.itemTaken = 1;
    R.score += 50;
    if (p.item === IT_ROCKET) R.rocketT = ROCKET_TIME;
    else if (p.item === IT_SPRING) R.springN = 5;
    else if (p.item === IT_WINGS) R.wings = true;
    else if (p.item === IT_CLOCK) R.clockT = CLOCK_TIME;
  }

  collect() {
    const P = this.P, R = this.R;
    const f0 = floorAt(P.y) - 2, f1 = floorAt(P.y) + 2;
    const cy = F(P.y + 11);
    for (let n = Math.max(f0, 0); n <= f1; n++) {
      const p = this.platAt(n);
      for (let i = 0; i < p.gems; i++) {
        if ((p.gemTaken >> i) & 1) continue;
        const [gx, gh] = this.gemPos(p, i);
        if (Math.abs(F(gx - P.x)) < 10 && Math.abs(F(gh - cy)) < 15) {
          p.gemTaken |= 1 << i;
          R.gems++;
          R.score += R.fever ? 50 : 25;
        }
      }
      if ((p.flags & PF_BIG) && !p.bigTaken) {
        const bh = F(floorTop(n) + p.bigH);
        if (Math.abs(F(p.bigX - P.x)) < 12 && Math.abs(F(bh - cy)) < 16) {
          p.bigTaken = 1;
          R.gems += 5;
          R.score += R.fever ? 500 : 250;
        }
      }
      if (p.item && !p.itemTaken) {
        const ix = F(p.x + p.itemX), ih = floorTop(n) + 16;
        if (Math.abs(F(ix - P.x)) < 13 && Math.abs(F(ih - cy)) < 18) this.takeItem(p);
      }
    }
  }

  updatePlatforms() {
    const P = this.P, R = this.R;
    const f0 = Math.max(floorAt(R.cam) - 2, 0), f1 = floorAt(F(R.cam + SCREEN_H)) + 3;
    for (let n = f0; n <= f1; n++) {
      const p = this.platAt(n);
      if (p.type === PT_MOVE) {
        const nx = F(F(p.x0) + F(p.amp * dsinf(F(p.phase + F(R.time * p.speed)))));
        if (P.ground && P.plat === (n & (PRING - 1))) P.x = F(P.x + F(nx - p.x));
        p.x = nx;
      }
      if (p.crumble > 0 && !p.gone) {
        p.crumble = F(p.crumble - DT);
        if (p.crumble <= 0) p.gone = 1;
      }
    }
  }

  playerTick(held, pressed) {
    const P = this.P, R = this.R, ring = this.ring;
    const Z = ZONES[zoneOfFloor(Math.max(P.floor, floorAt(P.y)))];
    let dir = ((held & K_RIGHT) ? 1 : 0) - ((held & K_LEFT) ? 1 : 0);
    let jp = (pressed & K_JUMP) !== 0;
    if (P.stun > 0) { P.stun = F(P.stun - DT); dir = 0; jp = false; }
    const on = (P.ground && P.plat >= 0) ? ring[P.plat] : null;
    const ice = !!on && on.type === PT_ICE;

    const acc = P.ground ? (ice ? ICE_ACC : RUN_ACC) : AIR_ACC;
    if (dir) {
      if (dir * P.vx < 0) P.vx = F(P.vx + F(F(F(dir * acc) * DT) * (ice ? 1 : K24)));
      else P.vx = F(P.vx + F(F(dir * acc) * DT));
    } else if (P.ground) {
      const f = F((ice ? ICE_FRIC : FRICTION) * DT);
      P.vx = P.vx > 0 ? Math.max(0, F(P.vx - f)) : Math.min(0, F(P.vx + f));
    }
    P.vx = clampf(P.vx, -RUN_MAX, RUN_MAX);
    let push = R.wind;
    if (on && on.type === PT_CONVR) push = F(push + 80);
    if (on && on.type === PT_CONVL) push = F(push - 80);
    P.x = F(P.x + F(F(P.vx + push) * DT));
    if (P.x < WALL_L + HALF_W) { P.x = WALL_L + HALF_W; this.wallHit(-1); }
    if (P.x > WALL_R - HALF_W) { P.x = WALL_R - HALF_W; this.wallHit(1); }

    if (jp) P.buffer = K013;
    else if (P.buffer > 0) P.buffer = F(P.buffer - DT);
    if (P.wallT > 0) {
      P.wallT = F(P.wallT - DT);
      if (jp && !P.ground && Math.abs(P.vx) > 140) this.wallKick();
    }

    if (P.ground) {
      const off = !on || !this.platSolid(on) || F(P.x + HALF_W) < F(on.x + 1) || F(P.x - HALF_W) > F(F(on.x + on.w) - 1);
      if (off) {
        P.ground = false;
        P.coyote = K008;
        P.fromFloor = P.floor;
        P.comboJump = true;
        P.plat = -1;
      }
    } else if (P.coyote > 0) {
      P.coyote = F(P.coyote - DT);
    }
    if (P.buffer > 0 && (P.ground || P.coyote > 0) && R.rocketT <= 0) this.doJump(1);

    if (R.rocketT > 0) {
      R.rocketT = F(R.rocketT - DT);
      P.vy = ROCKET_V;
      P.ground = false;
      P.comboJump = false;
      if (R.rocketT <= 0) P.vy = 360;
    } else if (!P.ground) {
      P.vy = F(P.vy - F(F(G_ACC * Z.grav) * DT));
      if (P.vy < -MAX_FALL) P.vy = -MAX_FALL;
    }
    if (!P.ground) {
      const oy = P.y;
      P.y = F(P.y + F(P.vy * DT));
      const stomped = this.walkers(oy);
      if (P.vy <= 0 && R.rocketT <= 0 && !stomped) {
        for (let n = floorAt(oy); n >= Math.max(floorAt(P.y), 0); n--) {
          const p = this.platAt(n);
          const top = floorTop(n);
          if (oy >= F(top - K005) && P.y <= top && this.platSolid(p) && F(P.x + HALF_W) > F(p.x + 2) &&
              F(P.x - HALF_W) < F(F(p.x + p.w) - 2)) {
            this.land(p, n);
            break;
          }
        }
      }
    }
    if (P.ground) {
      const s = ring[P.plat];
      if (this.onSpikes(s)) this.hurt(P.x < F(F(s.x + s.spkX) + F(s.spkW * K05)) ? -1 : 1);
      else this.walkers(P.y);
    }
    if (P.inv > 0) P.inv = F(P.inv - DT);
    if (P.ground) P.fromFloor = P.floor;
    this.collect();
  }

  cameraTick() {
    const P = this.P, R = this.R;
    let target = F(floorTop(P.floor) - 90);
    if (F(P.y - target) > 172) target = F(P.y - 172);
    if (F(P.y - target) < 56) target = F(P.y - 56);
    if (target < 0) target = 0;
    R.cam = F(R.cam + F(F(target - R.cam) * (R.rocketT > 0 ? K025 : K012)));
    if (!R.scrolling) {
      if (!this.noScroll && (R.maxFloor >= 3 || R.time > F(2.5))) {
        R.scrolling = true;
        R.level = 1;
        R.levelT = 0;
        R.surgeNext = 16;
        R.fbNext = 3;
      }
      return;
    }
    R.levelT = F(R.levelT + DT);
    if (R.levelT >= LEVEL_TIME) { R.levelT = F(R.levelT - LEVEL_TIME); R.level++; }
    if (R.surge > 0) {
      R.surge = F(R.surge - DT);
      if (R.surge <= 0) R.surgeNext = F(13 + F(12 * this.fr(R.surgeN, 90)));
    } else {
      R.surgeNext = F(R.surgeNext - DT);
      if (R.surgeNext <= 0) { R.surge = SURGE_TIME; R.surgeN++; }
    }
    let v = scrollSpeed(R.level);
    if (R.surge > 0) v = F(v * SURGE_MUL);
    if (R.clockT > 0) v = F(v * CLOCK_SLOW);
    R.lava = F(R.lava + F(v * DT));
    if (R.lava < F(R.cam - LAVA_LAG)) R.lava = F(R.cam - LAVA_LAG);
  }

  fireballsTick() {
    const P = this.P, R = this.R;
    if (!R.scrolling) return;
    if (R.level >= 3) {
      R.fbNext = F(R.fbNext - DT);
      if (R.fbNext <= 0) {
        const gap = F(6 - F(K04 * (R.level - 3)));
        R.fbNext = F(Math.max(gap, K16) + F(K15 * this.fr(R.fbN, 30)));
        for (let i = 0; i < MAX_FB; i++) {
          const f = R.fb[i];
          if (f.on) continue;
          f.on = 1;
          f.x = F(WALL_L + 16 + F(this.fr(R.fbN, 31) * (WALL_R - WALL_L - 32)));
          f.y = R.lava;
          f.warn = K09;
          const h = F(130 + F(130 * this.fr(R.fbN, 32)));
          f.vy = F(Math.sqrt(F(F(2 * FB_G) * h)));
          break;
        }
        R.fbN++;
      }
    }
    for (let i = 0; i < MAX_FB; i++) {
      const f = R.fb[i];
      if (!f.on) continue;
      if (f.warn > 0) { f.warn = F(f.warn - DT); f.y = R.lava; continue; }
      f.y = F(f.y + F(f.vy * DT));
      f.vy = F(f.vy - F(FB_G * DT));
      if (f.vy < 0 && f.y < F(R.lava - 12)) { f.on = 0; continue; }
      if (Math.abs(F(f.x - P.x)) < 9 && f.y > F(P.y - 6) && f.y < F(P.y + 26) && P.stun <= 0 && P.inv <= 0) {
        this.hurt(P.x < f.x ? -1 : 1);
        f.on = 0;
      }
    }
  }

  lavaTick() {
    const P = this.P, R = this.R;
    const d = F(P.y - R.lava);
    if (R.scrolling && d < 16) R.nearLava = true;
    if (R.nearLava && d > 110 && P.ground) {
      R.nearLava = false;
      R.closeCalls++;
      R.score += 100;
    }
    if (d < 0 && R.rocketT <= 0 && P.inv <= 0 && !this.god) {
      if (R.wings) {
        R.wings = false;
        P.vy = 900;
        P.y = F(R.lava + 2);
        P.ground = false;
        P.comboJump = false;
        P.inv = K12;
        R.nearLava = false;
      }
    }
  }

  // Only the gusts of wind are gameplay; snow, petals, lightning and embers are not.
  ambience() {
    const R = this.R;
    const z = zoneOfFloor(floorAt(F(R.cam + SCREEN_H / 2)));
    if (z === 4 || z === 8) {
      R.windT = F(R.windT - DT);
      if (R.windT <= 0) {
        if (R.wind === 0) {
          R.wind = (this.fh(Math.trunc(R.time), 77) & 1) ? 95 : -95;
          if (z === 8) R.wind = F(R.wind * K07);
          R.windT = 3;
        } else {
          R.wind = 0;
          R.windT = F(7 + F(this.fr(Math.trunc(R.time), 78) * 5));
        }
      }
    } else {
      R.wind = 0;
    }
  }

  // One 1/60 s tick. Returns false when the climber died on it.
  tick(held, pressed) {
    const P = this.P, R = this.R;
    R.time = F(R.time + DT);
    if (R.clockT > 0) R.clockT = F(R.clockT - DT);
    if (R.comboJumps > 0 && R.rocketT <= 0) {
      R.comboT = F(R.comboT - DT);
      if (R.comboT <= 0) this.endCombo();
    }
    this.updatePlatforms();
    this.playerTick(held, pressed);
    this.cameraTick();
    this.fireballsTick();
    this.ambience();
    this.lavaTick();
    return this.god || P.y >= R.lava || R.rocketT > 0 || P.inv > 0;
  }
}

// tokens: [{ held (bit 0 left, 1 right, 2 jump), edge (jump pressed on the first tick), run }]
// -> { score, floor, diedAtTick (1-based, 0: still alive after `ticks`), gems, stomps, hits, closeCalls, bestCombo, time }
function replay({ seed, tokens, ticks, god = false, noScroll = false }) {
  const sim = new Sim(seed, { god, noScroll });
  let n = 0, died = 0;
  outer: for (const t of tokens) {
    const held = (t.held & 1 ? K_LEFT : 0) | (t.held & 2 ? K_RIGHT : 0) | (t.held & 4 ? K_JUMP : 0);
    for (let i = 0; i < t.run; i++) {
      n++;
      if (n > ticks) break outer;
      if (!sim.tick(held, i === 0 && t.edge ? K_JUMP : 0)) { died = n; break outer; }
    }
  }
  const R = sim.R;
  return {
    score: R.score, floor: R.maxFloor, diedAtTick: died, gems: R.gems, stomps: R.stomps, hits: R.hits,
    closeCalls: R.closeCalls, bestCombo: R.bestCombo, time: R.time,
  };
}

export const engine = { format: 'numrise', ver: 2, challengeSeed, replay };
// For the tests: the tower and the simulation itself.
export { Sim, ZONES, challengeSeed, dsinf, hash32 };
