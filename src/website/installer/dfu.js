// Minimal WebUSB DfuSe client for NumWorks calculators.
// Protocol: USB DFU 1.1 + ST's DfuSe extensions (set address / erase commands),
// as implemented by Epsilon's shared/ion/src/device/shared/usb/dfu_interface.cpp.

const DETACH = 0, DNLOAD = 1, UPLOAD = 2, GETSTATUS = 3, CLRSTATUS = 4, ABORT = 6;
const CMD_SET_ADDRESS = 0x21, CMD_ERASE = 0x41;

export const State = {
  dfuIDLE: 2, dfuDNLOAD_SYNC: 3, dfuDNBUSY: 4, dfuDNLOAD_IDLE: 5,
  dfuMANIFEST_SYNC: 6, dfuMANIFEST: 7, dfuMANIFEST_WAIT_RESET: 8,
  dfuUPLOAD_IDLE: 9, dfuERROR: 10,
};

// Epsilon's wTransferSize. Its read/write address is (wValue - 2) * 2048 + pointer,
// so blocks must be exactly this size (except the last).
export const BLOCK = 2048;

export class DfuError extends Error {}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// "@Flash/0x90030000/61*064Kg,64*064Kg" -> { name, segments: [{ start, end, sectorSize, readable, erasable, writable }] }
export function parseMemoryMap(desc) {
  if (!desc || !desc.startsWith('@')) return null;
  const parts = desc.slice(1).split('/');
  const name = parts[0].trim();
  const segments = [];
  for (let i = 1; i + 1 < parts.length; i += 2) {
    let addr = parseInt(parts[i], 16);
    for (const spec of parts[i + 1].split(',')) {
      const m = /^\s*(\d+)\*(\d+)\s*([ KM])\s*([a-g])/.exec(spec);
      if (!m) throw new DfuError(`Unreadable memory map: ${desc}`);
      const unit = { ' ': 1, K: 1024, M: 1024 * 1024 }[m[3]];
      const sectorSize = parseInt(m[2], 10) * unit;
      const count = parseInt(m[1], 10);
      const perms = m[4].charCodeAt(0) - 96; // a=1 .. g=7
      segments.push({
        start: addr, end: addr + count * sectorSize, sectorSize,
        readable: !!(perms & 1), erasable: !!(perms & 2), writable: !!(perms & 4),
      });
      addr += count * sectorSize;
    }
  }
  return { name, segments };
}

export class Dfu {
  constructor(usbDevice) {
    this.device = usbDevice;
    this.interfaceNumber = 0;
    this.alternates = []; // [{ alternateSetting, name, map }]
    this.currentAlt = null;
  }

  async open() {
    const d = this.device;
    if (!d.opened) await d.open();
    if (d.configuration === null) await d.selectConfiguration(1);
    const intf = d.configuration.interfaces.find((i) =>
      i.alternates.some((a) => a.interfaceClass === 0xfe && a.interfaceSubclass === 1));
    if (!intf) throw new DfuError('This USB device has no DFU interface');
    this.interfaceNumber = intf.interfaceNumber;
    await d.claimInterface(this.interfaceNumber);

    let names = intf.alternates.map((a) => a.interfaceName);
    if (names.some((n) => !n)) names = await this.#readInterfaceNames(intf.alternates.length);
    this.alternates = intf.alternates.map((a, i) => ({
      alternateSetting: a.alternateSetting,
      name: names[i] || '',
      map: parseMemoryMap(names[i] || ''),
    }));
  }

  async close() {
    try { await this.device.close(); } catch { /* already gone */ }
  }

  // Alternate setting whose memory map is named `name` ("Flash" or "SRAM").
  alt(name) {
    const a = this.alternates.find((x) => x.map && x.map.name === name);
    if (!a) throw new DfuError(`Calculator exposes no "${name}" memory`);
    return a;
  }

  async selectAlt(alt) {
    if (this.currentAlt === alt.alternateSetting) return;
    await this.device.selectAlternateInterface(this.interfaceNumber, alt.alternateSetting);
    this.currentAlt = alt.alternateSetting;
  }

