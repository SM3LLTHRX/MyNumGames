// Writes the student's choices into the NumSolve calculator app before it is sent (apps/solve/native/src/sv.h,
// sv_config): the class, the theme, the angle unit, the detail level... so the app opens ready, without its
// first-launch screens. Only the 24-byte .rodata.numsolve_config section of our ARM ELF changes.

const MAGIC = [0x4e, 0x53, 0x43, 0x46, 0x47, 0x30, 0x31, 0];   // "NSCFG01\0"
const SECTION = '.rodata.numsolve_config';
const SIZE = 24;

function fail() { throw new Error('templateInvalid'); }

export function configSection(nwa) {
  if (!(nwa instanceof Uint8Array) || nwa.length < 52 || nwa.length > 2 * 1024 * 1024) fail();
  const v = new DataView(nwa.buffer, nwa.byteOffset, nwa.byteLength);
  const u16 = (a) => v.getUint16(a, true), u32 = (a) => v.getUint32(a, true);
  if (u32(0) !== 0x464c457f || nwa[4] !== 1 || nwa[5] !== 1 || u16(18) !== 40) fail();
  const table = u32(32), entry = u16(46), count = u16(48), names = u16(50);
  if (entry !== 40 || names >= count || table + count * entry > nwa.length) fail();
  const strtab = u32(table + names * entry + 16);
  const want = new TextEncoder().encode(SECTION + '\0');
  let found = null;
  for (let i = 1; i < count; i++) {
    const e = table + i * entry;
    const at = strtab + u32(e);
    if (at + want.length > nwa.length) continue;
    if (want.every((b, k) => nwa[at + k] === b)) {
      if (found) fail();
      found = { offset: u32(e + 16), length: u32(e + 20) };
    }
  }
  if (!found || found.length !== SIZE || found.offset + SIZE > nwa.length) fail();
  if (!MAGIC.every((b, k) => nwa[found.offset + k] === b)) fail();
  return found.offset;
}

// cfg: { level: index in the curriculum's levels (chapters.h order), theme: 'dark'|'light', angle: 'rad'|'deg',
//        detail: 0..2, decimals: 2..6, learn: bool, exactFirst: bool, complex: bool }
export function configure(template, cfg) {
  const out = new Uint8Array(template);
  const at = configSection(out);
  const clamp = (n, lo, hi, d) => (Number.isInteger(n) && n >= lo && n <= hi ? n : d);
  out[at + 8] = 1;                                         // set: chosen on the website
  out[at + 9] = clamp(cfg.level, 0, 254, 0xff);
  out[at + 10] = cfg.theme === 'light' ? 1 : 0;
  out[at + 11] = cfg.angle === 'deg' ? 1 : 0;
  out[at + 12] = clamp(cfg.detail, 0, 2, 0);
  out[at + 13] = clamp(cfg.decimals, 2, 6, 4);
  out[at + 14] = cfg.learn ? 1 : 0;
  out[at + 15] = cfg.exactFirst === false ? 0 : 1;
  out[at + 16] = cfg.complex ? 1 : 0;
  return out;
}
