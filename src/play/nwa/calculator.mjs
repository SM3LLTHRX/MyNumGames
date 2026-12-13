// The calculator host around cpu.wasm: memory at start, the file system, system calls, the firmware's text
// drawing and the clock a NumWorks third-party app (.nwa) sees. Written from tools/nwa-browser/SPEC.md.
// Plain ES module, no DOM: runs in the player's worker and in Node (tests, parity.mjs).

export const W = 320;
export const H = 240;
export const STORAGE = 0x24001000;
export const STORAGE_SIZE = 43008;
export const CPU_HZ = 216000000;

const CHUNK = CPU_HZ / 1000;            // instructions per calculator millisecond, at the calculator's full speed
export const FULL_SPEED = CHUNK;
const FLASH_BASE = 0x90000000, FLASH_SIZE = 0x800000;
const SRAM_BASE = 0x24000000, SRAM_SIZE = 0x40000;
const APP_START = 0x90200000, APP_END = 0x903F0000;
const EXT_RAM_LENGTH = 153676;
const EXT_RAM_END = 0x24037000;
export const EXT_RAM_START = EXT_RAM_END - EXT_RAM_LENGTH;
const TRAMPOLINE = 0x90010400;
const HOOK_DRAW_STRING = 0x90010800;
const HOOK_EXIT = 0x90010900;
const STACK_TOP = 0x2403F000;
const FS_MAGIC = 0xEE0BDDBA;
const P = STORAGE + 8 + STORAGE_SIZE;   // what follows the record area
const CACHE_CRC = P + 136, CACHE_ADDR = P + 140;
const VBLANK_MS = 1000 / 60;
const DEBT_MAX_MS = 2 * VBLANK_MS;      // how much lost processor time the next waits may absorb

export class CalculatorError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CalculatorError';
  }
}

// ---------------------------------------------------------------- checksums

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i << 24;
    for (let k = 0; k < 8; k++) c = c & 0x80000000 ? (c << 1) ^ 0x04C11DB7 : c << 1;
    t[i] = c >>> 0;
  }
  return t;
})();

const crcByte = (crc, b) => ((crc << 8) ^ CRC_TABLE[((crc >>> 24) ^ b) & 0xFF]) >>> 0;

/** Epsilon's CRC-32: MSB first, no reflection, no final XOR, bytes fed as little-endian 32-bit words. */
export function epsilonCrc32(bytes) {
  const n = bytes.length;
  if (n === 0) return 0;
  let crc = 0xFFFFFFFF;
  const whole = n - (n % 4);
  let i = 0;
  for (; i < whole; i += 4) {
    crc = crcByte(crc, bytes[i + 3]);
    crc = crcByte(crc, bytes[i + 2]);
    crc = crcByte(crc, bytes[i + 1]);
    crc = crcByte(crc, bytes[i]);
  }
  for (; i < n; i++) crc = crcByte(crc, bytes[i]);
  return crc >>> 0;
}

const utf8 = new TextEncoder();

/** The checksum the file system keys a record by: CRCs of its base name and of its extension. */
export function recordCrc(fullName) {
  const dot = fullName.lastIndexOf('.');
  const base = dot < 0 ? '' : fullName.slice(0, dot);
  const extension = dot < 0 ? fullName : fullName.slice(dot + 1);
  const pair = new Uint8Array(8);
  const view = new DataView(pair.buffer);
  view.setUint32(0, epsilonCrc32(utf8.encode(base)), true);
  view.setUint32(4, epsilonCrc32(utf8.encode(extension)), true);
  return epsilonCrc32(pair);
}

/** Links a .nwa for the calculator's memory map, with nwa-link.js's linkNwa. */
export function link(linkNwa, nwa) {
  return linkNwa(nwa, {
    flashStart: APP_START,
    flashLength: APP_END - APP_START,
    ramStart: EXT_RAM_START,
    ramLength: EXT_RAM_LENGTH,
    trampolineStart: TRAMPOLINE,
  });
}