  // Some browsers leave interfaceName empty: read the string descriptors ourselves.
  async #readInterfaceNames(count) {
    const conf = await this.#getDescriptor(0x02, 0, 0, 512);
    const indexes = [];
    for (let i = 0; i < conf.byteLength && conf.getUint8(i) > 0; i += conf.getUint8(i)) {
      if (conf.getUint8(i + 1) === 0x04 && conf.getUint8(i + 2) === this.interfaceNumber) {
        indexes[conf.getUint8(i + 3)] = conf.getUint8(i + 8); // bAlternateSetting -> iInterface
      }
    }
    const names = [];
    for (let alt = 0; alt < count; alt++) {
      if (!indexes[alt]) { names.push(''); continue; }
      const s = await this.#getDescriptor(0x03, indexes[alt], 0x0409, 255);
      let str = '';
      for (let i = 2; i + 1 < s.getUint8(0); i += 2) str += String.fromCharCode(s.getUint16(i, true));
      names.push(str);
    }
    return names;
  }

  async #getDescriptor(type, index, langId, length) {
    const r = await this.device.controlTransferIn({
      requestType: 'standard', recipient: 'device', request: 6,
      value: (type << 8) | index, index: langId,
    }, length);
    if (r.status !== 'ok') throw new DfuError('Could not read USB descriptor');
    return r.data;
  }

  async #out(request, value, data) {
    const r = await this.device.controlTransferOut({
      requestType: 'class', recipient: 'interface', request, value, index: this.interfaceNumber,
    }, data);
    if (r.status !== 'ok') throw new DfuError(`DFU request ${request} failed (${r.status})`);
  }

  async #in(request, value, length) {
    const r = await this.device.controlTransferIn({
      requestType: 'class', recipient: 'interface', request, value, index: this.interfaceNumber,
    }, length);
    if (r.status !== 'ok') throw new DfuError(`DFU request ${request} failed (${r.status})`);
    return r.data;
  }

  async getStatus() {
    const d = await this.#in(GETSTATUS, 0, 6);
    return {
      status: d.getUint8(0),
      pollTimeout: d.getUint8(1) | (d.getUint8(2) << 8) | (d.getUint8(3) << 16),
      state: d.getUint8(4),
    };
  }

  async clearStatus() { await this.#out(CLRSTATUS, 0); }
  async abort() { await this.#out(ABORT, 0); }

  // Bring the device back to dfuIDLE from whatever state a previous session left it in.
  async reset() {
    let s = await this.getStatus();
    if (s.state === State.dfuERROR) { await this.clearStatus(); s = await this.getStatus(); }
    if (s.state !== State.dfuIDLE) { await this.abort(); s = await this.getStatus(); }
    if (s.state !== State.dfuIDLE) throw new DfuError(`Calculator stuck in DFU state ${s.state}`);
  }

  async #pollUntilIdle(timeoutMs = 15000) {
    const deadline = Date.now() + timeoutMs;
    let s = await this.getStatus();
    while (s.state === State.dfuDNBUSY || s.state === State.dfuDNLOAD_SYNC) {
      if (Date.now() > deadline) throw new DfuError('Calculator did not answer in time');
      await sleep(Math.max(s.pollTimeout, 5));
      s = await this.getStatus();
    }
    if (s.status !== 0 || s.state === State.dfuERROR) {
      await this.clearStatus().catch(() => {});
      throw new DfuError(`Calculator refused the operation (status ${s.status}, state ${s.state})`);
    }
    return s;
  }

  async #command(cmd, address) {
    const buf = new Uint8Array(5);
    buf[0] = cmd;
    new DataView(buf.buffer).setUint32(1, address, true);
    await this.#out(DNLOAD, 0, buf);
    await this.#pollUntilIdle();
  }

  async setAddress(address) { await this.#command(CMD_SET_ADDRESS, address); }
  async eraseSector(address) { await this.#command(CMD_ERASE, address); }

  // Read `length` bytes from `address` on the currently selected alternate.
  async upload(address, length) {
    await this.reset();
    await this.setAddress(address);
    await this.abort(); // DfuSe: leave dfuDNLOAD_IDLE before UPLOAD
    const out = new Uint8Array(length);
    for (let off = 0, block = 0; off < length; off += BLOCK, block++) {
      const n = Math.min(BLOCK, length - off);
      const d = await this.#in(UPLOAD, 2 + block, n);
      if (d.byteLength !== n) throw new DfuError(`Short read at 0x${(address + off).toString(16)}`);
      out.set(new Uint8Array(d.buffer, d.byteOffset, n), off);
    }
    await this.abort();
    return out;
  }

  // Write `data` at `address` (sectors must already be erased).
  async download(address, data, onProgress) {
    await this.reset();
    for (let off = 0; off < data.length; off += BLOCK) {
      const chunk = data.subarray(off, Math.min(off + BLOCK, data.length));
      await this.setAddress(address + off);
      await this.#out(DNLOAD, 2, chunk);
      await this.#pollUntilIdle();
      onProgress?.(Math.min(off + BLOCK, data.length), data.length);
    }
  }

  // DfuSe "leave": zero-length download after setting the address. Epsilon ignores the jump when the
  // address is inside the apps region (what nwlink does after installing apps).
  async leave(address) {
    await this.reset();
    await this.setAddress(address);
    await this.#out(DNLOAD, 0, new Uint8Array(0));
    try { await this.getStatus(); } catch { /* the device may detach right away */ }
  }

  async detach() { await this.#out(DETACH, 1000).catch(() => {}); }
}
