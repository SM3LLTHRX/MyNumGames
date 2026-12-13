// Installs Num Games Home (the themed Home screen, an Epsilon userland built by firmware/home/platform/epsilon/
// build_device.py) on a NumWorks calculator over WebUSB, into the INACTIVE slot, next to the official software.
//
// This is a separate operation from the game installer (installer.js), with its own address checks: the game
// installer only ever touches the running slot's apps region and keeps doing exactly that. Here the only bytes
// written are the inactive slot's userland range, [slot base + 64 KiB, slot end): never the running slot, never
// the bootloader or a kernel (the first 64 KiB of each slot), never the user's files (they live in RAM).
//
// How it works (from Epsilon's docs/build/README.md and the calculator's own USB memory map):
//   - The calculator holds two slots, A (0x90000000) and B (0x90400000). The official software runs from one
//     (NumWorks alternates them on each update); the other is free. Over USB, the official software lists the free
//     slot as erasable and writable. The release has an image for each slot; the free slot's one is written.
//   - The kernel of the running slot only starts a userland whose header carries the kernel's own version
//     (8 bytes after the header magic). The image is stamped with the version read on the calculator first.
//   - A DFU "leave" at the userland's address starts it at once. It shows the "unofficial software" warning;
//     the Reset button at the back always goes back to the official software.
//
// Manifest: firmware/home/dist/<theme>/manifest.json (see build_device.py). Each model has an entry per slot listing the
// elements to write (address, length, sha256, file).

import { SECTOR, CalculatorError, parseUserlandHeader } from './calculator.js';
import { Installer } from './installer.js';
import { alignUp } from './apps-area.js';
import { planAppStorage, requireWritableSectors } from './storage-plan.js';

export const SLOT_SIZE = 0x400000;
export const SLOT_BASE = { A: 0x90000000, B: 0x90400000 };
export const KERNEL_SIZE = 0x10000; // the first 64 KiB of a slot: kernel, never written here
const USERLAND_MAGIC = 0xdec0edfe;
const APP_MAGIC = 0xdec0beba;
const VERSION_BYTES = 8;

export class FirmwareError extends CalculatorError {}

export function validVersion(v) {
  return typeof v === 'string' && /^\d{1,2}\.\d{1,2}\.\d{1,2}$/.test(v) && v.length < VERSION_BYTES;
}

// The official versions each theme build is known to go with, keyed by the Epsilon commit it was built from
// (manifest.epsilonCommit). The image is stamped with whatever version the calculator runs, but its code is that
// commit's: a NumWorks update can change what the kernel expects without the image knowing. A version missing here is
// still installable; planFirmware() only adds a warning the person has to accept (decided 2026-12-10, after 26.4.2
// came out with no published source). When a version is checked on a real calculator, add it here.
//   ea4d93bac8 = numworks/epsilon master and version-26 on 2026-11-28 .. 2026-12-10 (APP_VERSION 26.1.0). 26.3.0 ran
//   a theme on a real N0115 (2026-11-29); 26.4.0 and 26.4.1 were NumWorks' current versions while the site installed
//   these images (2026-11-29 .. 2026-12-02, no failure tied to the version reported).
export const KNOWN_VERSIONS = Object.freeze({
  ea4d93bac83ccdf2ab7bc562e994408f3be11d60: Object.freeze(['26.3.0', '26.4.0', '26.4.1']),
});

// True when this build has not been seen with this official version (unknown build counts as unseen).
export function untestedVersion(manifest, version) {
  const known = KNOWN_VERSIONS[manifest?.epsilonCommit];
  return !known || !known.includes(version);
}

// The slot the calculator runs from, from the kernel header address the calculator publishes in RAM.
export function runningSlot(info) {
  if (!info || typeof info.kernelHeader !== 'number') return null;
  if (info.kernelHeader >= SLOT_BASE.A && info.kernelHeader < SLOT_BASE.A + SLOT_SIZE) return 'A';
  if (info.kernelHeader >= SLOT_BASE.B && info.kernelHeader < SLOT_BASE.B + SLOT_SIZE) return 'B';
  return null;
}