const hex = (v) => '0x' + (v >>> 0).toString(16);
const latin1 = new TextDecoder('latin1');
const utf8Decoder = new TextDecoder('utf-8');
const NO_GLYPHS = { large: { w: 10, h: 18, glyphs: [] }, small: { w: 7, h: 14, glyphs: [] } };

// ---------------------------------------------------------------- the calculator

export class Calculator {
  constructor(cpuExports, image, { mode = 'emu', glyphs = null, records = [], seed = 0x2545F491 } = {}) {
    this.cpu = cpuExports;
    this.mode = mode;
    this.glyphs = glyphs;
    this.screen = new Uint16Array(W * H);
    this.nowMs = 0;
    this.sleptMs = 0;
    this.exited = false;
    this.fault = null;
    this.frames = 0;
    this.deadline = Infinity;
    this.chunkLeft = 0;
    // A computer too slow for 216 million instructions a second gets a slower calculator processor instead of a slower
    // clock: `speed` instructions per calculator millisecond (pacing.mjs sets it; never above FULL_SPEED). The time the
    // processor loses that way is a debt, paid back by shortening the game's own waits (vblank, sleeps): a game that
    // waits between frames keeps its frame rate as long as the computer can do the work at all.
    this.speed = CHUNK;
    this.chunkSize = CHUNK;
    this.debt = 0;
    this.dirty = false;
    this.locks = 0;
    this.unhandled = new Set();
    this.keyboard = null;
    this.random = (seed >>> 0) || 1;
    this.keys = 0n;
    this.keysLo = 0;
    this.keysHi = 0;

    if (typeof cpuExports._initialize === 'function') cpuExports._initialize();
    cpuExports.cpu_reset();
    this.flashPtr = cpuExports.cpu_flash();
    this.sramPtr = cpuExports.cpu_sram();
    this.regsPtr = cpuExports.cpu_regs();
    this.views();

    this.u8.fill(0xFF, this.flashPtr, this.flashPtr + FLASH_SIZE);
    this.u8.fill(0, this.sramPtr, this.sramPtr + SRAM_SIZE);
    const img = image instanceof Uint8Array ? image : new Uint8Array(image);
    this.u8.set(img, this.at(APP_START, img.length));
    const entry = (APP_START + new DataView(img.buffer, img.byteOffset, img.byteLength).getUint32(20, true)) >>> 0;

    // userland header
    const header = 0x90020000;
    this.w32(header, 0xDEC0EDFE);
    this.u8.set([0x32, 0x35, 0x2E, 0x32, 0x2E, 0x32, 0, 0], this.at(header + 4, 8));  // "25.2.2\0\0"
    [STORAGE, STORAGE_SIZE, APP_START, APP_END, EXT_RAM_START, EXT_RAM_END, APP_END, 0x903F0400, 0xDEC0EDFE]
      .forEach((v, i) => this.w32(header + 12 + 4 * i, v));
    // what the firmware leaves at the start of SRAM
    [0xEFEEDBBA, 0x90000000, 0x90020000, 0xEFEEDBBA].forEach((v, i) => this.w32(SRAM_BASE + 4 * i, v));
    // file system object
    this.w32(STORAGE, FS_MAGIC);
    this.w32(STORAGE + 4 + STORAGE_SIZE, FS_MAGIC);
    this.w32(P, 0x24000F00);
    this.u8.fill(0, this.at(P + 4, 128), this.at(P + 4, 128) + 128);
    this.w32(P + 132, STORAGE_SIZE);
    this.w32(CACHE_CRC, 0);
    this.w32(CACHE_ADDR, 0);
    // trampoline: every firmware function goes to the host's range
    this.w32(TRAMPOLINE, HOOK_DRAW_STRING | 1);
    for (const base of [HOOK_DRAW_STRING, HOOK_EXIT]) for (let k = 0; k < 8; k++) this.dv.setUint16(this.at(base + 2 * k, 2), 0x4770, true);

    this.regs[13] = STACK_TOP;
    this.regs[14] = (HOOK_EXIT | 1) >>> 0;
    this.regs[15] = (entry & ~1) >>> 0;

    this.setRecords(records);
  }

