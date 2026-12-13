// SPDX-License-Identifier: GPL-2.0-or-later
// Strict parser for the single-variable TI files and ZIP bundles produced by release.py.
import { requireTi, sha256 } from './errors.js';
const text = bytes => new TextDecoder('utf-8', { fatal: true }).decode(bytes);
const MAX_BUNDLE = 1024 * 1024;
export function parseVariable(input) {
  const bytes = new Uint8Array(input);
  requireTi(bytes.length >= 74 && bytes.length <= 65592, 'invalid-variable');
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  requireTi(text(bytes.subarray(0, 11)) === '**TI83F*\x1a\x0a\x00', 'invalid-variable');
  const section = v.getUint16(53, true), length = v.getUint16(57, true);
  requireTi(section + 57 === bytes.length && section === length + 17, 'invalid-variable');
  requireTi(v.getUint16(55, true) === 13 && v.getUint16(70, true) === length, 'invalid-variable');
  const type = bytes[59];
  requireTi([0x05, 0x06, 0x15].includes(type), 'unsupported-variable');
  const nameBytes = bytes.subarray(60, 68), end = nameBytes.indexOf(0);
  const name = text(nameBytes.subarray(0, end < 0 ? 8 : end));
  requireTi(/^[A-Za-z][A-Za-z0-9]{0,7}$/.test(name), 'invalid-variable');
  if (end >= 0) requireTi(nameBytes.subarray(end).every(x => x === 0), 'invalid-variable');
  requireTi([0, 0x80].includes(bytes[69]), 'invalid-variable');
  requireTi(length >= 2 && v.getUint16(72, true) + 2 === length, 'invalid-variable');
  let sum = 0;
  for (let i = 55; i < bytes.length - 2; i++) sum = (sum + bytes[i]) & 65535;
  requireTi(sum === v.getUint16(bytes.length - 2, true), 'checksum');
  return { name, type, version: bytes[68], archived: bytes[69] === 0x80, data: bytes.slice(72, -2) };
}
export function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
async function inflateRaw(bytes, limit) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader(), chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.length;
      requireTi(total <= limit, 'invalid-bundle');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
  return result;
}
export async function parseBundle(input, { expectedHash, inflate = inflateRaw } = {}) {
  const bytes = new Uint8Array(input);
  requireTi(bytes.length >= 22 && bytes.length <= MAX_BUNDLE, 'invalid-bundle');
  requireTi(/^[a-f0-9]{64}$/.test(expectedHash || ''), 'missing-hash');
  requireTi(await sha256(bytes) === expectedHash, 'hash-mismatch');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = i => view.getUint16(i, true), u32 = i => view.getUint32(i, true);
  // Release bundles have no ZIP comment, multidisk records, encryption or ZIP64.
  const eocd = bytes.length - 22;
  requireTi(u32(eocd) === 0x06054b50 && u16(eocd + 20) === 0, 'invalid-bundle');
  const count = u16(eocd + 10), directory = u32(eocd + 16);
  requireTi(u16(eocd + 4) === 0 && u16(eocd + 6) === 0 && count === u16(eocd + 8), 'invalid-bundle');
  requireTi(count === 7 && directory + u32(eocd + 12) === eocd, 'invalid-bundle');
  const entries = new Map(), ranges = [];
  let p = directory, total = 0;
  for (let i = 0; i < count; i++) {
    requireTi(p + 46 <= eocd && u32(p) === 0x02014b50, 'invalid-bundle');
    const flags = u16(p + 8), method = u16(p + 10), crc = u32(p + 16);
    const compressed = u32(p + 20), size = u32(p + 24), nameSize = u16(p + 28);
    const next = p + 46 + nameSize + u16(p + 30) + u16(p + 32), local = u32(p + 42);
    requireTi(next <= eocd && u16(p + 34) === 0 && (flags & ~0x0808) === 0 && [0, 8].includes(method), 'invalid-bundle');
    const name = text(bytes.subarray(p + 46, p + 46 + nameSize));
    requireTi(/^(METADATA|_CHECKSUM|[A-Za-z0-9]{1,8}\.8x[pv])$/.test(name) && !entries.has(name), 'invalid-bundle');
    requireTi(local + 30 <= directory && u32(local) === 0x04034b50, 'invalid-bundle');
    const start = local + 30 + u16(local + 26) + u16(local + 28), end = start + compressed;
    requireTi(end <= directory && u16(local + 6) === flags && u16(local + 8) === method, 'invalid-bundle');
    requireTi(text(bytes.subarray(local + 30, local + 30 + u16(local + 26))) === name, 'invalid-bundle');
    requireTi(!ranges.some(([a, b]) => local < b && end > a), 'invalid-bundle');
    ranges.push([local, end]);
    total += size;
    requireTi(size <= 65592 && total <= MAX_BUNDLE, 'invalid-bundle');
    const data = method === 0 ? bytes.slice(start, end) : await inflate(bytes.slice(start, end), size);
    requireTi(data.length === size && crc32(data) === crc, 'checksum');
    entries.set(name, data);
    p = next;
  }
  requireTi(p === eocd, 'invalid-bundle');
  const metadata = text(entries.get('METADATA') || new Uint8Array());
  requireTi(metadata.includes('bundle_identifier:TI Bundle\r\n') && metadata.includes('bundle_target_device:83CE\r\n'), 'unsupported-bundle');
  const libraries = ['libload', 'graphx', 'keypadc', 'fileioc'].map(name => {
    const file = `${name}.8xv`;
    requireTi(entries.has(file), 'missing-dependency');
    const variable = parseVariable(entries.get(file));
    requireTi(variable.type === 0x15 && variable.name.toLowerCase() === name, 'invalid-variable');
    return { ...variable, file, role: 'library' };
  });
  const programs = [...entries.keys()].filter(name => name.endsWith('.8xp'));
  requireTi(programs.length === 1, 'invalid-bundle');
  const game = parseVariable(entries.get(programs[0]));
  requireTi([5, 6].includes(game.type) && programs[0] === `${game.name}.8xp`, 'invalid-variable');
  return [...libraries, { ...game, file: programs[0], role: 'game' }];
}