export const otherSlot = (slot) => (slot === 'A' ? 'B' : slot === 'B' ? 'A' : null);

// The only addresses a firmware install may erase or write: the inactive slot after its kernel.
export function writableRange(slot) {
  const base = SLOT_BASE[slot];
  return { start: base + KERNEL_SIZE, end: base + SLOT_SIZE };
}

async function sha256Hex(bytes) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const hex = (n) => '0x' + n.toString(16).padStart(8, '0');

// A copy of the userland image that expects `version` (what the running kernel checks).
export function stampVersion(image, offset, version) {
  if (!validVersion(version)) throw new FirmwareError('bad-version', `Unexpected software version "${version}".`);
  const dv = new DataView(image.buffer, image.byteOffset, image.byteLength);
  if (offset < 4 || offset + VERSION_BYTES > image.length || dv.getUint32(offset - 4, true) !== USERLAND_MAGIC) {
    throw new FirmwareError('bad-image', 'The theme image has no userland header where its manifest says.');
  }
  const out = image.slice();
  out.fill(0, offset, offset + VERSION_BYTES);
  out.set(new TextEncoder().encode(version), offset);
  return out;
}

// Everything that can be checked before touching the calculator. Returns { ok, slot, entry, reasons, warnings }.
// `reasons` block the install; `warnings` don't, but the page must show them and have them accepted first.
export function planFirmware(info, manifest) {
  const reasons = [];
  const warnings = [];
  if (validVersion(info?.epsilon) && untestedVersion(manifest, info.epsilon)) {
    warnings.push(['untested-version', `This theme has not been tried with NumWorks software ${info.epsilon} yet.`]);
  }
  // manifest.models[model] = { A: entry, B: entry }: one image per slot; the one for the free slot is used.
  const slots = manifest?.models?.[info?.model];
  const running = runningSlot(info);
  const target = otherSlot(running);
  const entry = slots && target ? slots[target] || null : null;
  if (!slots) reasons.push(['unsupported-model', `There is no Num Games Home build for the ${info?.model ?? 'unknown'} calculator.`]);
  if (!running) reasons.push(['unknown-slot', 'The calculator did not say which slot it runs from. Update it at numworks.com/update.']);
  if (!validVersion(info?.epsilon)) reasons.push(['bad-version', `Unexpected software version "${info?.epsilon}".`]);
  if (slots && target && (!entry || entry.slot !== target)) {
    reasons.push(['wrong-slot', `This release has no image for slot ${target}, the free one on this calculator.`]);
  }
  if (entry && target && entry.slot === target) {
    const range = writableRange(target);
    const elements = Array.isArray(entry.elements) ? entry.elements : [];
    let partEnd = range.start;
    for (const e of [...elements].sort((a, b) => a.address - b.address)) {
      if (!Number.isInteger(e.address) || !Number.isInteger(e.length) || e.length <= 0 ||
          e.address < partEnd || alignUp(e.address + e.length) > range.end || e.address % SECTOR ||
          (e.address < entry.appsFlashEnd && entry.appsFlashStart < alignUp(e.address + e.length))) {
        reasons.push(['bad-manifest', `The manifest asks to write ${hex(e.address)} (+${e.length}), outside slot ${target}'s userland.`]);
      }
      partEnd = alignUp(e.address + e.length);
    }
    const userland = elements.filter((e) => e.role === 'userland');
    if (userland.length !== 1) reasons.push(['bad-manifest', 'The manifest has no single userland image.']);
    if (!(Number.isInteger(entry.appsFlashStart) && Number.isInteger(entry.appsFlashEnd) &&
        entry.appsFlashStart % SECTOR === 0 && entry.appsFlashEnd % SECTOR === 0 &&
        entry.appsFlashStart >= range.start && entry.appsFlashStart < entry.appsFlashEnd && entry.appsFlashEnd <= range.end)) {
      reasons.push(['bad-manifest', 'The manifest has no apps area inside the slot.']);
    }
    // The calculator's own memory map must offer every sector as erasable + writable 64 KiB sectors.
    const sectors = reasons.some(([code]) => code === 'bad-manifest') ? [] : [...new Set([...firmwareSectors(entry), entry.appsFlashStart])];
    // Only the official software offers the free slot over USB (a third-party one, Num Games Home included,
    // offers its own apps region only), so this also tells that the official software is the one running.
    for (const a of sectors) {
      const seg = (info.flashMap || []).find((s) => a >= s.start && a < s.end);
      if (!seg || !seg.erasable || !seg.writable || seg.sectorSize !== SECTOR) {
        reasons.push(['not-official', 'The calculator is not running the official NumWorks software, or does not let '
          + `the website write slot ${target}. Press the Reset button at the back, wait for the official software, `
          + 'plug the calculator in again, then try again.']);
        break;
      }
    }
  }
  return { ok: reasons.length === 0, slot: target, running, entry: entry || null, reasons, warnings };
}