  /** (Re)creates the typed views on the wasm memory (needed again only if it ever grew). */
  views() {
    const buffer = this.cpu.memory.buffer;
    this.u8 = new Uint8Array(buffer);
    this.dv = new DataView(buffer);
    this.regs = new Uint32Array(buffer, this.regsPtr, 16);
  }

  /** Offset in the wasm memory of len bytes at calculator address a; throws if they aren't wholly in SRAM or flash. */
  at(a, len) {
    a >>>= 0;
    if (a >= SRAM_BASE && a + len <= SRAM_BASE + SRAM_SIZE) return this.sramPtr + (a - SRAM_BASE);
    if (a >= FLASH_BASE && a + len <= FLASH_BASE + FLASH_SIZE) return this.flashPtr + (a - FLASH_BASE);
    throw new CalculatorError(`invalid memory access at ${hex(a)} (${len} bytes)`);
  }

  w32(a, v) { this.dv.setUint32(this.at(a, 4), v >>> 0, true); }
  r32(a) { return this.dv.getUint32(this.at(a, 4), true); }
  bytes(a, len) { const o = this.at(a, len); return this.u8.subarray(o, o + len); }

  setKeys(mask) {
    const m = BigInt(mask) & 0xFFFFFFFFFFFFFFFFn;
    this.keys = m;
    this.keysLo = Number(m & 0xFFFFFFFFn);
    this.keysHi = Number(m >> 32n);
  }

  readKeyboard() {
    if (this.keyboard) this.setKeys(this.keyboard(this.nowMs));
  }

  // ---------------------------------------------------------------- records

  setRecords(records, cached = null) {
    const area = new Uint8Array(STORAGE_SIZE);
    const view = new DataView(area.buffer);
    let offset = 0, cacheAddr = 0, cacheCrc = 0;
    for (const [name, content] of records) {
      const nameBytes = utf8.encode(name);
      const size = 2 + nameBytes.length + 1 + content.length;
      if (offset + size > STORAGE_SIZE) throw new CalculatorError(`records don't fit in the ${STORAGE_SIZE}-byte storage`);
      view.setUint16(offset, size, true);
      area.set(nameBytes, offset + 2);
      area[offset + 2 + nameBytes.length] = 0;
      area.set(content, offset + 3 + nameBytes.length);
      if (cached !== null && name === cached) {
        cacheCrc = recordCrc(cached);
        cacheAddr = STORAGE + 4 + offset;
      }
      offset += size;
    }
    this.u8.set(area, this.at(STORAGE + 4, STORAGE_SIZE));
    this.w32(CACHE_CRC, cacheCrc);
    this.w32(CACHE_ADDR, cacheAddr);
  }

  records() {
    const area = this.storageBytes();
    const view = new DataView(area.buffer);
    const out = [];
    for (let offset = 0; offset + 2 <= STORAGE_SIZE;) {
      const size = view.getUint16(offset, true);
      if (size === 0 || offset + size > STORAGE_SIZE) break;
      const end = offset + size;
      let zero = -1;
      for (let i = offset + 2; i < end; i++) if (area[i] === 0) { zero = i; break; }
      if (zero < 0) break;
      out.push([latin1.decode(area.subarray(offset + 2, zero)), area.slice(zero + 1, end)]);
      offset = end;
    }
    return out;
  }

  storageBytes() {
    return this.bytes(STORAGE + 4, STORAGE_SIZE).slice();
  }

  // ---------------------------------------------------------------- running

  stop(message) {
    this.fault = message;
    this.exited = true;
    return false;
  }

