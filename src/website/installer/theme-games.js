// Add games to an existing, verified Home theme. The theme image, persisting bytes,
// kernels and official software are never written. Reset remains a manual step:
// a fake device cannot establish what the closed-source kernel permits on hardware.
import { SECTOR, CalculatorError, parseUserlandHeader } from './calculator.js';
import { APP_MAGIC, HEADER_SIZE, alignUp, parseAppHeader } from './apps-area.js';
import { SLOT_BASE, SLOT_SIZE, KERNEL_SIZE, runningSlot, otherSlot, stampVersion, validVersion } from './firmware.js';
import { planAppStorage } from './storage-plan.js';

const equal = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const word = (b, off = 0) => new DataView(b.buffer, b.byteOffset + off, 4).getUint32(0, true);
const fail = (code) => { throw new CalculatorError(code, code); };
async function hash(b) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map((v) => v.toString(16).padStart(2, '0')).join('');
}

function descriptor(info, manifest) {
  const slot = otherSlot(runningSlot(info));
  const entry = manifest?.models?.[info?.model]?.[slot];
  if (!slot || !entry || entry.slot !== slot || !validVersion(info.epsilon)) fail('theme-mismatch');
  const image = entry.elements?.filter((e) => e.role === 'userland');
  const base = SLOT_BASE[slot], end = base + SLOT_SIZE - SECTOR;
  if (image?.length !== 1) fail('bad-manifest');
  const part = image[0];
  if (!Number.isInteger(part.address) || part.address !== base + KERNEL_SIZE ||
      !Number.isInteger(part.length) || part.length < 48 || part.length > end - part.address ||
      !Number.isInteger(part.versionOffset) || part.versionOffset < 4 || part.versionOffset + 44 > part.length ||
      !/^[a-f0-9]{64}$/i.test(part.sha256) || !validVersion(entry.builtFor) ||
      !Number.isInteger(entry.appsFlashStart) || !Number.isInteger(entry.appsFlashEnd) ||
      entry.appsFlashStart < alignUp(part.address + part.length) || entry.appsFlashStart % SECTOR ||
      entry.appsFlashEnd % SECTOR || entry.appsFlashEnd > end || entry.appsFlashStart >= entry.appsFlashEnd) fail('bad-manifest');
  return { slot, entry, part };
}

async function read(calc, address, length) {
  await calc.dfu.selectAlt(calc.dfu.alt('Flash'));
  const bytes = await calc.dfu.upload(address, length);
  if (bytes.length !== length) fail('readback');
  return bytes;
}

async function verifyTheme(calc, manifest) {
  const d = descriptor(calc.info, manifest);
  const bytes = await read(calc, d.part.address, d.part.length);
  let normalized, header;
  try {
    normalized = stampVersion(bytes, d.part.versionOffset, d.entry.builtFor);
    const off = d.part.versionOffset - 4;
    header = parseUserlandHeader(bytes.subarray(off, off + 48), d.part.address + off);
  } catch { fail('theme-mismatch'); }
  if (!header || header.version !== calc.info.epsilon || (await hash(normalized)) !== d.part.sha256.toLowerCase() ||
      header.appsFlashStart !== d.entry.appsFlashStart || header.appsFlashEnd !== d.entry.appsFlashEnd ||
      !Number.isInteger(header.appsRamStart) || !Number.isInteger(header.appsRamEnd) ||
      header.appsRamStart >= header.appsRamEnd) fail('theme-mismatch');
  return { ...d, region: { flashStart: header.appsFlashStart, flashEnd: header.appsFlashEnd,
    ramStart: header.appsRamStart, ramEnd: header.appsRamEnd, trampoline: header.trampoline } };
}

function appsIn(bytes, region) {
  const apps = [];
  let offset = 0;
  while (offset + HEADER_SIZE <= bytes.length) {
    const magic = word(bytes, offset);
    if (magic !== APP_MAGIC) {
      // Epsilon stops at any non-app word. A known reset-invalidated header
      // needs a snapshot from before Reset, rather than silently losing games.
      if (magic === ((APP_MAGIC & 0xffffff00) >>> 0)) fail('invalid-theme-games');
      break;
    }
    const app = parseAppHeader(bytes.subarray(offset), region.flashStart + offset);
    if (!app || !app.validFooter || !app.name || app.size < HEADER_SIZE ||
        app.nameOffset < HEADER_SIZE || app.nameOffset >= app.size ||
        offset + alignUp(app.size) > bytes.length || app.entryOffset >= app.size ||
        app.iconOffset + app.iconSize > app.size) fail('invalid-theme-games');
    const endName = bytes.indexOf(0, offset + app.nameOffset);
    if (endName < 0 || endName >= offset + app.size) fail('invalid-theme-games');
    apps.push(app);
    offset += alignUp(app.size);
  }
  return { apps, used: offset };
}

