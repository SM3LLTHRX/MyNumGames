// Reads what NumRise leaves on the calculator. Layouts are defined in games/numrise/src/runlog.h; the tests in
// test/format.test.mjs build files the same way the C code does, so the two cannot drift apart unnoticed.
//
//   Epsilon storage:  [0xEE0BDDBA][records ...][0xEE0BDDBA]; a record is u16 size (itself included),
//                     "name.ext\0", content; a zero size ends the list.
//   numrise_log.sav:  u32 magic "NRL1", u16 version, u16 size, then 3 slots of 28 + 3072 bytes:
//                     u8 used, u8 ver, u16 cseed, u32 seed, u32 ticks, u32 score, u16 floor, u16 len,
//                     u32 stamp, u32 crc, u8 data[3072]. All little endian.

export const STORAGE_MAGIC = 0xee0bddba;
export const LOG_MAGIC = 0x314c524e; // "NRL1"
export const LOG_FILE = 'numrise_log.sav';
export const LOG_SLOTS = 3;
export const LOG_BYTES = 3072;
export const SLOT_HEADER = 28;
export const SLOT_SIZE = SLOT_HEADER + LOG_BYTES;
export const LOG_FILE_SIZE = 8 + LOG_SLOTS * SLOT_SIZE;
const SLOT_CRC_AT = 24;

// ---- Epsilon's file system ----

// `bytes` starts at the record area (just after the head magic). Returns Map(name -> content). Stops at the
// first thing that does not look right and returns what it had, so a damaged tail never hides the saves before it.
export function parseRecords(bytes) {
  const out = new Map();
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 0;
  while (p + 2 <= bytes.length) {
    const size = dv.getUint16(p, true);
    if (size === 0) break;
    if (size < 4 || p + size > bytes.length) break;
    let q = p + 2;
    while (q < p + size && bytes[q] !== 0) q++;
    if (q >= p + size) break; // no terminator for the name
    const name = String.fromCharCode(...bytes.subarray(p + 2, q));
    out.set(name, bytes.slice(q + 1, p + size));
    p += size;
  }
  return out;
}

// The whole storage block as read from the calculator: head magic, `size` bytes of records, foot magic.
export function recordsFromStorage(block, size) {
  const dv = new DataView(block.buffer, block.byteOffset, block.byteLength);
  if (block.length < size + 8 || dv.getUint32(0, true) !== STORAGE_MAGIC || dv.getUint32(size + 4, true) !== STORAGE_MAGIC) return null;
  return parseRecords(block.subarray(4, 4 + size));
}

// ---- numrise_log.sav ----

export function fnv1a(bytes, from, to, h = 2166136261) {
  for (let i = from; i < to; i++) h = Math.imul(h ^ bytes[i], 16777619) >>> 0;
  return h >>> 0;
}

// -> { slots: [{ index, used, ver, cseed, seed, ticks, score, floor, len, stamp, crc, crcOk, data }] } or null.
export function parseLogFile(bytes) {
  if (bytes.length !== LOG_FILE_SIZE) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== LOG_MAGIC || dv.getUint16(4, true) !== 1 || dv.getUint16(6, true) !== LOG_FILE_SIZE) return null;
  const slots = [];
  for (let i = 0; i < LOG_SLOTS; i++) {
    const at = 8 + i * SLOT_SIZE;
    const len = dv.getUint16(at + 18, true);
    const slot = {
      index: i, used: bytes[at] === 1, ver: bytes[at + 1], cseed: dv.getUint16(at + 2, true),
      seed: dv.getUint32(at + 4, true), ticks: dv.getUint32(at + 8, true), score: dv.getUint32(at + 12, true),
      floor: dv.getUint16(at + 16, true), len, stamp: dv.getUint32(at + 20, true), crc: dv.getUint32(at + SLOT_CRC_AT, true),
      crcOk: false, data: new Uint8Array(0),
    };
    if (len <= LOG_BYTES) {
      slot.data = bytes.slice(at + SLOT_HEADER, at + SLOT_HEADER + len);
      const h = fnv1a(bytes, at, at + SLOT_CRC_AT);
      slot.crcOk = fnv1a(bytes, at + SLOT_HEADER, at + SLOT_HEADER + len, h) === slot.crc;
    }
    slots.push(slot);
  }
  return { slots };
}