  tick() {
    if (this.exited) return false;
    if (this.u8.byteLength === 0) this.views();
    const cpu = this.cpu, regs = this.regs;
    if (this.chunkLeft <= 0) this.chunkLeft = this.chunkSize = this.speed;
    while (this.chunkLeft > 0) {
      const before = cpu.cpu_steps();
      const result = cpu.cpu_run(this.chunkLeft);
      this.chunkLeft -= cpu.cpu_steps() - before;
      if (result === 1) {
        const n = cpu.cpu_svc();
        try {
          this.systemCall(n);
        } catch (e) {
          if (e instanceof CalculatorError) return this.stop(`system call ${n}: ${e.message}`);
          throw e;
        }
      } else if (result === 2) {
        const pc = regs[15];
        if (pc === HOOK_DRAW_STRING) {
          try {
            this.drawString();
          } catch (e) {
            if (e instanceof CalculatorError) return this.stop(`draw string: ${e.message}`);
            throw e;
          }
          regs[15] = (regs[14] & ~1) >>> 0;
        } else if (pc === HOOK_EXIT) {
          this.exited = true;
          return false;
        } else {
          return this.stop(`jump into the firmware at ${hex(pc)}`);
        }
      } else if (result === 3) {
        return this.stop(`CPU fault ${cpu.cpu_fault()} at pc ${hex(cpu.cpu_fault_pc())} (address ${hex(cpu.cpu_fault_addr())})`);
      }
      if (this.exited) return false;
      if (this.nowMs >= this.deadline && this.chunkLeft > 0) return true;
    }
    this.nowMs += 1;
    if (this.chunkSize < CHUNK) this.debt = Math.min(DEBT_MAX_MS, this.debt + 1 - this.chunkSize / CHUNK);
    return true;
  }

  /** The game waits `ms`: calculator time passes, less what the slowed-down processor still owes. */
  sleep(ms) {
    if (this.debt > 0) {
      const paid = Math.min(this.debt, ms);
      this.debt -= paid;
      ms -= paid;
    }
    this.nowMs += ms;
    this.sleptMs += ms;
  }

  systemCall(n) {
    const regs = this.regs;
    const r0 = regs[0], r1 = regs[1], r2 = regs[2];
    switch (n) {
      case 18: case 19: case 20: this.rect(n, r0, r1, r2); break;
      case 21: {
        if (this.mode === 'live') {
          // The next 60 Hz boundary. A game that has just come back from one is a rounding error away from it (often
          // just before it): that still means the next one, not a wait of a billionth of a millisecond.
          const wait = VBLANK_MS - (this.nowMs % VBLANK_MS);
          this.sleep(wait < 1e-6 ? wait + VBLANK_MS : wait);
        }
        this.frames += 1;
        regs[0] = 1;
        break;
      }
      case 33: case 34:
        this.readKeyboard();
        regs[0] = this.keysLo;
        regs[1] = this.keysHi;
        break;
      case 48: {
        const m = Math.floor(this.nowMs);
        regs[0] = m % 4294967296;
        regs[1] = Math.floor(m / 4294967296);
        break;
      }
      case 49: this.sleep(r0); break;
      case 50: this.sleep(r0 / 1000); break;
      case 45: {
        let x = this.random;
        x = (x ^ (x << 13)) >>> 0;
        x = (x ^ (x >>> 17)) >>> 0;
        x = (x ^ (x << 5)) >>> 0;
        this.random = x;
        regs[0] = x;
        break;
      }
      case 23: {
        this.readKeyboard();
        const lo = this.keysLo, hi = this.keysHi;
        regs[0] = lo ? 31 - Math.clz32(lo & -lo) : hi ? 63 - Math.clz32(hi & -hi) : 216;
        this.nowMs += 10;
        break;
      }
      case 1: regs[0] = 128; break;
      case 2: break;
      case 3: case 52: regs[0] = 0; break;
      case 4: regs[0] = 3; break;
      case 30: {
        let base, size;
        if (r0 < 8) { base = FLASH_BASE + r0 * 0x1000; size = 0x1000; }
        else if (r0 === 8) { base = 0x90008000; size = 0x8000; }
        else { base = FLASH_BASE + (r0 - 8) * 0x10000; size = 0x10000; }
        const ok = APP_START <= base && base + size <= APP_END;
        if (ok) {
          const o = this.at(base, size);
          this.u8.fill(0xFF, o, o + size);
          this.nowMs += 400;
        }
        regs[0] = ok ? 1 : 0;
        break;
      }
      case 32: {
        const ok = APP_START <= r0 && r0 + r2 <= APP_END;
        if (ok) {
          const src = this.bytes(r1, r2).slice();
          const dst = this.bytes(r0, r2);
          for (let i = 0; i < r2; i++) dst[i] &= src[i];
          this.nowMs += r2 / 1024;
        }
        regs[0] = ok ? 1 : 0;
        break;
      }
      case 10: this.locks += 1; break;
      case 13: this.locks -= 1; break;
      case 15: regs[0] = epsilonCrc32(this.bytes(r0, r1)); break;
      case 16: regs[0] = epsilonCrc32(this.bytes(r0, 4 * r1)); break;
      default: this.unhandled.add(n);
    }
  }

