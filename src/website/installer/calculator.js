// Connects to a NumWorks calculator and reads what the installer needs from it.
// Header layouts come from Epsilon's shared/ion/src/device/shared/drivers/{kernel,userland}_header.h
// and usb.h (SlotInfo); the trampoline offset matches nwlink 1.0.0.

import { Dfu, DfuError } from './dfu.js';

export const USB_FILTER = { vendorId: 0x0483, productId: 0xa291 };

// Our model ids (numgames.models.id) by USB bcdDevice.
const MODELS = { 0x0110: 'n0110', 0x0115: 'n0115', 0x0120: 'n0120' };
// Where the kernel keeps SlotInfo in RAM.
const SLOT_INFO_ADDRESS = { n0110: 0x20000000, n0115: 0x20000000, n0120: 0x24000000 };

const SLOT_INFO_MAGIC = 0xefeedbba;
const KERNEL_MAGIC = 0xdec00df0; // bytes F0 0D C0 DE
const USERLAND_MAGIC = 0xdec0edfe; // bytes FE ED C0 DE
const USERLAND_ISR_SIZE = 8;
const USERLAND_HEADER_MAX = 48;

export const SECTOR = 0x10000; // external apps are aligned on 64 KiB

export class CalculatorError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const cstr = (bytes) => {
  const end = bytes.indexOf(0);
  return new TextDecoder().decode(end < 0 ? bytes : bytes.subarray(0, end));
};

export function modelFromBcd(bcd) {
  return MODELS[bcd] || null;
}

// True when this Epsilon build ignores external apps: a game written to it reads back fine and takes
// space, but never appears on the Home screen.
//
// Epsilon is built with or without third-party apps (shared/ion/epsilon.device.userland.mak:
// external_apps.cpp with the `allow3rdparty` flavor, a do-nothing dummy without it). The userland header
// gives the apps region either way, so nothing read over USB says which one is running. What gives it
// away is the version: some versions are only ever seen on the N0120 (never on N0110/N0115, never
// tagged in NumWorks' repository) and are what a calculator leaves the factory with.
//
// Evidence (our own install events, 40 days to 2026-11-16): a real Epsilon erases external apps on
// every reset, so calculators come back empty after an install 4 to 49 % of the time, per version.
// On 22.2.3, 22.2.6, 22.2.8, 22.2.9 and 22.3.1 that happened 15 times in 1,437 (the noise level), and
// 0 times in 64 on 19.5.14 / 19.5.15. Bug reports "installed, but not on my calculator" carry 22.2.6
// and 22.2.8. Updating at numworks.com/update installs a build that runs apps.
export function ignoresExternalApps(model, version) {
  if (model !== 'n0120') return false;
  const [major, minor, patch] = String(version).split('.').map(Number);
  if (major === 22) return minor > 2 || (minor === 2 && patch >= 1);
  if (major === 19) return minor === 5 && patch >= 10; // 19.5.14 and .15 measured; .10 to .13 assumed
  return false;
}

export function parseSlotInfo(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 16 || dv.getUint32(0, true) !== SLOT_INFO_MAGIC || dv.getUint32(12, true) !== SLOT_INFO_MAGIC) return null;
  return { kernelHeader: dv.getUint32(4, true), userlandHeader: dv.getUint32(8, true) };
}

export function parseKernelHeader(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== KERNEL_MAGIC) return null;
  return { version: cstr(bytes.subarray(4, 12)), patch: cstr(bytes.subarray(12, 20)) };
}

// Fields after the storage range were added over time; the footer magic tells where it ends.
export function parseUserlandHeader(bytes, address) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== USERLAND_MAGIC) return null;
  const h = { version: cstr(bytes.subarray(4, 12)) };
  const fields = ['storageAddress', 'storageSize', 'appsFlashStart', 'appsFlashEnd',
    'appsRamStart', 'appsRamEnd', 'deviceNameStart', 'deviceNameEnd'];
  let off = 12;
  for (const f of fields) {
    if (off + 4 > bytes.length) return null;
    if (dv.getUint32(off, true) === USERLAND_MAGIC && off > 12) break;
    h[f] = dv.getUint32(off, true);
    off += 4;
  }
  if (off + 4 > bytes.length || dv.getUint32(off, true) !== USERLAND_MAGIC) return null;
  h.trampoline = address + off + 4 + USERLAND_ISR_SIZE;
  return h;
}

export class Calculator {
  constructor(usbDevice) {
    this.usb = usbDevice;
    this.dfu = new Dfu(usbDevice);
    this.info = null;
  }

  static supported() {
    return typeof navigator !== 'undefined' && !!navigator.usb;
  }

  // Must run inside a click handler: shows the browser's device picker.
  static async request() {
    if (!Calculator.supported()) throw new CalculatorError('no-webusb', 'This browser cannot talk to USB devices. Use Chrome or Edge.');
    let device;
    try {
      device = await navigator.usb.requestDevice({ filters: [USB_FILTER] });
    } catch (e) {
      if (e.name === 'NotFoundError') throw new CalculatorError('cancelled', 'No calculator selected.');
      throw e;
    }
    return Calculator.#open(device);
  }

  // A calculator the user already allowed on this site, if one is plugged in (no picker).
  static async reconnect() {
    if (!Calculator.supported()) return null;
    const devices = await navigator.usb.getDevices();
    const d = devices.find((x) => x.vendorId === USB_FILTER.vendorId && x.productId === USB_FILTER.productId);
    return d ? Calculator.#open(d) : null;
  }