// ---- the input log (runlog.h) ----

// -> [{ held, edge, run }] with held bit 0 left, 1 right, 2 jump; or null when the bytes are not a valid log.
// Every token is a byte; a high nibble of 15 is followed by a LEB128 varint with the rest of the run length.
export function decodeTokens(data) {
  const tokens = [];
  let p = 0;
  while (p < data.length) {
    const b = data[p++];
    let run = (b >> 4) + 1;
    if ((b >> 4) === 15) {
      let extra = 0, shift = 0, more = true;
      for (let n = 0; more; n++) {
        if (p >= data.length || n > 4) return null;
        const v = data[p++];
        extra += (v & 0x7f) * 2 ** shift;
        shift += 7;
        more = (v & 0x80) !== 0;
      }
      run += extra;
    }
    tokens.push({ held: b & 7, edge: (b >> 3) & 1, run });
  }
  return tokens;
}

export function totalTicks(tokens) {
  let n = 0;
  for (const t of tokens) n += t.run;
  return n;
}

// The bytes the game's recorder writes for a list of tokens (runlog.c flush()): the shortest run length, always.
export function encodeTokens(tokens) {
  const out = [];
  for (const { held, edge, run } of tokens) {
    const v = run - 1;
    out.push(held | (edge << 3) | (Math.min(v, 15) << 4));
    if (v >= 15) {
      let rest = v - 15;
      while (rest >= 0x80) { out.push((rest & 0x7f) | 0x80); rest = Math.floor(rest / 128); }
      out.push(rest);
    }
  }
  return Uint8Array.from(out);
}

// The same inputs can be written in many ways: one run cut in two, a run length padded with empty varint bytes.
// The recorder writes exactly one of them (runlog.c runlog_tick()): a new token only when the held keys change or
// jump is pressed again. This returns that one form, so every way of writing a climb gets the same identity.
export function canonicalTokens(tokens) {
  const out = [];
  for (const t of tokens) {
    const last = out[out.length - 1];
    if (last && !t.edge && t.held === last.held) last.run += t.run;
    else out.push({ held: t.held, edge: t.edge, run: t.run });
  }
  return out;
}

// True when `data` is byte for byte what the recorder writes for these inputs. A file from a calculator or from the
// browser player always is (both run runlog.c); one that is not was written or edited by something else. Jump can
// only be "just pressed" on a tick where it is held, so an edge without the jump key is not a recorder's token either.
export function isRecorderForm(data, tokens = decodeTokens(data)) {
  if (!tokens || tokens.some((t) => t.edge && !(t.held & 4))) return false;
  const bytes = encodeTokens(canonicalTokens(tokens));
  return bytes.length === data.length && bytes.every((b, i) => b === data[i]);
}

// The bytes a log is known by: version, challenge code, tower seed, length, then the inputs in the recorder's form.
// Its sha256 is the log's identity and the blob is what is stored for review. For a file the game wrote, these are
// the file's own bytes; a re-encoded copy of the same climb gets the same blob, so it cannot pass for another climb.
export function canonicalLog(slot, tokens = decodeTokens(slot.data)) {
  const data = tokens ? encodeTokens(canonicalTokens(tokens)) : slot.data;
  const out = new Uint8Array(11 + data.length);
  const dv = new DataView(out.buffer);
  out[0] = slot.ver;
  dv.setUint16(1, slot.cseed, true);
  dv.setUint32(3, slot.seed, true);
  dv.setUint32(7, slot.ticks, true);
  out.set(data, 11);
  return out;
}