  /** 18 pull rect, 19 push rect, 20 push uniform rect. */
  rect(n, r0, r1, r2) {
    const x = r0 & 0xFFFF, y = r0 >>> 16;
    let w = r1 & 0xFFFF, h = r1 >>> 16;
    if (x + w > W || y + h > H) {
      w = Math.max(0, Math.min(w, W - x));
      h = Math.max(0, Math.min(h, H - y));
    }
    const screen = this.screen;
    if (n === 20) {
      const color = r2 & 0xFFFF;
      for (let j = 0; j < h; j++) {
        const row = (y + j) * W + x;
        screen.fill(color, row, row + w);
      }
      this.dirty = true;
      return;
    }
    const count = w * h;
    if (count > 0) {
      const o = this.at(r2, count * 2);
      if ((o & 1) === 0) {
        const buf = new Uint16Array(this.u8.buffer, o, count);
        for (let j = 0; j < h; j++) {
          const row = (y + j) * W + x;
          if (n === 19) screen.set(buf.subarray(j * w, j * w + w), row);
          else buf.set(screen.subarray(row, row + w), j * w);
        }
      } else {
        const dv = this.dv;
        for (let j = 0; j < h; j++) {
          const row = (y + j) * W + x;
          for (let i = 0; i < w; i++) {
            const p = o + 2 * (j * w + i);
            if (n === 19) screen[row + i] = dv.getUint16(p, true);
            else dv.setUint16(p, screen[row + i], true);
          }
        }
      }
    }
    if (n === 19) this.dirty = true;
  }

  /** The firmware's draw-string function (pc reached 0x90010800): arguments in r0-r3 and at sp. */
  drawString() {
    const regs = this.regs;
    const raw = [];
    for (let a = regs[0]; raw.length < 256; a++) {
      const b = this.u8[this.at(a, 1)];
      if (b === 0) break;
      raw.push(b);
    }
    const text = utf8Decoder.decode(Uint8Array.from(raw));
    let x = regs[1] & 0xFFFF;
    const y = regs[1] >>> 16;
    const large = (regs[2] & 0xFF) !== 0;
    const fg = regs[3] & 0xFFFF;
    const bg = this.dv.getUint16(this.at(regs[13], 2), true);
    const cell = (large ? this.glyphs?.large : this.glyphs?.small) ?? (large ? NO_GLYPHS.large : NO_GLYPHS.small);
    const { w, h, glyphs } = cell;
    const fr = fg >> 11, fgr = (fg >> 5) & 63, fb = fg & 31;
    const br = bg >> 11, bgg = (bg >> 5) & 63, bb = bg & 31;
    const screen = this.screen;
    for (const ch of text) {
      const code = ch.codePointAt(0);
      const glyph = code < 128 ? glyphs[code] : undefined;
      for (let j = 0; j < h; j++) {
        const py = y + j;
        if (py >= H) break;
        for (let i = 0; i < w; i++) {
          const px = x + i;
          if (px >= W) break;
          const t = glyph ? glyph[j * w + i] : 0;
          const u = 255 - t;
          const r = Math.floor((br * u + fr * t) / 255);
          const g = Math.floor((bgg * u + fgr * t) / 255);
          const b = Math.floor((bb * u + fb * t) / 255);
          screen[py * W + px] = (r << 11) | (g << 5) | b;
        }
      }
      x += w;
    }
    this.dirty = true;
  }
}