// All state stays in this tab, including device identity and a copy of the game
// bytes at their original addresses. Nothing is sent to analytics or storage.
export class ThemeGamesSession {
  #calc; #manifest; #d; #identity; #bytes; #apps; #used; #busy = false; #retrySectors = new Set();
  static async capture(calc, manifest) {
    const session = new ThemeGamesSession();
    // Keep an immutable copy: a manifest refresh must not redirect a saved session.
    session.#manifest = structuredClone(manifest);
    session.#calc = calc;
    session.#d = await verifyTheme(calc, session.#manifest);
    session.#identity = { model: calc.info.model, version: calc.info.epsilon,
      kernelHeader: calc.info.kernelHeader, serial: calc.info.serial, usb: calc.usb };
    const r = session.#d.region;
    session.#bytes = await read(calc, r.flashStart, r.flashEnd - r.flashStart);
    const parsed = appsIn(session.#bytes, r);
    session.#apps = parsed.apps;
    session.#used = parsed.used;
    return session;
  }

  status() {
    return { slot: this.#d.slot, apps: this.#apps.map(({ name, size }) => ({ name, size })),
      free: this.#bytes.length - this.#used, needsReset: !this.#official(this.#calc) };
  }

  async connect(calc) {
    this.#sameDevice(calc);
    await verifyTheme(calc, this.#manifest);
    this.#calc = calc;
    return this.status();
  }

  #sameDevice(calc) {
    const i = this.#identity, c = calc.info;
    if (c.model !== i.model || c.epsilon !== i.version || c.kernelHeader !== i.kernelHeader ||
        (i.serial ? c.serial !== i.serial : calc.usb !== i.usb)) fail('changed');
  }

  #official(calc) {
    const a = calc.info.userlandHeader;
    const base = SLOT_BASE[runningSlot(calc.info)];
    return Number.isInteger(a) && a >= base + KERNEL_SIZE && a < base + SLOT_SIZE &&
      calc.info.apps.flashEnd <= base + SLOT_SIZE;
  }

