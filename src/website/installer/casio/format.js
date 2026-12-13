// What a Casio add-in file looks like, so the installer refuses anything that is not one before it writes a byte.
//
// Both formats start with the 8 bytes "USBPower" with every bit flipped, then a type byte, then (at 0x10) the
// file size, big endian and also flipped. Read from the 10 files our own builds make (other-calcs/dist), so a
// file that doesn't match is not one of ours. The calculator checks more (a checksum at the end); we don't
// try to: the catalog's sha256 already says the bytes are the ones that were built.

export const MAGIC = Uint8Array.from('USBPower', (c) => ~c.charCodeAt(0) & 0xff);

export const FORMATS = {
  g3a: { model: 'graph90e', typeByte: 0xd3, label: 'Graph 90+E add-in' },
  g1a: { model: 'graph35e2', typeByte: 0x0c, label: 'Graph 35+E II add-in' },
};

export const MODELS = {
  graph90e: { ext: 'g3a', label: 'Graph 90+E' },
  graph35e2: { ext: 'g1a', label: 'Graph 35+E II' },
};

const MIN_SIZE = 0x200;

// { ok: true } or { ok: false, reason } for file `bytes` that should be a `ext` (g3a or g1a) add-in.
export function checkAddin(bytes, ext) {
  const f = FORMATS[ext];
  if (!f) return { ok: false, reason: `.${ext} is not an add-in extension` };
  if (!(bytes instanceof Uint8Array) || bytes.length < MIN_SIZE) return { ok: false, reason: 'the file is too short' };
  for (let i = 0; i < MAGIC.length; i++) if (bytes[i] !== MAGIC[i]) return { ok: false, reason: 'not a Casio add-in (no header)' };
  if (bytes[8] !== f.typeByte) return { ok: false, reason: `this is not a ${f.label} (wrong type byte)` };
  const size = ~new DataView(bytes.buffer, bytes.byteOffset, bytes.length).getUint32(0x10, false) >>> 0;
  if (size !== bytes.length) return { ok: false, reason: `the header says ${size} bytes, the file has ${bytes.length}` };
  return { ok: true };
}

// Extensions a calculator's storage memory normally holds: add-ins, their data, eActivities, Python scripts and
// our save files. A folder with other kinds of files is probably not a calculator (a Downloads folder, say).
const CALCULATOR_EXT = /\.(g1[aemrlp]|g3[abemrlp]|py|sav)$/i;
export const looksLikeCalculatorFile = (name) => CALCULATOR_EXT.test(name);

// Which calculator a drive is, from the add-ins already on it: exactly one kind present means that model.
export function guessModel(names) {
  const g3a = names.some((n) => /\.g3a$/i.test(n));
  const g1a = names.some((n) => /\.g1a$/i.test(n));
  if (g3a && !g1a) return 'graph90e';
  if (g1a && !g3a) return 'graph35e2';
  return null;
}
