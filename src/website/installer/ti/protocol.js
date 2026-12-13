// SPDX-License-Identifier: GPL-2.0-or-later
// CE-only JavaScript adaptation of Direct USB behavior documented in libticalcs.
// Reference: tilibs 7fa46d59ab0dc48d26ed306641ecb9eb27761456 (see README.md/COPYING).
// libticalcs: Copyright (C) 1999-2005 Romain Lievin and subsequent contributors.
import { TiError, requireTi } from './errors.js';
import { TI_CE_MODELS } from './models.js';
export const join = (...parts) => Uint8Array.from(parts.flatMap(p => Array.from(p)));
export const be16 = n => Uint8Array.of(n >>> 8, n & 255);
export const be32 = n => Uint8Array.of(n >>> 24, n >>> 16 & 255, n >>> 8 & 255, n & 255);
const read32 = b => new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(0);
const ascii = new TextEncoder();
class Cursor {
  constructor(bytes) { this.bytes = bytes; this.p = 0; }
  take(n) { requireTi(n >= 0 && this.p + n <= this.bytes.length); const r = this.bytes.slice(this.p, this.p + n); this.p += n; return r; }
  byte() { return this.take(1)[0]; }
  word() { const b = this.take(2); return b[0] * 256 + b[1]; }
  name() { const n = this.byte(); if (!n) return ''; const b = this.take(n + 1); requireTi(b[n] === 0); return new TextDecoder().decode(b.subarray(0, n)); }
  end() { requireTi(this.p === this.bytes.length); }
}
function values(cursor, max = 64) {
  const count = cursor.word(), map = new Map();
  requireTi(count <= max);
  for (let i = 0; i < count; i++) {
    const id = cursor.word(), status = cursor.byte(); requireTi(!map.has(id));
    map.set(id, status === 0 ? cursor.take(cursor.word()) : null);
  }
  return map;
}
const field = (map, id, length) => { const b = map.get(id); requireTi(b?.length === length, 'unsupported-model'); return b; };
export function parseIdentity(bytes) {
  const cursor = new Cursor(bytes), map = values(cursor); cursor.end();
  // Product 0x13 is the CE family; exact math distinguishes the French model.
  const hardware = field(map, 4, 2), math = field(map, 0x4b, 1)[0];
  requireTi(read32(field(map, 1, 4)) === 0x13 && hardware[0] * 256 + hardware[1] >= 6 && [0, 1].includes(math), 'unsupported-model');
  const model = math ? 'ti83pce' : 'ti84pce';
  const version = id => { const b = map.get(id); return b?.length === 4 && b[0] === 0 ? `${b[1]}.${b[2]}.${b[3]}` : null; };
  let name = TI_CE_MODELS[model].name;
  const reported = map.get(2), productName = reported ? new TextDecoder().decode(reported).replace(/\0+$/, '') : '';
  if (model === 'ti84pce' && /^TI-84 Plus CE-T(?: Python Edition)?$/.test(productName)) name = 'TI-84 Plus CE-T';
  const python = map.get(0x5d);
  if (python?.length === 1 && python[0] === 1) name += model === 'ti83pce' ? ' Edition Python' : ' Python Edition';
  return { model, name, os: version(0xb), boot: version(9) };
}
const attribute = (id, bytes) => join(be16(id), be16(bytes.length), bytes);
const variableType = type => Uint8Array.of(type, 0, 0x0f, 0); // RTS attributes are reversed on the wire.
const wireName = name => { requireTi(/^[A-Za-z][A-Za-z0-9]{0,7}$/.test(name), 'invalid-variable'); return join([0, name.length], ascii.encode(name), [0]); };
export class TiProtocol {
  constructor(transport) { this.transport = transport; this.limit = 250; this.identity = null; this.busy = false; }
  async exclusive(operation) {
    requireTi(!this.busy, 'busy'); this.busy = true;
    try { return await operation(); }
    catch (error) { this.identity = null; void this.transport.close(); throw error; }
    finally { this.busy = false; }
  }
  async rawSend(type, data, terminate = false) {
    requireTi(data.length <= 1024); await this.transport.write(join(be32(data.length), [type], data), { terminate });
  }
  async rawReceive() {
    const header = await this.transport.read(5), size = read32(header);
    requireTi(size <= 1024 && header[4] >= 1 && header[4] <= 5);
    return { type: header[4], data: await this.transport.read(size) };
  }
  async rawAck() {
    let packet = await this.rawReceive();
    if (packet.type === 1) {
      requireTi(packet.data.length === 4);
      const requested = read32(packet.data); requireTi(requested >= 16 && requested <= 1024);
      this.limit = Math.min(requested, this.identity ? 1018 : 250);
      await this.rawSend(2, be32(this.limit)); packet = await this.rawReceive();
    }
    requireTi(packet.type === 5 && packet.data.length === 2 && packet.data[0] === 0xe0 && packet.data[1] === 0);
  }
  async send(type, data = new Uint8Array()) {
    const bytes = join(be32(data.length), be16(type), data);
    for (let p = 0; p < bytes.length;) {
      const chunk = bytes.slice(p, p + this.limit), last = p + chunk.length === bytes.length;
      await this.rawSend(last ? 4 : 3, chunk, last);
      await this.rawAck();
      p += chunk.length;
    }
  }
  async receive() {
    let type, bytes, offset = 0;
    // Every continuation must advance; even a 1-byte fragmentation is bounded by payload size.
    for (let i = 0; i < 65542; i++) {
      const packet = await this.rawReceive(); requireTi([3, 4].includes(packet.type));
      let data = packet.data;
      if (!bytes) {
        requireTi(data.length >= 6); const size = read32(data);
        requireTi(size <= 65535); type = data[4] * 256 + data[5];
        bytes = new Uint8Array(size); data = data.subarray(6);
      }
      requireTi(offset + data.length <= bytes.length && (data.length || packet.type === 4));
      bytes.set(data, offset); offset += data.length;
      if (packet.type === 4) requireTi(offset === bytes.length);
      else requireTi(offset < bytes.length);
      await this.rawSend(5, Uint8Array.of(0xe0, 0));
      if (packet.type === 4) return { type, data: bytes };
    }
    throw new TiError('invalid-packet');
  }
  async expect(type) {
    for (let i = 0; i < 32; i++) {
      const packet = await this.receive();
      if (packet.type === 0xbb00) {
        requireTi(packet.data.length === 4); const ms = Math.min(read32(packet.data) / 1000, 400);
        await new Promise(resolve => setTimeout(resolve, ms)); continue;
      }
      if (packet.type === 0xee00) throw new TiError('device-rejected');
      if (type !== undefined) requireTi(packet.type === type);
      return packet;
    }
    throw new TiError('device-busy');
  }
  async identify() {
    return this.exclusive(async () => {
      await this.rawSend(1, be32(1024));
      const allocation = await this.rawReceive();
      requireTi(allocation.type === 2 && allocation.data.length === 4);
      const size = read32(allocation.data); requireTi(size >= 16 && size <= 1024);
      // Safe family-wide size until CE identity has been confirmed.
      this.limit = Math.min(size, 250);
      await this.send(1, join(be16(3), be16(1), be16(0), be16(0), be16(2000)));
      await this.expect(0x12);
      const ids = [1, 4, 9, 0xb, 0x4b, 2, 0x5d];
      await this.send(7, join(be16(ids.length), ...ids.map(be16)));
      this.identity = parseIdentity((await this.expect(8)).data);
      return { ...this.identity };
    });
  }
  async list() {
    return this.exclusive(async () => {
      requireTi(this.identity, 'not-identified');
      await this.send(9, join(be32(3), be16(1), be16(2), be16(3), [0, 1, 0, 1, 0, 1, 1]));
      const result = [];
      for (let i = 0; i < 4096; i++) {
        const packet = await this.expect();
        if (packet.type === 0xdd00) return result;
        requireTi(packet.type === 0xa);
        const cursor = new Cursor(packet.data), folder = cursor.name(), name = cursor.name(), attrs = values(cursor); cursor.end();
        const type = field(attrs, 2, 4)[3], size = read32(field(attrs, 1, 4)), archived = field(attrs, 3, 1)[0] !== 0;
        result.push({ folder, name, type, size, archived });
      }
      throw new TiError('invalid-packet');
    });
  }
  async readVariable(variable) {
    return this.exclusive(async () => {
      requireTi(this.identity, 'not-identified');
      await this.send(0xc, join(wireName(variable.name), [1, 255, 255, 255, 255], be16(3), be16(3), be16(8), be16(1),
        be16(1), attribute(0x11, variableType(variable.type)), [0, 0]));
      const header = new Cursor((await this.expect(0xa)).data), folder = header.name(), name = header.name(), attrs = values(header); header.end();
      requireTi(folder === '' && name === variable.name);
      const bytes = (await this.expect(0xd)).data;
      requireTi(bytes.length === read32(field(attrs, 1, 4)));
      return bytes;
    });
  }
  async sendVariable(variable) {
    return this.exclusive(async () => {
      requireTi(this.identity, 'not-identified');
      requireTi([5, 6, 0x15].includes(variable.type) && variable.data.length >= 2 && variable.data.length <= 65535, 'invalid-variable');
      await this.send(0xb, join(wireName(variable.name), be32(variable.data.length), [1], be16(3),
        attribute(2, variableType(variable.type)), attribute(3, [variable.archived ? 1 : 0]), attribute(8, [variable.version, 0, 0, 0])));
      await this.expect(0xaa00);
      await this.send(0xd, variable.data); await this.expect(0xaa00);
      await this.send(0xdd00);
      await new Promise(resolve => setTimeout(resolve, 50));
      return { evidence: 'device-acknowledged' };
    });
  }
}