function firmwareSectors(entry) {
  const out = [];
  for (const e of entry.elements || []) {
    for (let a = e.address; a < e.address + e.length; a += SECTOR) out.push(a);
  }
  return out;
}

export class FirmwareInstaller {
  #prepared;
  #running = false;
  // calculator: a connected Calculator (calculator.js). Only its `info` and its DFU client are used.
  constructor(calculator) {
    this.calc = calculator;
  }

  plan(manifest) {
    return planFirmware(this.calc.info, manifest);
  }

  #guard(address, length, slot) {
    const r = writableRange(slot);
    if (!(address >= r.start && address + length <= r.end)) {
      throw new FirmwareError('out-of-range', `Refusing to touch ${hex(address)}: outside slot ${slot}'s userland.`);
    }
  }

  async #flash() {
    const dfu = this.calc.dfu;
    await dfu.selectAlt(dfu.alt('Flash'));
    return dfu;
  }

  async #erase(address, slot) {
    this.#guard(address, SECTOR, slot);
    const dfu = await this.#flash();
    await dfu.reset();
    await dfu.eraseSector(address);
  }

  async #write(address, data, slot, onProgress) {
    this.#guard(address, data.length, slot);
    const dfu = await this.#flash();
    await dfu.download(address, data, onProgress);
  }

  async #read(address, length, slot) {
    this.#guard(address, length, slot);
    const dfu = await this.#flash();
    return dfu.upload(address, length);
  }

  // Games go in with the theme: the running official kernel lets the computer write the free slot, but once the theme
  // runs, it only accepts writes to the official software's own apps area (seen on a real N0115, 2026-11-29: "status 1,
  // state 10"). So the games are linked for the theme's apps area (read from the theme image's own userland header) and
  // written by the normal game installer through a view of that area, before the theme starts.
  #gamesView(userland, entry, slot) {
    const off = userland.versionOffset - 4;
    const h = parseUserlandHeader(userland.bytes.subarray(off, off + 48), userland.address + off);
    if (!h || h.appsFlashStart !== entry.appsFlashStart || h.appsFlashEnd !== entry.appsFlashEnd || h.appsRamEnd === undefined) {
      throw new FirmwareError('bad-image', 'The theme image does not describe its games area like its manifest does.');
    }
    const apps = { flashStart: h.appsFlashStart, flashEnd: h.appsFlashEnd, ramStart: h.appsRamStart, ramEnd: h.appsRamEnd, trampoline: h.trampoline };
    const inside = (a, n) => {
      if (!(a >= apps.flashStart && a + n <= apps.flashEnd)) {
        throw new FirmwareError('out-of-range', `Refusing to touch ${hex(a)}: outside the theme's games area.`);
      }
    };
    return {
      info: { model: this.calc.info.model, epsilon: this.calc.info.epsilon, externalApps: true, apps },
      readFlash: (a, n) => { inside(a, n); return this.#read(a, n, slot); },
      eraseSector: (a) => { inside(a, SECTOR); return this.#erase(a, slot); },
      writeFlash: (a, d, p) => { inside(a, d.length); return this.#write(a, d, slot, p); },
    };
  }

  // fetchPart(file) -> Uint8Array: the element files of the manifest, from our own domain.
  // opts.games: [{ nwa: Uint8Array, name }] installed with the theme (opts.linker: nwa-link.js, needed with games).
  // Steps: check -> verify every file's sha256 -> stamp the version -> empty the theme's apps area (games
  // linked for another build would crash) -> erase + write each element (the userland's first word last) ->
  // read everything back -> start it (DFU leave). The calculator then drops off USB.
  async install(manifest, fetchPart, { onProgress, start = true, games = [], linker = null } = {}) {
    const summary = await this.prepare(manifest, fetchPart, { onProgress, games, linker });
    return this.installPrepared(summary, { onProgress, start });
  }

  async prepare(manifest, fetchPart, { onProgress, games = [], linker = null } = {}) {
    if (this.#running) throw new FirmwareError('changed', 'Another installation is in progress.');
    this.#prepared = null;
    const progress = onProgress || (() => {});
    const checkedManifest = structuredClone(manifest);
    const plan = this.plan(checkedManifest);
    if (!plan.ok) throw new FirmwareError(plan.reasons[0][0], plan.reasons.map((r) => r[1]).join(' '));
    const { entry, slot } = plan;
    const info = this.calc.info;

    progress({ phase: 'verify' });
    const parts = [];
    for (const e of entry.elements) {
      let bytes = await fetchPart(e.file);
      if (!(bytes instanceof Uint8Array)) bytes = new Uint8Array(bytes);
      if (bytes.length !== e.length || (await sha256Hex(bytes)) !== e.sha256) {
        throw new FirmwareError('bad-download', `${e.file} does not match the manifest (size or sha256). Nothing was written.`);
      }
      if (e.role === 'userland') bytes = stampVersion(bytes, e.versionOffset, info.epsilon);
      parts.push({ ...e, bytes: bytes.slice() });
    }

    // Games: link each one for the theme's games area now, so a set that doesn't fit stops everything before a write.
    const userlandPart = parts.find((p) => p.role === 'userland');
    if (games.length && !linker) throw new FirmwareError('bad-manifest', 'Installing games needs the linker.');
    const region = this.#gamesView(userlandPart, entry, slot).info.apps;
    let applications;
    try {
      applications = planAppStorage({ region, items: games, linker, flashMap: info.flashMap,
        reserved: parts.map((p) => ({ start: p.address, end: alignUp(p.address + p.length) })) });
    } catch (e) {
      if (e.code) throw e;
      throw Object.assign(new FirmwareError('bad-link', 'The selected applications could not be linked for this model.'), { cause: e });
    }
    const summary = Object.freeze({ slot, used: applications.used, free: applications.free, capacity: applications.capacity,
      parts: Object.freeze(applications.parts.map((p, index) => Object.freeze({
        name: games[index].name, address: p.address, rawBytes: p.rawBytes, linkedBytes: p.linkedBytes, footprint: p.footprint,
      }))) });
    this.#prepared = { summary, applications, entry, slot, info, parts, userlandPart, manifest: checkedManifest };
    return summary;
  }

  async installPrepared(summary, { onProgress, start = true } = {}) {
    const prepared = this.#prepared;
    if (!prepared || prepared.summary !== summary || this.#running) {
      throw new FirmwareError('changed', 'Prepare and confirm this installation again.');
    }
    this.#prepared = null;
    this.#running = true;
    try { return await this.#execute(prepared, onProgress || (() => {}), start); }
    finally { this.#running = false; }
  }

  async #execute({ summary, applications, entry, slot, info, parts, userlandPart, manifest }, progress, start) {
    const current = await this.calc.readInfo();
    const again = planFirmware(current, manifest);
    if (!again.ok || again.slot !== slot || current.model !== info.model || current.epsilon !== info.epsilon ||
        current.serial !== info.serial || current.kernelHeader !== info.kernelHeader || current.userlandHeader !== info.userlandHeader) {
      throw new FirmwareError('changed', 'The calculator changed during the install. Nothing was written.');
    }
    const last = applications.parts.at(-1), trailing = last?.end;
    const needsProbe = trailing !== undefined && trailing < entry.appsFlashEnd;
    const probe = needsProbe ? await this.#read(trailing, 4, slot) : null;
    if (probe && probe.length !== 4) throw new FirmwareError('readback', 'Could not read the end of the app area.');
    const trailingMagic = probe && new DataView(probe.buffer, probe.byteOffset, 4).getUint32(0, true) === APP_MAGIC;
    requireWritableSectors(current.flashMap, trailingMagic ? [...applications.sectors, trailing] : applications.sectors);

    // Games left by an earlier build are linked for addresses that may have moved: start with an empty list.
    progress({ phase: 'apps' });
    const appsHead = await this.#read(entry.appsFlashStart, 4, slot);
    if (new DataView(appsHead.buffer, appsHead.byteOffset, 4).getUint32(0, true) === APP_MAGIC) {
      await this.#erase(entry.appsFlashStart, slot);
    }

    // The userland goes last, and its header's first word after everything else: if the cable is pulled,
    // the slot holds no valid userland and nothing can start it.
    const ordered = [...parts.filter((p) => p.role !== 'userland'), ...parts.filter((p) => p.role === 'userland')];
    const total = ordered.reduce((n, p) => n + p.length, 0);
    let done = 0;
    for (const p of ordered) {
      for (let a = p.address; a < p.address + p.length; a += SECTOR) {
        progress({ phase: 'erase', address: a });
        await this.#erase(a, slot);
      }
      const isUserland = p.role === 'userland';
      const body = isUserland ? p.bytes.subarray(4) : p.bytes;
      await this.#write(p.address + (isUserland ? 4 : 0), body, slot, (d) => progress({ phase: 'write', done: done + d, total }));
      if (isUserland) await this.#write(p.address, p.bytes.subarray(0, 4), slot);
      done += p.length;
    }

    progress({ phase: 'readback' });
    for (const p of ordered) {
      const back = await this.#read(p.address, p.length, slot);
      if (back.length !== p.bytes.length || back.some((b, i) => b !== p.bytes[i])) {
        throw new FirmwareError('readback', `Read-back of ${hex(p.address)} differs from what was written. Try again; the official software is untouched.`);
      }
    }

    // The games, one after the other, with the game installer's own chain rules and read-back.
    for (const [i, part] of applications.parts.entries()) {
      const report = { phase: 'game', index: i, total: applications.parts.length, name: summary.parts[i].name };
      progress(report);
      const inst = new Installer(this.#gamesView(userlandPart, entry, slot));
      await inst.installItem({ name: part.app.name, link: ({ flashStart }) => {
        if (flashStart !== part.address) throw new FirmwareError('changed', 'The application address changed.');
        return part.bin;
      } }, { onProgress: (p) => progress({ ...report, step: p.phase }) });
    }

    const userland = ordered.find((p) => p.role === 'userland');
    if (start) {
      progress({ phase: 'start' });
      const dfu = await this.#flash();
      await dfu.leave(userland.address).catch(() => { /* the calculator drops off USB as it starts */ });
    }
    progress({ phase: 'done' });
    return { slot, buildId: manifest.buildId, version: this.calc.info.epsilon, started: start, games: applications.parts.length };
  }
}