  static async #open(device) {
    const c = new Calculator(device);
    try {
      await c.dfu.open();
    } catch (e) {
      if (e.name === 'SecurityError' || e.name === 'NetworkError' || e.name === 'InvalidStateError') {
        const err = new CalculatorError('busy', 'The calculator is in use by another tab or program. Close it and try again.');
        err.detail = `${e.name}: ${e.message}`; // what the browser said, for the page to show
        throw err;
      }
      throw e;
    }
    await c.readInfo();
    return c;
  }

  async close() { await this.dfu.close(); }

  async #read(memory, address, length) {
    await this.dfu.selectAlt(this.dfu.alt(memory));
    return this.dfu.upload(address, length);
  }

  async readInfo() {
    const bcd = (this.usb.deviceVersionMajor << 8) | (this.usb.deviceVersionMinor << 4) | this.usb.deviceVersionSubminor;
    const model = modelFromBcd(bcd);
    if (!model) throw new CalculatorError('unknown-model', `Unknown calculator model (USB version ${bcd.toString(16)}).`);

    const slot = parseSlotInfo(await this.#read('SRAM', SLOT_INFO_ADDRESS[model], 16));
    if (!slot) {
      throw new CalculatorError('old-firmware', 'This calculator runs an old Epsilon version. Update it at numworks.com/update, then try again.');
    }
    const kernel = parseKernelHeader(await this.#read('Flash', slot.kernelHeader, 24));
    const userland = parseUserlandHeader(await this.#read('Flash', slot.userlandHeader, USERLAND_HEADER_MAX), slot.userlandHeader);
    if (!kernel || !userland || userland.appsRamEnd === undefined) {
      throw new CalculatorError('old-firmware', 'This Epsilon version cannot run external apps. Update it at numworks.com/update.');
    }

    const flash = this.dfu.alt('Flash').map;
    this.info = {
      model,
      epsilon: kernel.version,
      commit: kernel.patch,
      // Where the running kernel's header is: tells slot A (0x90000000) from slot B (0x90400000). Read only;
      // used by the firmware operation (firmware.js) to find the free slot.
      kernelHeader: slot.kernelHeader,
      userlandHeader: slot.userlandHeader,
      serial: this.usb.serialNumber || null,
      // false: this build never shows external apps (see ignoresExternalApps); the installer refuses to add one.
      externalApps: !ignoresExternalApps(model, kernel.version),
      apps: {
        flashStart: userland.appsFlashStart,
        flashEnd: userland.appsFlashEnd,
        ramStart: userland.appsRamStart,
        ramEnd: userland.appsRamEnd,
        trampoline: userland.trampoline,
      },
      flashMap: flash.segments,
      // Epsilon's file system in RAM: games keep their saves there (read by readStorage()).
      storage: userland.storageAddress && userland.storageSize ? { address: userland.storageAddress, size: userland.storageSize } : null,
    };
    if (userland.appsFlashStart % SECTOR !== 0) {
      throw new CalculatorError('unexpected-layout', 'The apps region is not 64 KiB aligned; refusing to write.');
    }
    return this.info;
  }

  // The calculator's file system, as it sits in RAM: [magic][records, `size` bytes][magic]. Read only: nothing in
  // this class ever writes RAM. The leaderboards read the games' save files from it (website/leaderboard).
  async readStorage() {
    const s = this.info.storage;
    if (!s) throw new CalculatorError('no-storage', 'This calculator does not say where its files are.');
    const total = s.size + 8;
    const alt = this.dfu.alternates.find((a) => a.map && a.map.segments.some(
      (g) => g.readable && s.address >= g.start && s.address + total <= g.end));
    if (!alt) throw new CalculatorError('storage-unreachable', 'This calculator does not let the website read its files.');
    await this.dfu.selectAlt(alt);
    return { block: await this.dfu.upload(s.address, total), size: s.size };
  }

  // ---- Flash access used by the installer. Writes are confined to the apps region. ----

  #checkWritable(address, length) {
    const { flashStart, flashEnd } = this.info.apps;
    if (address < flashStart || address + length > flashEnd) {
      throw new CalculatorError('out-of-region', `Refusing to touch 0x${address.toString(16)}: outside the apps region.`);
    }
    for (let a = address; a < address + length; a += SECTOR) {
      const seg = this.info.flashMap.find((s) => a >= s.start && a < s.end);
      if (!seg || !seg.erasable || !seg.writable || seg.sectorSize !== SECTOR) {
        throw new CalculatorError('not-writable', `The calculator does not allow writing at 0x${a.toString(16)}.`);
      }
    }
  }

  async readFlash(address, length) {
    const { flashStart, flashEnd } = this.info.apps;
    if (address < flashStart || address + length > flashEnd) {
      throw new CalculatorError('out-of-region', 'Read outside the apps region.');
    }
    return this.#read('Flash', address, length);
  }

  async eraseSector(address) {
    if (address % SECTOR !== 0) throw new CalculatorError('unaligned', 'Unaligned erase.');
    this.#checkWritable(address, SECTOR);
    await this.dfu.selectAlt(this.dfu.alt('Flash'));
    await this.dfu.reset();
    await this.dfu.eraseSector(address);
  }

  async writeFlash(address, data, onProgress) {
    this.#checkWritable(address, data.length);
    await this.dfu.selectAlt(this.dfu.alt('Flash'));
    await this.dfu.download(address, data, onProgress);
  }

  // Ends the DFU session the way nwlink does after installing apps. The calculator then leaves its
  // USB screen and DISCONNECTS (it shows the third-party-apps popup), so it has to be unplugged and
  // plugged back in before it can be used again. The installer no longer calls this after an install;
  // only call it for an explicit "eject" the person asked for, and expect the disconnect event.
  async finish() {
    await this.dfu.selectAlt(this.dfu.alt('Flash'));
    await this.dfu.leave(this.info.apps.flashStart).catch((e) => {
      if (!(e instanceof DfuError)) throw e;
    });
  }
}