  #writable(calc, address, length) {
    const r = this.#d.region;
    if (!Number.isInteger(address) || !Number.isInteger(length) || length < 0 ||
        address < r.flashStart || address + length > r.flashEnd) fail('out-of-region');
    for (let a = Math.floor(address / SECTOR) * SECTOR; a < address + length; a += SECTOR) {
      const seg = calc.info.flashMap.find((s) => a >= s.start && a + SECTOR <= s.end);
      if (!seg?.erasable || !seg.writable || seg.sectorSize !== SECTOR) fail('not-official');
    }
  }

  async #write(calc, address, bytes) {
    this.#writable(calc, address, bytes.length);
    await calc.dfu.selectAlt(calc.dfu.alt('Flash'));
    await calc.dfu.download(address, bytes);
  }

  async #erase(calc, address) {
    this.#writable(calc, address, SECTOR);
    await calc.dfu.selectAlt(calc.dfu.alt('Flash'));
    await calc.dfu.reset();
    await calc.dfu.eraseSector(address);
  }

  // Verify the body before making it reachable; interrupted writes never publish
  // a half-written app. Used for appends and restoring reset-invalidated headers.
  async #commit(calc, address, bytes, onProgress) {
    const padded = alignUp(bytes.length);
    for (let a = address; a < address + padded; a += SECTOR) {
      onProgress({ phase: 'erase' });
      this.#retrySectors.add(a - this.#d.region.flashStart);
      await this.#erase(calc, a);
    }
    const body = bytes.slice();
    body.fill(0xff, 0, 4);
    await this.#write(calc, address, body);
    if (!equal(await read(calc, address, body.length), body)) fail('verify-failed');
    await this.#write(calc, address, bytes.subarray(0, 4));
    if (!equal(await read(calc, address, bytes.length), bytes)) fail('verify-failed');
    const offset = address - this.#d.region.flashStart;
    this.#bytes.fill(0xff, offset, offset + padded);
    this.#bytes.set(bytes, offset);
    for (let off = offset; off < offset + padded; off += SECTOR) this.#retrySectors.delete(off);
  }

  async add(calc, games, linker, { onProgress = () => {}, start = true } = {}) {
    if (this.#busy) fail('busy');
    this.#busy = true;
    try { return await this.#add(calc, games, linker, { onProgress, start }); }
    finally { this.#busy = false; }
  }

  async #add(calc, games, linker, { onProgress, start }) {
    if (!games.length) fail('no-games');
    this.#sameDevice(calc);
    await calc.readInfo();
    this.#sameDevice(calc);
    if (!this.#official(calc)) fail('not-official');
    onProgress({ phase: 'verify' });
    await verifyTheme(calc, this.#manifest);
    const r = this.#d.region;
    // Preflight the entire destination, including unused space. Reset may only
    // clear the first byte of known app magic words; every other change aborts.
    const current = await read(calc, r.flashStart, this.#bytes.length);
    const invalidated = [];
    for (const app of this.#apps) {
      const off = app.address - r.flashStart;
      if (current[off] === 0 && this.#bytes[off] === (APP_MAGIC & 255)) {
        invalidated.push(off);
        current[off] = this.#bytes[off];
      } else if (this.#retrySectors.has(off)) {
        invalidated.push(off);
      }
    }
    // A previous interrupted operation may have changed only the exact sectors
    // this session was already writing. Retry those from the saved bytes.
    for (const off of this.#retrySectors) current.set(this.#bytes.subarray(off, off + SECTOR), off);
    if (!equal(current, this.#bytes)) fail('changed');
    let plan;
    try { plan = planAppStorage({ region: r, existing: this.#apps, items: games, linker, flashMap: calc.info.flashMap, duplicates: 'skip' }); }
    catch (e) { if (e.code) throw e; fail('bad-link'); }
    const { end: address, parts: pending, skipped } = plan;
    for (const off of invalidated) this.#writable(calc, r.flashStart + off, SECTOR);
    const cleanup = [...this.#retrySectors].filter((off) => off >= this.#used);
    for (const off of cleanup) this.#writable(calc, r.flashStart + off, SECTOR);
    const sentinel = address < r.flashEnd && word(this.#bytes, address - r.flashStart) === APP_MAGIC;
    if (sentinel) this.#writable(calc, address, SECTOR);
    await calc.readInfo();
    this.#sameDevice(calc);
    if (!this.#official(calc)) fail('not-official');
    for (const off of cleanup) {
      await this.#erase(calc, r.flashStart + off);
      if (!(await read(calc, r.flashStart + off, SECTOR)).every((v) => v === 0xff)) fail('verify-failed');
      this.#bytes.fill(0xff, off, off + SECTOR);
      this.#retrySectors.delete(off);
    }
    if (sentinel) {
      this.#retrySectors.add(address - r.flashStart);
      await this.#erase(calc, address);
      if (!(await read(calc, address, SECTOR)).every((v) => v === 0xff)) fail('verify-failed');
      this.#bytes.fill(0xff, address - r.flashStart, address - r.flashStart + SECTOR);
      this.#retrySectors.delete(address - r.flashStart);
    }
    // Reverse order keeps the chain hidden until every later header is restored.
    for (const off of invalidated.reverse()) {
      await this.#commit(calc, r.flashStart + off, this.#bytes.slice(off, off + SECTOR), onProgress);
    }
    for (const [index, item] of pending.entries()) {
      onProgress({ phase: 'game', name: item.app.name, index, total: pending.length });
      await this.#commit(calc, item.app.address, item.bin, onProgress);
      const off = item.app.address - r.flashStart;
      this.#apps.push(item.app);
      this.#used = off + item.footprint;
    }
    // No implicit switch away from the theme, and no speculative USB reset.
    // Starting the verified theme uses the same DFU leave as its installer.
    if (start) {
      onProgress({ phase: 'start' });
      await calc.dfu.selectAlt(calc.dfu.alt('Flash'));
      await calc.dfu.leave(this.#d.part.address);
    }
    this.#calc = calc;
    return { added: pending.length, skipped, started: start, ...this.status() };
  }
}
