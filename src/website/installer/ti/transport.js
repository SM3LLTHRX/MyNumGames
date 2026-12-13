// SPDX-License-Identifier: GPL-2.0-or-later
import { TiError, requireTi } from './errors.js';
// These identify the Direct USB family, not a CE model. See ti/README.md provenance.
export const TI_FILTERS = [{ vendorId: 0x0451, productId: 0xe003 }, { vendorId: 0x0451, productId: 0xe008 }];
export function discoverInterface(device) {
  const candidates = [];
  for (const config of device.configurations || []) for (const iface of config.interfaces) for (const alt of iface.alternates) {
    if (alt.interfaceClass !== 0xff) continue;
    const ins = alt.endpoints.filter(e => e.type === 'bulk' && e.direction === 'in' && e.packetSize > 0);
    const outs = alt.endpoints.filter(e => e.type === 'bulk' && e.direction === 'out' && e.packetSize > 0);
    if (ins.length === 1 && outs.length === 1) candidates.push({ configuration: config.configurationValue,
      interface: iface.interfaceNumber, alternate: alt.alternateSetting, in: ins[0], out: outs[0] });
  }
  requireTi(candidates.length === 1, 'unsupported-interface');
  return candidates[0];
}
export class TiTransport {
  #closing;
  static supported(usb = globalThis.navigator?.usb) { return !!usb?.requestDevice; }
  // The picker is invoked synchronously, before the first await (user activation).
  static async pick({ usb = globalThis.navigator?.usb, timeout = 15000 } = {}) {
    requireTi(this.supported(usb), 'webusb-unavailable');
    let device;
    try { device = await usb.requestDevice({ filters: TI_FILTERS }); }
    catch (error) { throw new TiError(error.name === 'NotFoundError' ? 'picker-cancelled' : 'usb-permission'); }
    return this.open(device, { usb, timeout });
  }
  static async open(device, { usb = globalThis.navigator?.usb, timeout = 15000 } = {}) {
    requireTi(TI_FILTERS.some(f => device.vendorId === f.vendorId && device.productId === f.productId), 'unsupported-device');
    const layout = discoverInterface(device), transport = new TiTransport(device, layout, usb, timeout);
    try {
      await transport.io(() => device.open());
      if (device.configuration?.configurationValue !== layout.configuration) await transport.io(() => device.selectConfiguration(layout.configuration));
      await transport.io(() => device.claimInterface(layout.interface));
      await transport.io(() => device.selectAlternateInterface(layout.interface, layout.alternate));
      return transport;
    } catch (error) { await transport.close(); throw error; }
  }
  constructor(device, layout, usb, timeout = 15000) {
    this.device = device; this.layout = layout; this.usb = usb; this.timeout = timeout;
    this.closed = false; this.buffer = new Uint8Array(); this.pending = new Set();
    this.disconnect = event => { if (event.device === device) void this.close('disconnected'); };
    usb?.addEventListener?.('disconnect', this.disconnect);
  }
  async io(operation) {
    requireTi(!this.closed, 'disconnected');
    let timer, rejectPending;
    const stopped = new Promise((_, reject) => {
      rejectPending = reject;
      this.pending.add(reject);
      timer = setTimeout(() => { void this.close('timeout'); }, this.timeout);
    });
    try { return await Promise.race([Promise.resolve().then(() => {
      requireTi(!this.closed, 'disconnected');
      return operation();
    }), stopped]); }
    catch (error) {
      const result = error instanceof TiError ? error : new TiError('usb-access', 'USB operation failed; close other calculator apps and reconnect.');
      void this.close(result.code);
      throw result;
    } finally { clearTimeout(timer); this.pending.delete(rejectPending); }
  }
  async write(bytes, { terminate = false } = {}) {
    requireTi(bytes.length <= 65541, 'invalid-packet');
    let offset = 0;
    do {
      const part = bytes.subarray(offset), result = await this.io(() => this.device.transferOut(this.layout.out.endpointNumber, part));
      requireTi(result.status === 'ok' && Number.isInteger(result.bytesWritten) && result.bytesWritten <= part.length &&
        (result.bytesWritten > 0 || bytes.length === 0), 'usb-transfer');
      offset += result.bytesWritten;
    } while (offset < bytes.length);
    if (terminate && bytes.length > 0 && bytes.length % this.layout.out.packetSize === 0) await this.write(new Uint8Array());
  }
  async read(length) {
    requireTi(Number.isInteger(length) && length >= 0 && length <= 65541, 'invalid-packet');
    let empty = 0;
    while (this.buffer.length < length) {
      const result = await this.io(() => this.device.transferIn(this.layout.in.endpointNumber, this.layout.in.packetSize));
      requireTi(result.status === 'ok' && result.data, 'usb-transfer');
      const chunk = new Uint8Array(result.data.buffer, result.data.byteOffset, result.data.byteLength);
      requireTi(chunk.length <= this.layout.in.packetSize && this.buffer.length + chunk.length <= 65541, 'invalid-packet');
      requireTi(chunk.length || ++empty <= 8, 'usb-transfer');
      const joined = new Uint8Array(this.buffer.length + chunk.length);
      joined.set(this.buffer); joined.set(chunk, this.buffer.length); this.buffer = joined;
    }
    const bytes = this.buffer.slice(0, length); this.buffer = this.buffer.slice(length); return bytes;
  }
  async close(code = 'disconnected') {
    if (this.closed) return this.#closing;
    this.closed = true;
    this.usb?.removeEventListener?.('disconnect', this.disconnect);
    for (const reject of this.pending) reject(new TiError(code));
    this.pending.clear(); this.buffer = new Uint8Array();
    // Closing cancels in-flight USB transfers; never reset the calculator or replay a write.
    this.#closing = Promise.resolve().then(() => this.device.close()).catch(() => { /* unplugged or never opened */ });
    return this.#closing;
  }
  diagnostic() {
    return { vendorId: this.device.vendorId, productId: this.device.productId, configuration: this.layout.configuration,
      interface: this.layout.interface, alternate: this.layout.alternate,
      endpointIn: this.layout.in.endpointNumber, endpointOut: this.layout.out.endpointNumber };
  }
}
