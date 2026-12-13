// nwa-link.js: links a NumWorks .nwa app (an ARM ELF relocatable object) at a
// given flash address and returns the flat binary, without nwlink or GNU ld.
//
// The output is meant to be byte-identical to
//   nwlink nwa-bin app.nwa app.bin --flash-start .. --flash-length ..
//          --ram-start .. --ram-length .. --trampoline-start .. [--external-data ..]
// (nwlink 1.0.0, which runs GNU ld 2.38 with `--gc-sections
// --allow-multiple-definition` and then `objcopy -O binary`). This module
// re-implements only the parts of that link our apps need, and throws
// NwaLinkError for anything else instead of guessing.
//
// Linker script layout reproduced here:
//   FLASH: .eadk_app_info (32-byte header) | .rodata.eadk_app_name |
//          .rodata.eadk_app_icon | .text (.text, .text.*) |
//          .rodata (.rodata, .rodata.*) [_eadk_app_end] | .ARM.exidx (orphan) |
//          .data load image
//   RAM:   .data | .bss | heap up to the end of RAM
// Header words: 0xDEC0BEBA, API level, name offset, icon size, icon offset,
// entry offset (_start, Thumb bit cleared), app end offset, 0xDEC0BEBA.
//
// Besides the app, the link pulls in a small runtime object (RUNTIME below):
// _start (copies .data, clears .bss, jumps to main), the eadk_* functions
// (svc calls into the firmware; eadk_display_draw_string goes through the
// userland trampoline table), and newlib syscall stubs. It is listed first, so
// with --allow-multiple-definition its definitions win over the app's.
//
// Runs in browsers and Node 18+, no dependencies.

export class NwaLinkError extends Error {
  constructor(message) {
    super(message);
    this.name = 'NwaLinkError';
  }
}

const fail = (message) => {
  throw new NwaLinkError(message);
};

// ELF constants
const SHT_PROGBITS = 1;
const SHT_SYMTAB = 2;
const SHT_STRTAB = 3;
const SHT_RELA = 4;
const SHT_NOBITS = 8;
const SHT_REL = 9;
const SHT_INIT_ARRAY = 14;
const SHT_FINI_ARRAY = 15;
const SHT_PREINIT_ARRAY = 16;
const SHT_GROUP = 17;
const SHT_NOTE = 7;
const SHT_ARM_EXIDX = 0x70000001;
const SHF_WRITE = 0x1;
const SHF_ALLOC = 0x2;
const SHF_EXECINSTR = 0x4;
const SHF_MERGE = 0x10;
const SHF_STRINGS = 0x20;
const SHF_TLS = 0x400;
const SHN_UNDEF = 0;
const SHN_ABS = 0xfff1;
const SHN_COMMON = 0xfff2;
const STB_LOCAL = 0;
const STB_GLOBAL = 1;
const STB_WEAK = 2;
const STT_NOTYPE = 0;
const STT_OBJECT = 1;
const STT_FUNC = 2;
const STT_SECTION = 3;
const STT_ARM_TFUNC = 13;

const R_ARM_NONE = 0;
const R_ARM_ABS32 = 2;
const R_ARM_REL32 = 3;
const R_ARM_THM_CALL = 10;
const R_ARM_THM_JUMP24 = 30;
const R_ARM_PREL31 = 42;
const R_ARM_THM_MOVW_ABS_NC = 47;
const R_ARM_THM_MOVT_ABS = 48;
const RELOC_NAMES = {
  [R_ARM_NONE]: 'R_ARM_NONE',
  [R_ARM_ABS32]: 'R_ARM_ABS32',
  [R_ARM_REL32]: 'R_ARM_REL32',
  [R_ARM_THM_CALL]: 'R_ARM_THM_CALL',
  [R_ARM_THM_JUMP24]: 'R_ARM_THM_JUMP24',
  [R_ARM_PREL31]: 'R_ARM_PREL31',
  [R_ARM_THM_MOVW_ABS_NC]: 'R_ARM_THM_MOVW_ABS_NC',
  [R_ARM_THM_MOVT_ABS]: 'R_ARM_THM_MOVT_ABS',
};

const APP_MAGIC = 0xdec0beba;
const hex = (n) => '0x' + (n >>> 0).toString(16);
const alignUp = (value, align) => (align > 1 ? Math.ceil(value / align) * align : value);

// ---------------------------------------------------------------------------
// Runtime object (what nwlink calls eadk.o), written out as Thumb-2 code.
// Each entry: [section, alignment, bytes (hex), relocations, symbols].
// Relocations: [offset, type, target]; a target starting with '@' is a section
// of this object. Symbols: [name, value, type], all global.
// ---------------------------------------------------------------------------

const RUNTIME = [
  ['.text', 2, '', [], []],
  ['.text._sbrk', 4,
    // ldr r1,=heap_end; ldr r2,[r1]; add r0,r2; str r0,[r1]; ldr r1,=_heap_end;
    // cmp r0,r1; itttt cs; movcs r2,#12; ldrcs r3,=errno; strcs r2,[r3];
    // movcs.w r2,#-1; mov r0,r2; bx lr; literal pool
    '0649' + '0a68' + '1044' + '0860' + '0549' + '8842' + '21bf' + '0c22' + '044b' + '1a60' +
    '4ff0ff32' + '1046' + '7047' + '00000000' + '00000000' + '00000000',
    [[0x1c, R_ARM_ABS32, '@.data.heap_end.1'], [0x20, R_ARM_ABS32, '_heap_end'], [0x24, R_ARM_ABS32, 'errno']],
    [['_sbrk', 1, STT_FUNC]]],
  ['.text._fstat', 2, '0020' + '7047', [], [['_fstat', 1, STT_FUNC]]], // movs r0,#0; bx lr
  ['.text._isatty', 2, '0120' + '7047', [], [['_isatty', 1, STT_FUNC]]], // movs r0,#1; bx lr
  ['.text._open', 2, '4ff0ff30' + '7047', [], [['_open', 1, STT_FUNC]]], // mov.w r0,#-1; bx lr
  ['.text._read', 2, '0020' + '7047', [], [['_read', 1, STT_FUNC]]], // movs r0,#0; bx lr
  ['.text._lseek', 2, '0020' + '7047', [], [['_lseek', 1, STT_FUNC]]], // movs r0,#0; bx lr
  ['.text._close', 2, '4ff0ff30' + '7047', [], [['_close', 1, STT_FUNC]]], // mov.w r0,#-1; bx lr
  ['.text._write', 4,
    // movw r3,#0xffff; push {r0,r1,r4,lr}; mov r0,r1; str r3,[sp]; ldr r1,=location;
    // movs r3,#0; mov r4,r2; ldr r1,[r1]; mov r2,r3; bl eadk_display_draw_string;
    // mov r0,r4; add sp,#8; pop {r4,pc}; nop; literal pool
    '4ff6ff73' + '13b5' + '0846' + '0093' + '0549' + '0023' + '1446' + '0968' + '1a46' +
    'fff7feff' + '2046' + '02b0' + '10bd' + '00bf' + '00000000',
    [[0x14, R_ARM_THM_CALL, 'eadk_display_draw_string'], [0x20, R_ARM_ABS32, '@.rodata.location.0']],
    [['_write', 1, STT_FUNC]]],
  ['.text._start', 4,
    // Copy .data from flash to RAM, zero .bss, then tail-call main(0, 0).
    // ldr r2,=_data_section_start_ram; ldr r3,=_data_section_end_ram;
    // ldr r1,=_data_section_start_flash; subs r3,r3,r2; 1: subs r3,#1; bcs 3f;
    // ldr r2,=_bss_section_start_ram; movs r1,#0; ldr r3,=_bss_section_end_ram;
    // subs r3,r3,r2; 2: subs r3,#1; bcs 4f; movs r1,#0; mov r0,r1; b.w main;
    // 3: ldrb.w r0,[r1],#1; strb.w r0,[r2],#1; b 1b; 4: strb.w r1,[r2],#1; b 2b;
    // literal pool
    '0b4a' + '0c4b' + '0c49' + '9b1a' + '013b' + '09d2' + '0b4a' + '0021' + '0b4b' + '9b1a' +
    '013b' + '08d2' + '0021' + '0846' + 'fff7febf' + '11f8010b' + '02f8010b' + 'eee7' +
    '02f8011b' + 'f1e7' + '00000000'.repeat(5),
    [
      [0x1c, R_ARM_THM_JUMP24, 'main'],
      [0x30, R_ARM_ABS32, '_data_section_start_ram'],
      [0x34, R_ARM_ABS32, '_data_section_end_ram'],
      [0x38, R_ARM_ABS32, '_data_section_start_flash'],
      [0x3c, R_ARM_ABS32, '_bss_section_start_ram'],
      [0x40, R_ARM_ABS32, '_bss_section_end_ram'],
    ],
    [['_start', 1, STT_FUNC]]],
  // eadk_* functions: firmware calls by supervisor call number.
  ['.text.eadk_backlight_set_brightness', 2, '02df' + '7047', [], // svc 2; bx lr
    [['eadk_backlight_set_brightness', 1, STT_FUNC]]],
  ['.text.eadk_backlight_brightness', 2, '10b5' + '01df' + '0446' + 'e0b2' + '10bd', [], // push; svc 1; uxtb result; pop
    [['eadk_backlight_brightness', 1, STT_FUNC]]],
  ['.text.eadk_random', 2, '10b5' + '2ddf' + '0446' + '2046' + '10bd', [], // push; svc 45; pop
    [['eadk_random', 1, STT_FUNC]]],
  ['.text.eadk_display_push_rect', 2, '82b0' + '02ab' + '03e90300' + '13df' + '02b0' + '7047', [], // rect on stack; svc 19
    [['eadk_display_push_rect', 1, STT_FUNC]]],
  ['.text.eadk_display_push_rect_uniform', 2, '82b0' + '02ab' + '03e90300' + '14df' + '02b0' + '7047', [], // svc 20
    [['eadk_display_push_rect_uniform', 1, STT_FUNC]]],
  ['.text.eadk_display_pull_rect', 2, '82b0' + '02ab' + '03e90300' + '12df' + '02b0' + '7047', [], // svc 18
    [['eadk_display_pull_rect', 1, STT_FUNC]]],
  ['.text.eadk_display_wait_for_vblank', 2, '10b5' + '15df' + '0446' + 'e0b2' + '10bd', [], // svc 21; uxtb
    [['eadk_display_wait_for_vblank', 1, STT_FUNC]]],
  ['.text.eadk_keyboard_scan', 2, // 64-bit result: svc 34
    '0022' + '0023' + '13b5' + '6c46' + 'cde90023' + '22df' + '2060' + '6160' + 'd4e90001' + '02b0' + '10bd', [],
    [['eadk_keyboard_scan', 1, STT_FUNC]]],
  ['.text._Z23eadk_keyboard_pop_statev', 2, // svc 33 (C++ mangled name, as in nwlink)
    '0022' + '0023' + '13b5' + '6c46' + 'cde90023' + '21df' + '2060' + '6160' + 'd4e90001' + '02b0' + '10bd', [],
    [['_Z23eadk_keyboard_pop_statev', 1, STT_FUNC]]],
  ['.text.eadk_event_get', 2, '10b5' + '17df' + '0446' + 'a0b2' + '10bd', [], // svc 23; uxth
    [['eadk_event_get', 1, STT_FUNC]]],
  ['.text.eadk_timing_usleep', 2, '32df' + '7047', [], [['eadk_timing_usleep', 1, STT_FUNC]]], // svc 50
  ['.text.eadk_timing_msleep', 2, '31df' + '7047', [], [['eadk_timing_msleep', 1, STT_FUNC]]], // svc 49
  ['.text.eadk_timing_millis', 2, // 64-bit result: svc 48
    '0022' + '0023' + '13b5' + '6c46' + 'cde90023' + '30df' + '2060' + '6160' + 'd4e90001' + '02b0' + '10bd', [],
    [['eadk_timing_millis', 1, STT_FUNC]]],
  ['.text.eadk_display_draw_string', 4,
    // Tail-call through the trampoline table: push {r0,r1,r4,r5}; ldr r4,=origin;
    // ldrh.w r5,[sp,#16]; ldr r4,[r4]; str r5,[sp,#16]; ldr r4,[r4]; str r1,[sp,#4];
    // mov ip,r4; add sp,#8; pop {r4,r5}; bx ip; literal pool
    '33b4' + '054c' + 'bdf81050' + '2468' + '0495' + '2468' + '0191' + 'a446' + '02b0' + '30bc' + '6047' +
    '00000000',
    [[0x18, R_ARM_ABS32, '@.rodata._ZZL25trampolineFunctionAddressiE6origin']],
    [['eadk_display_draw_string', 1, STT_FUNC]]],
  ['.rodata.location.0', 2, '00000000', [], []],
  ['.rodata._ZZL25trampolineFunctionAddressiE6origin', 4, '00000000',
    [[0, R_ARM_ABS32, '_userland_trampoline_address']], []],
  ['.data', 1, '', [], []],
  ['.data.eadk_external_data', 4, '00000000', [[0, R_ARM_ABS32, '_eadk_external_data_start']],
    [['eadk_external_data', 0, STT_OBJECT]]],
  ['.data.eadk_external_data_size', 4, '00000000', [[0, R_ARM_ABS32, '_eadk_external_data_size']],
    [['eadk_external_data_size', 0, STT_OBJECT]]],
  ['.data.heap_end.1', 4, '00000000', [[0, R_ARM_ABS32, '_heap_start']], []],
  ['.bss', 1, null, [], []],
];

function hexBytes(text) {
  const out = new Uint8Array(text.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(text.substr(2 * i, 2), 16);
  return out;
}

// Builds the runtime as an object in the same shape parseElf() returns.
function runtimeObject() {
  const obj = { name: 'runtime', sections: [null], symbols: [null] };
  const sectionIndex = new Map();
  for (const [name] of RUNTIME) {
    sectionIndex.set(name, obj.sections.length);
    obj.sections.push(null);
  }
  const symbolIndex = new Map();
  const symbolFor = (target) => {
    if (symbolIndex.has(target)) return symbolIndex.get(target);
    const index = obj.symbols.length;
    if (target.startsWith('@')) {
      obj.symbols.push({ name: '', value: 0, size: 0, type: STT_SECTION, bind: STB_LOCAL, shndx: sectionIndex.get(target.slice(1)) });
    } else {
      obj.symbols.push({ name: target, value: 0, size: 0, type: STT_NOTYPE, bind: STB_GLOBAL, shndx: SHN_UNDEF });
    }
    symbolIndex.set(target, index);
    return index;
  };
  for (const [name, align, bytes, relocs, symbols] of RUNTIME) {
    const index = sectionIndex.get(name);
    const nobits = bytes === null;
    obj.sections[index] = {
      index, name, type: nobits ? SHT_NOBITS : SHT_PROGBITS,
      flags: SHF_ALLOC | (name.startsWith('.text') ? SHF_EXECINSTR : 0) | (/^\.(data|bss)/.test(name) ? SHF_WRITE : 0),
      align, entsize: 0, link: 0, info: 0,
      size: nobits ? 0 : bytes.length / 2,
      data: nobits ? null : hexBytes(bytes),
      relocs: [],
    };
    for (const [sym, value, type] of symbols) {
      const existing = symbolIndex.get(sym);
      const entry = { name: sym, value, size: 0, type, bind: STB_GLOBAL, shndx: index };
      if (existing !== undefined) obj.symbols[existing] = entry;
      else { symbolIndex.set(sym, obj.symbols.length); obj.symbols.push(entry); }
    }
  }
  for (const [name, , , relocs] of RUNTIME) {
    obj.sections[sectionIndex.get(name)].relocs = relocs.map(([offset, type, target]) => ({ offset, type, sym: symbolFor(target) }));
  }
  return obj;
}

// The object `objcopy -I binary` makes from --external-data, as nwlink renames it.
function externalDataObject(data) {
  return {
    name: 'external data',
    sections: [null, {
      index: 1, name: '.rodata.eadk_external_data', type: SHT_PROGBITS, flags: SHF_ALLOC,
      align: 1, entsize: 0, link: 0, info: 0, size: data.length, data, relocs: [],
    }],
    symbols: [
      null,
      { name: '_eadk_external_data_start', value: 0, size: 0, type: STT_NOTYPE, bind: STB_GLOBAL, shndx: 1 },
      { name: '_eadk_external_data_size', value: data.length, size: 0, type: STT_NOTYPE, bind: STB_GLOBAL, shndx: SHN_ABS },
    ],
  };
}

// Defines `numplay_launcher` (one byte in .rodata), the weak symbol games/common
// checks to know they run inside a launcher: they then skip their own Home
// guard, RAM clean-up and intro card (the pack launcher does those once).
function launcherHookObject() {
  return {
    name: 'pack launcher hook',
    sections: [null, {
      index: 1, name: '.rodata.numplay_launcher', type: SHT_PROGBITS, flags: SHF_ALLOC,
      align: 1, entsize: 0, link: 0, info: 0, size: 1, data: new Uint8Array([1]), relocs: [],
    }],
    symbols: [
      null,
      { name: 'numplay_launcher', value: 0, size: 1, type: STT_OBJECT, bind: STB_GLOBAL, shndx: 1 },
    ],
  };
}

// The name shown under the app's icon, for apps renamed at link time (packs).
// Epsilon draws it with its own font: printable ASCII keeps it predictable.
export function checkAppName(name) {
  if (typeof name !== 'string' || !/^[\x20-\x7e]{1,20}$/.test(name) || name.trim() !== name) {
    fail('The app name must be 1 to 20 printable ASCII characters, without spaces at the ends.');
  }
  return name;
}

// ---------------------------------------------------------------------------
// ELF reader
// ---------------------------------------------------------------------------

function toBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  fail('Expected the .nwa file as a Uint8Array.');
}

function parseElf(input, label) {
  const bytes = toBytes(input);
  if (bytes.length < 52 || bytes[0] !== 0x7f || bytes[1] !== 0x45 || bytes[2] !== 0x4c || bytes[3] !== 0x46) {
    fail(`${label} is not an ELF file.`);
  }
  if (bytes[4] !== 1 || bytes[5] !== 1) fail(`${label} is not a 32-bit little-endian ELF file.`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (o) => view.getUint16(o, true);
  const u32 = (o) => view.getUint32(o, true);
  if (u16(16) !== 1) fail(`${label} is not a relocatable object (ELF type ${u16(16)}).`);
  if (u16(18) !== 40) fail(`${label} is not an ARM object (machine ${u16(18)}).`);
  const shoff = u32(32);
  const shentsize = u16(46);
  let shnum = u16(48);
  let shstrndx = u16(50);
  if (shentsize !== 40) fail(`${label} has unexpected section header size ${shentsize}.`);
  if (shnum === 0 && shoff) shnum = u32(shoff + 20);
  if (shstrndx === 0xffff) shstrndx = u32(shoff + 24);
  if (shoff + shnum * 40 > bytes.length) fail(`${label} is truncated (section headers).`);

  const slice = (offset, size, what) => {
    if (offset + size > bytes.length) fail(`${label} is truncated (${what}).`);
    return bytes.subarray(offset, offset + size);
  };
  const headers = [];
  for (let i = 0; i < shnum; i++) {
    const o = shoff + i * 40;
    headers.push({
      nameOffset: u32(o), type: u32(o + 4), flags: u32(o + 8), offset: u32(o + 16), size: u32(o + 20),
      link: u32(o + 24), info: u32(o + 28), align: u32(o + 32) || 1, entsize: u32(o + 36),
    });
  }
  const cString = (table, offset) => {
    let end = table.offset + offset;
    const limit = table.offset + table.size;
    while (end < limit && bytes[end] !== 0) end++;
    return new TextDecoder().decode(bytes.subarray(table.offset + offset, end));
  };
  const shstr = headers[shstrndx];
  if (!shstr) fail(`${label} has no section name table.`);

  const sections = headers.map((h, index) => ({
    index,
    name: index === 0 ? '' : cString(shstr, h.nameOffset),
    type: h.type, flags: h.flags, align: h.align, entsize: h.entsize, link: h.link, info: h.info,
    size: h.size,
    data: h.type === SHT_NOBITS || index === 0 ? null : slice(h.offset, h.size, 'section data'),
    relocs: [],
    group: null,
  }));
  sections[0] = null;

  let symbols = [null];
  const symtabs = sections.filter((s) => s && s.type === SHT_SYMTAB);
  if (symtabs.length > 1) fail(`${label} has more than one symbol table.`);
  if (symtabs.length === 1) {
    const symtab = symtabs[0];
    const strtab = headers[symtab.link];
    const symView = new DataView(symtab.data.buffer, symtab.data.byteOffset, symtab.data.byteLength);
    const count = Math.floor(symtab.size / 16);
    symbols = [];
    for (let i = 0; i < count; i++) {
      const o = i * 16;
      const info = symtab.data[o + 12];
      symbols.push(i === 0 ? null : {
        name: cString(strtab, symView.getUint32(o, true)),
        value: symView.getUint32(o + 4, true),
        size: symView.getUint32(o + 8, true),
        type: info & 15,
        bind: info >> 4,
        shndx: symView.getUint16(o + 14, true),
      });
    }
    if (symbols.some((s) => s && s.shndx === 0xffff)) fail(`${label} uses extended section indexes (SHN_XINDEX).`);
  }

  for (const s of sections) {
    if (!s) continue;
    if (s.type === SHT_RELA && (sections[s.info]?.flags & SHF_ALLOC)) {
      fail(`${label}: section ${s.name} uses RELA relocations, which ARM objects don't normally have.`);
    }
    if (s.type === SHT_REL) {
      const target = sections[s.info];
      if (!target) continue;
      const relView = new DataView(s.data.buffer, s.data.byteOffset, s.data.byteLength);
      for (let o = 0; o + 8 <= s.size; o += 8) {
        const info = relView.getUint32(o + 4, true);
        target.relocs.push({ offset: relView.getUint32(o, true), type: info & 0xff, sym: info >>> 8 });
      }
    }
    if (s.type === SHT_GROUP) {
      const groupView = new DataView(s.data.buffer, s.data.byteOffset, s.data.byteLength);
      const members = [];
      for (let o = 4; o + 4 <= s.size; o += 4) members.push(groupView.getUint32(o, true));
      for (const m of members) if (sections[m]) sections[m].group = members;
    }
  }
  return { name: label, sections, symbols };
}

// ---------------------------------------------------------------------------
// App info
// ---------------------------------------------------------------------------

function findSection(obj, name) {
  const found = obj.sections.filter((s) => s && s.name === name);
  if (found.length > 1) fail(`The app has more than one ${name} section.`);
  return found[0] || null;
}

export function nwaInfo(nwa) {
  const app = parseElf(nwa, 'The .nwa file');
  const nameSection = findSection(app, '.rodata.eadk_app_name');
  if (!nameSection || !nameSection.data) fail('Missing app name. The .nwa file has no .rodata.eadk_app_name section.');
  const levelSection = findSection(app, '.rodata.eadk_api_level');
  if (!levelSection || !levelSection.data || levelSection.size !== 4) {
    fail('Missing api level. The .nwa file has no 4-byte .rodata.eadk_api_level section.');
  }
  // Same decoding as nwlink: UTF-8 up to the first NUL.
  const raw = nameSection.data;
  const name = new TextDecoder('utf-8').decode(raw.subarray(0, raw.indexOf(0)));
  const apiLevel = new DataView(levelSection.data.buffer, levelSection.data.byteOffset, 4).getUint32(0, true);
  const link = prepare([runtimeObject(), app]);
  return { name, apiLevel, needsExternalData: link.needsExternalData };
}

// ---------------------------------------------------------------------------
// Linking
// ---------------------------------------------------------------------------

// Symbols the linker script defines.
const SCRIPT_SYMBOLS = new Set([
  '_userland_trampoline_address', '_eadk_app_end',
  '_data_section_start_flash', '_data_section_start_ram', '_data_section_end_ram',
  '_bss_section_start_ram', '_bss_section_end_ram', '_heap_start', '_heap_end',
]);
const EXTERNAL_DATA_SYMBOLS = new Set(['_eadk_external_data_start', '_eadk_external_data_size']);

// Output section for an input section, following the linker script.
function outputSectionFor(section) {
  const name = section.name;
  if (name === '.rodata.eadk_api_level') return 'info';
  if (name === '.rodata.eadk_app_name') return 'name';
  if (name === '.rodata.eadk_app_icon') return 'icon';
  if (name === '.text' || name.startsWith('.text.')) return 'text';
  if (name === '.rodata' || name.startsWith('.rodata.')) return 'rodata';
  if (name === '.data' || name.startsWith('.data.')) return 'data';
  if (name === '.bss' || name.startsWith('.bss.')) return 'bss';
  if ((name === '.ARM.exidx' || name.startsWith('.ARM.exidx.')) && section.type === SHT_ARM_EXIDX) return 'exidx';
  return null;
}

// Within an output section, `*(.x)` inputs come before `*(.x.*)` inputs.
const isPlainName = (name) => ['.text', '.rodata', '.data', '.bss'].includes(name);

function isImplicitlyKept(section) {
  // Sections GNU ld keeps under --gc-sections even when nothing references them.
  return section.type === SHT_INIT_ARRAY || section.type === SHT_FINI_ARRAY || section.type === SHT_PREINIT_ARRAY ||
    section.type === SHT_NOTE || /^\.(ctors|dtors|init|fini|jcr)(\.|$)/.test(section.name);
}

// Resolves symbols and runs garbage collection. Returns everything later steps need.
function prepare(objects) {
  // Global symbol table: first strong definition wins (--allow-multiple-definition),
  // a strong definition beats a weak one.
  const globals = new Map();
  for (const obj of objects) {
    obj.symbols.forEach((sym, index) => {
      if (!sym || sym.bind === STB_LOCAL || sym.shndx === SHN_UNDEF) return;
      if (sym.bind !== STB_GLOBAL && sym.bind !== STB_WEAK) fail(`${obj.name}: symbol ${sym.name} has unsupported binding ${sym.bind}.`);
      if (sym.shndx === SHN_COMMON) fail(`${obj.name}: common symbol ${sym.name} is not supported (the linker script has no *(COMMON)); build with -fno-common.`);
      if (sym.type === 6) fail(`${obj.name}: thread-local symbol ${sym.name} is not supported.`);
      const current = globals.get(sym.name);
      if (!current || (current.sym.bind === STB_WEAK && sym.bind === STB_GLOBAL)) globals.set(sym.name, { obj, sym, index });
    });
  }
  for (const name of SCRIPT_SYMBOLS) {
    const def = globals.get(name);
    if (def) fail(`${def.obj.name} defines ${name}, which the linker script defines.`);
  }

  // Resolution of a symbol reference: { obj, sym } of the definition, or a
  // marker for script/undefined symbols.
  const resolve = (obj, symIndex) => {
    const sym = obj.symbols[symIndex];
    if (!sym) fail(`${obj.name}: relocation against invalid symbol index ${symIndex}.`);
    if (sym.bind === STB_LOCAL || sym.shndx !== SHN_UNDEF) {
      if (sym.bind === STB_LOCAL) return { obj, sym };
      const def = globals.get(sym.name);
      return def ? { obj: def.obj, sym: def.sym } : { obj, sym };
    }
    const def = globals.get(sym.name);
    if (def) return { obj: def.obj, sym: def.sym };
    if (SCRIPT_SYMBOLS.has(sym.name)) return { script: sym.name };
    return { undefinedName: sym.name, weak: sym.bind === STB_WEAK };
  };

  // Garbage collection (ld --gc-sections).
  const kept = new Set();
  const queue = [];
  const mark = (section) => {
    if (!section || kept.has(section)) return;
    kept.add(section);
    queue.push(section);
  };
  const owner = new Map();
  for (const obj of objects) for (const s of obj.sections) if (s) owner.set(s, obj);

  const entry = globals.get('_start');
  if (!entry) fail('No _start symbol.');
  mark(entry.obj.sections[entry.sym.shndx]);
  for (const obj of objects) {
    for (const s of obj.sections) {
      if (!s || !(s.flags & SHF_ALLOC)) continue;
      const out = outputSectionFor(s);
      if (out === 'info' || out === 'name' || out === 'icon') mark(s); // KEEP(...)
      if (isImplicitlyKept(s)) fail(`${obj.name}: section ${s.name} is not supported (ld would keep it and place it as an orphan section).`);
      if (s.flags & SHF_TLS) fail(`${obj.name}: thread-local section ${s.name} is not supported.`);
    }
  }
  const drain = () => {
    while (queue.length) {
      const section = queue.pop();
      const obj = owner.get(section);
      if (section.group) for (const member of section.group) mark(obj.sections[member]);
      for (const rel of section.relocs) {
        const target = resolve(obj, rel.sym);
        if (target.sym && target.sym.shndx !== SHN_ABS && target.sym.shndx !== SHN_UNDEF) {
          mark(target.obj.sections[target.sym.shndx]);
        }
      }
    }
  };
  drain();
  // ARM: an .ARM.exidx section is kept when the code it describes is kept.
  for (let again = true; again;) {
    again = false;
    for (const obj of objects) {
      for (const s of obj.sections) {
        if (s && s.type === SHT_ARM_EXIDX && !kept.has(s) && kept.has(obj.sections[s.link])) {
          mark(s);
          again = true;
        }
      }
    }
    drain();
  }

  // Check every kept section and every relocation in it.
  const undefinedNames = new Set();
  let needsExternalData = false;
  for (const section of kept) {
    const obj = owner.get(section);
    if (!(section.flags & SHF_ALLOC)) continue;
    const out = outputSectionFor(section);
    if (!out) {
      // Includes .eh_frame: nothing references it in our apps, so --gc-sections drops it.
      fail(`${obj.name}: section ${section.name} (type ${hex(section.type)}) is not supported: the linker script doesn't place it.`);
    }
    for (const rel of section.relocs) {
      if (!RELOC_NAMES[rel.type]) fail(`${obj.name}: relocation type ${rel.type} in ${section.name} is not supported.`);
      const target = resolve(obj, rel.sym);
      if (target.undefinedName !== undefined) {
        if (EXTERNAL_DATA_SYMBOLS.has(target.undefinedName)) needsExternalData = true;
        else if (!target.weak) undefinedNames.add(target.undefinedName);
      }
    }
  }
  return { objects, globals, resolve, kept, owner, undefinedNames, needsExternalData };
}

// String merging (SHF_MERGE | SHF_STRINGS), following GNU ld 2.38's bfd/merge.c:
// identical strings are stored once, a string that is the tail of a longer one
// points into it, and each string stays in the first input section it appeared in.
function mergeStrings(group) {
  const chain = [];
  const table = new Map();
  const add = (bytes, alignment, section) => {
    const key = bytesKey(bytes);
    const found = table.get(key);
    if (found) {
      if (found.alignment >= alignment) return found;
      found.len = 0; // a more aligned copy replaces it
      found.alignment = 0;
    }
    const entry = { bytes, len: bytes.length, alignment, section, index: 0, suffix: null };
    table.set(key, entry);
    chain.push(entry);
    return entry;
  };
  for (const section of group) {
    const data = section.data;
    const mask = section.align - 1;
    let nul = false;
    for (let p = 0; p < data.length;) {
      let align = p & -p;
      if (!align || align > mask) align = mask + 1;
      const end = data.indexOf(0, p);
      if (end < 0) fail(`Section ${section.name} has a string without a terminating NUL.`);
      const entry = add(data.subarray(p, end + 1), align, section);
      p += entry.len || end + 1 - p;
      while (p < data.length && data[p] === 0) {
        if (!nul && !(p & mask)) {
          nul = true;
          add(new Uint8Array(1), mask + 1, section);
        }
        p++;
      }
    }
  }

  // Tail merging.
  const alive = chain.filter((e) => e.alignment);
  for (const e of alive) e.len -= 1;
  alive.sort((a, b) => {
    const tailA = a.len & (a.alignment - 1);
    const tailB = b.len & (b.alignment - 1);
    if (tailA !== tailB) return tailA - tailB;
    for (let i = a.len - 1, j = b.len - 1; i >= 0 && j >= 0; i--, j--) {
      if (a.bytes[i] !== b.bytes[j]) return a.bytes[i] - b.bytes[j];
    }
    return a.len - b.len;
  });
  if (alive.length) {
    let e = alive[alive.length - 1];
    e.len += 1;
    for (let i = alive.length - 2; i >= 0; i--) {
      const cmp = alive[i];
      cmp.len += 1;
      if (e.alignment >= cmp.alignment && !((e.len - cmp.len) & (cmp.alignment - 1)) && isSuffix(e, cmp)) {
        cmp.suffix = e;
        cmp.alignment = 0;
      } else {
        e = cmp;
      }
    }
  }

  // Offsets inside each section.
  const sizes = new Map();
  const firstSeen = new Set();
  let size = 0;
  let current = chain.length ? chain[0].section : null;
  for (const e of chain) {
    if (e.section !== current) {
      sizes.set(current, size);
      current = e.section;
    }
    if (e.alignment) {
      if (!firstSeen.has(e.section)) {
        firstSeen.add(e.section);
        size = 0;
      }
      size = alignUp(size, e.alignment);
      e.index = size;
      size += e.len;
    }
  }
  if (current) sizes.set(current, size);
  for (const e of chain) {
    if (!e.alignment && e.len) {
      e.section = e.suffix.section;
      e.alignment = e.suffix.alignment;
      e.index = e.suffix.index + (e.suffix.len - e.len);
    }
  }

  for (const section of group) {
    if (!firstSeen.has(section)) {
      section.merged = { excluded: true };
      continue;
    }
    const out = new Uint8Array(sizes.get(section));
    for (const e of chain) if (e.alignment && e.section === section && !e.suffix) out.set(e.bytes.subarray(0, e.len), e.index);
    section.merged = { excluded: false, data: out };
  }
  // Maps an offset in the original section to [section, offset] after merging.
  const mapOffset = (section, offset) => {
    const data = section.data;
    if (offset >= data.length) {
      if (offset > data.length) fail(`Reference past the end of ${section.name}.`);
      return [section, firstSeen.has(section) ? section.merged.data.length : 0];
    }
    let p = offset;
    while (p > 0 && data[p - 1] !== 0) p--;
    const end = data.indexOf(0, p);
    const entry = table.get(bytesKey(data.subarray(p, end + 1)));
    if (!entry || !entry.len) fail(`Reference into the padding of merged string section ${section.name}.`);
    return [entry.section, entry.index + (offset - p)];
  };
  for (const section of group) section.mapOffset = mapOffset;
}

// Mergeable constants (SHF_MERGE without SHF_STRINGS, e.g. .rodata.cst8): each
// entsize-byte value is stored once, in the first section that has it.
function mergeConstants(group) {
  const table = new Map();
  const entries = new Map(); // section -> entries first seen there, in order
  for (const section of group) {
    entries.set(section, []);
    for (let p = 0; p < section.size; p += section.entsize) {
      const bytes = section.data.subarray(p, p + section.entsize);
      const key = bytesKey(bytes);
      if (table.has(key)) continue;
      const entry = { bytes, section, index: entries.get(section).length * section.entsize };
      table.set(key, entry);
      entries.get(section).push(entry);
    }
  }
  for (const section of group) {
    const list = entries.get(section);
    if (!list.length) {
      section.merged = { excluded: true };
      continue;
    }
    const out = new Uint8Array(list.length * section.entsize);
    for (const e of list) out.set(e.bytes, e.index);
    section.merged = { excluded: false, data: out };
  }
  const mapOffset = (section, offset) => {
    if (offset >= section.size) {
      if (offset > section.size) fail(`Reference past the end of ${section.name}.`);
      return [section, section.merged.excluded ? 0 : section.merged.data.length];
    }
    const p = offset - (offset % section.entsize);
    const entry = table.get(bytesKey(section.data.subarray(p, p + section.entsize)));
    return [entry.section, entry.index + (offset - p)];
  };
  for (const section of group) section.mapOffset = mapOffset;
}

function bytesKey(bytes) {
  let key = '';
  for (let i = 0; i < bytes.length; i += 4096) key += String.fromCharCode.apply(null, bytes.subarray(i, i + 4096));
  return key;
}

function isSuffix(a, b) {
  if (a.len <= b.len) return false;
  const start = a.len - b.len;
  for (let i = 0; i < b.len; i++) if (a.bytes[start + i] !== b.bytes[i]) return false;
  return true;
}

function parseNumber(value, name) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 0xffffffff) {
    fail(`${name} must be an integer between 0 and 0xffffffff.`);
  }
  return value;
}

export function linkNwa(nwa, options = {}) {
  return linkNwaDetailed(nwa, options).bin;
}

// Same link, plus where things landed:
//   { bin, entry, appEnd, externalDataStart, flashUsed, ramUsed }
// Extra options (all off by default, so plain links stay byte-identical to nwlink):
//   appName       replaces the .rodata.eadk_app_name string (checkAppName rules)
//   launcherHook  defines numplay_launcher (a game linked into a pack)
export function linkNwaDetailed(nwa, options = {}) {
  const flashStart = parseNumber(options.flashStart, 'flashStart');
  const flashLength = parseNumber(options.flashLength, 'flashLength');
  const ramStart = parseNumber(options.ramStart, 'ramStart');
  const ramLength = parseNumber(options.ramLength, 'ramLength');
  const trampolineStart = parseNumber(options.trampolineStart, 'trampolineStart');
  const flashEnd = flashStart + flashLength;
  const ramEnd = ramStart + ramLength;

  const app = parseElf(nwa, 'The .nwa file');
  if (options.appName != null) {
    const nameSection = findSection(app, '.rodata.eadk_app_name');
    if (!nameSection) fail('Missing app name. The .nwa file has no .rodata.eadk_app_name section.');
    const encoded = new TextEncoder().encode(checkAppName(options.appName));
    nameSection.data = new Uint8Array(encoded.length + 1);
    nameSection.data.set(encoded);
    nameSection.size = nameSection.data.length;
    nameSection.relocs = [];
  }
  const objects = [runtimeObject(), app];
  if (options.launcherHook) objects.push(launcherHookObject());
  let externalObject = null;
  if (options.externalData != null) objects.push(externalObject = externalDataObject(toBytes(options.externalData)));
  const link = prepare(objects);
  const { resolve, kept, owner } = link;
  if (link.needsExternalData) fail('This app needs external data (it uses eadk_external_data), and none was given.');
  if (link.undefinedNames.size) fail(`Undefined symbols: ${[...link.undefinedNames].sort().join(', ')}.`);

  // Input sections per output section, in script order: file order, plain names first.
  const outputs = { info: [], name: [], icon: [], text: [], rodata: [], exidx: [], data: [], bss: [] };
  for (const pass of [true, false]) {
    for (const obj of objects) {
      for (const s of obj.sections) {
        if (!s || !kept.has(s) || !(s.flags & SHF_ALLOC)) continue;
        const out = outputSectionFor(s);
        if (['text', 'rodata', 'data', 'bss'].includes(out) ? isPlainName(s.name) === pass : pass) outputs[out].push(s);
      }
    }
  }
  for (const out of ['info', 'name', 'icon', 'text', 'rodata', 'exidx', 'data']) {
    for (const s of outputs[out]) if (s.type === SHT_NOBITS) fail(`Section ${s.name} has no contents but goes to flash.`);
  }
  for (const s of outputs.bss) if (s.type !== SHT_NOBITS) fail(`Section ${s.name} has contents but goes to .bss.`);
  for (const s of outputs.text) {
    if (s.type !== SHT_PROGBITS) fail(`Section ${s.name} has unexpected type ${hex(s.type)}.`);
  }

  // Merge string sections, grouped like ld: same output section, flags, entry size and alignment.
  for (const out of Object.keys(outputs)) {
    const groups = new Map();
    for (const s of outputs[out]) {
      if (!(s.flags & SHF_MERGE) || !s.entsize || !s.size || s.relocs.length || s.size % s.entsize) continue;
      if (s.flags & SHF_STRINGS) {
        if (s.entsize !== 1) fail(`Section ${s.name} has wide strings (entry size ${s.entsize}), which is not supported.`);
      } else if (s.entsize < s.align || s.entsize % s.align) {
        continue; // ld leaves these unmerged
      }
      const key = `${s.flags & (SHF_MERGE | SHF_STRINGS)}/${s.entsize}/${s.align}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(s);
    }
    for (const group of groups.values()) (group[0].flags & SHF_STRINGS ? mergeStrings : mergeConstants)(group);
    outputs[out] = outputs[out].filter((s) => !(s.merged && s.merged.excluded));
  }
  const contents = (s) => (s.merged ? s.merged.data : s.data);
  const sizeOf = (s) => (s.merged ? s.merged.data.length : s.size);

  // Layout. addr: VMA of each input section.
  const addr = new Map();
  const place = (list, start) => {
    let dot = start;
    for (const s of list) {
      dot = alignUp(dot, s.align);
      addr.set(s, dot);
      dot += sizeOf(s);
    }
    return dot;
  };
  const maxAlign = (list) => list.reduce((a, s) => Math.max(a, s.align), 1);

  // .eadk_app_info: LONG(magic), the API level, then 6 LONGs; must be 32 bytes.
  if (outputs.info.length !== 1 || sizeOf(outputs.info[0]) !== 4 || outputs.info[0].align > 4) {
    fail('Missing api level. Please define a .rodata.eadk_api_level section.');
  }
  addr.set(outputs.info[0], flashStart + 4);
  let dot = flashStart + 32;
  if (!outputs.name.some(sizeOf)) fail('Missing app name. Please define a .rodata.eadk_app_name section.');
  const nameStart = alignUp(dot, maxAlign(outputs.name));
  dot = place(outputs.name, nameStart);
  if (!outputs.icon.some(sizeOf)) fail('Missing app icon. Please define a .rodata.eadk_app_icon section.');
  const iconStart = alignUp(dot, maxAlign(outputs.icon));
  dot = place(outputs.icon, iconStart);
  const iconSize = dot - iconStart;
  const textStart = alignUp(dot, maxAlign(outputs.text));
  dot = place(outputs.text, alignUp(textStart, 4)); // . = ALIGN(4)
  const rodataStart = alignUp(dot, maxAlign(outputs.rodata));
  dot = place(outputs.rodata, rodataStart);
  const appEnd = dot; // _eadk_app_end

  // .ARM.exidx edits (elf32_arm_fix_exidx_coverage): walk code in address order,
  // drop a CANTUNWIND entry that follows another, merge identical inline
  // entries, and end with a CANTUNWIND entry after the last unwindable code.
  const exidxFor = new Map();
  for (const s of outputs.exidx) {
    const text = owner.get(s).sections[s.link];
    if (!text || exidxFor.has(text)) fail(`Section ${s.name} is not linked to exactly one code section.`);
    exidxFor.set(text, s);
  }
  const codeSections = [];
  for (const obj of objects) {
    for (const s of obj.sections) {
      if (s && kept.has(s) && s.type === SHT_PROGBITS && (s.flags & SHF_EXECINSTR) && addr.has(s)) codeSections.push(s);
    }
  }
  codeSections.sort((a, b) => addr.get(a) - addr.get(b));
  const exidxEntries = new Map(); // exidx section -> [{ word0Target, word1 } | { cantUnwindAfter }]
  {
    let lastExidx = null;
    let lastText = null;
    let lastType = -1;
    let lastSecondWord = 0;
    const insertCantUnwind = () => exidxEntries.get(lastExidx).push({ cantUnwindAfter: lastText });
    for (const text of codeSections) {
      const exidx = exidxFor.get(text);
      if (!exidx) {
        if (lastType === 0 || !lastExidx) continue;
        if (sizeOf(text) === 0) continue;
        insertCantUnwind();
        lastType = 0;
        continue;
      }
      const obj = owner.get(exidx);
      if (exidx.size % 8) fail(`Section ${exidx.name} has a size that is not a multiple of 8.`);
      const view = new DataView(exidx.data.buffer, exidx.data.byteOffset, exidx.data.byteLength);
      const relocAt = new Map();
      for (const rel of exidx.relocs) {
        if (rel.type === R_ARM_NONE) continue;
        if (rel.type !== R_ARM_PREL31 || rel.offset % 8) {
          fail(`Section ${exidx.name}: ${RELOC_NAMES[rel.type] || rel.type} at ${hex(rel.offset)} is not supported (only inline unwind entries are).`);
        }
        relocAt.set(rel.offset, rel);
      }
      const entries = [];
      for (let j = 0; j < exidx.size; j += 8) {
        const word0 = view.getUint32(j, true);
        const word1 = view.getUint32(j + 4, true);
        const rel = relocAt.get(j);
        if (!rel) fail(`Section ${exidx.name}: entry at ${hex(j)} has no relocation.`);
        let type;
        let elide = false;
        if (word1 === 1) {
          if (lastType === 0) elide = true;
          type = 0;
        } else if (word1 & 0x80000000) {
          if (lastSecondWord === word1 && lastType === 1) elide = true;
          type = 1;
          lastSecondWord = word1;
        } else {
          fail(`Section ${exidx.name}: unwind table entries (.ARM.extab) are not supported.`);
        }
        if (!elide) {
          const addend = ((word0 & 0x7fffffff) ^ 0x40000000) - 0x40000000;
          entries.push({ rel, addend, word0, word1, obj });
        }
        lastType = type;
      }
      exidxEntries.set(exidx, entries);
      lastExidx = exidx;
      lastText = text;
    }
    if (lastExidx && lastType !== 0) insertCantUnwind();
  }
  // The script doesn't place .ARM.exidx*, so ld makes one orphan output section
  // per distinct name, in input order, right after .rodata.
  const exidxSize = (s) => exidxEntries.get(s).length * 8;
  const exidxGroups = new Map();
  for (const s of outputs.exidx) {
    if (!exidxGroups.has(s.name)) exidxGroups.set(s.name, []);
    exidxGroups.get(s.name).push(s);
  }
  for (const group of exidxGroups.values()) {
    dot = alignUp(dot, maxAlign(group));
    for (const s of group) {
      dot = alignUp(dot, s.align);
      addr.set(s, dot);
      dot += exidxSize(s);
    }
  }
  let flashDot = dot;

  // .data: VMA in RAM, LMA in flash after the rest.
  const dataAlign = maxAlign(outputs.data);
  const dataStart = alignUp(ramStart, dataAlign);
  // ld doesn't align an LMA placed with `AT>FLASH` in another region (only an
  // explicit ALIGN on the output section would), so the load image starts right here.
  const dataLoad = flashDot;
  const dataStartRam = alignUp(dataStart, 4);
  const dataEnd = place(outputs.data, dataStartRam);
  const dataSize = dataEnd - dataStart;
  flashDot = dataLoad + dataSize;
  const loadAddress = (s) => (outputs.data.includes(s) ? addr.get(s) - dataStart + dataLoad : addr.get(s));

  const bssStart = alignUp(dataEnd, maxAlign(outputs.bss));
  const bssStartRam = alignUp(bssStart, 4);
  const bssEnd = place(outputs.bss, bssStartRam);
  const heapStart = bssEnd;

  if (flashDot > flashEnd) throw Object.assign(
    new NwaLinkError(`The app doesn't fit: it needs ${hex(flashDot - flashStart)} bytes of flash, ${hex(flashLength)} are available.`),
    { memory: 'flash', needed: flashDot - flashStart, available: flashLength });
  if (heapStart > ramEnd) throw Object.assign(
    new NwaLinkError(`The app doesn't fit: it needs ${hex(heapStart - ramStart)} bytes of RAM, ${hex(ramLength)} are available.`),
    { memory: 'ram', needed: heapStart - ramStart, available: ramLength });

  const scriptValues = {
    _userland_trampoline_address: trampolineStart,
    _eadk_app_end: appEnd,
    _data_section_start_flash: dataLoad,
    _data_section_start_ram: dataStartRam,
    _data_section_end_ram: dataEnd,
    _bss_section_start_ram: bssStartRam,
    _bss_section_end_ram: bssEnd,
    _heap_start: heapStart,
    _heap_end: ramEnd,
  };

  // Address of a symbol plus addend. Returns { value, thumb, sectionSymbol }.
  const symbolValue = (obj, symIndex, addend) => {
    const target = resolve(obj, symIndex);
    if (target.script) return { value: scriptValues[target.script] + addend, thumb: false };
    if (target.undefinedName !== undefined) return { value: addend, thumb: false, weakUndefined: true };
    const { sym } = target;
    if (sym.shndx === SHN_ABS) return { value: sym.value + addend, thumb: false };
    const section = target.obj.sections[sym.shndx];
    if (!section || (!addr.has(section) && !section.merged)) fail(`Symbol ${sym.name || section?.name} is in a section that is not linked.`);
    const thumb = (sym.type === STT_FUNC && (sym.value & 1) === 1) || sym.type === STT_ARM_TFUNC;
    const base = sym.type === STT_FUNC ? sym.value & ~1 : sym.value;
    if (section.merged) {
      // A section symbol + addend points at a string; a named symbol points at
      // its own string and the addend is added afterwards.
      const offset = sym.type === STT_SECTION ? base + addend : base;
      const [where, mapped] = section.mapOffset(section, offset);
      return { value: addr.get(where) + mapped + (sym.type === STT_SECTION ? 0 : addend), thumb, type: sym.type };
    }
    return { value: addr.get(section) + base + addend, thumb, type: sym.type };
  };

  // Build the image.
  const image = new Uint8Array(flashDot - flashStart);
  const imageView = new DataView(image.buffer);
  const put32 = (address, value) => imageView.setUint32(address - flashStart, value >>> 0, true);
  const get32 = (address) => imageView.getUint32(address - flashStart, true);
  const get16 = (address) => imageView.getUint16(address - flashStart, true);
  const put16 = (address, value) => imageView.setUint16(address - flashStart, value & 0xffff, true);

  for (const out of ['info', 'name', 'icon', 'text', 'rodata', 'data']) {
    for (const s of outputs[out]) image.set(contents(s), loadAddress(s) - flashStart);
  }

  for (const out of ['info', 'name', 'icon', 'text', 'rodata', 'data']) {
    for (const s of outputs[out]) {
      if (s.merged) continue; // merged sections have no relocations
      const obj = owner.get(s);
      const vma = addr.get(s);
      const lma = loadAddress(s);
      for (const rel of s.relocs) {
        if (rel.offset + 4 > s.size) fail(`${obj.name}: relocation at ${hex(rel.offset)} is outside ${s.name}.`);
        const at = lma + rel.offset; // where the bytes are in the image
        const P = vma + rel.offset; // the address the code sees
        const where = `${obj.name}: ${RELOC_NAMES[rel.type]} at ${s.name}+${hex(rel.offset)}`;
        switch (rel.type) {
          case R_ARM_NONE:
            break;
          case R_ARM_ABS32: {
            const t = symbolValue(obj, rel.sym, get32(at) | 0);
            put32(at, t.thumb ? t.value | 1 : t.value);
            break;
          }
          case R_ARM_REL32: {
            const t = symbolValue(obj, rel.sym, get32(at) | 0);
            put32(at, (t.thumb ? t.value | 1 : t.value) - P);
            break;
          }
          case R_ARM_PREL31: {
            const word = get32(at);
            const t = symbolValue(obj, rel.sym, ((word & 0x7fffffff) ^ 0x40000000) - 0x40000000);
            const value = (t.thumb ? t.value | 1 : t.value) - P;
            if (value < -0x40000000 || value >= 0x40000000) fail(`${where}: out of range.`);
            put32(at, (value & 0x7fffffff) | (word & 0x80000000));
            break;
          }
          case R_ARM_THM_CALL:
          case R_ARM_THM_JUMP24: {
            const upper = get16(at);
            let lower = get16(at + 2);
            const s10 = (upper >> 10) & 1;
            const i1 = ((lower >> 13) & 1) ^ s10 ? 0 : 1;
            const i2 = ((lower >> 11) & 1) ^ s10 ? 0 : 1;
            let addend = (i1 << 23) | (i2 << 22) | ((upper & 0x3ff) << 12) | ((lower & 0x7ff) << 1);
            addend = (addend | ((s10 ? 0 : 1) << 24)) - (1 << 24);
            const t = symbolValue(obj, rel.sym, addend);
            if (t.weakUndefined) {
              // ld turns a branch to an undefined weak symbol into a NOP (nop.w on Thumb-2).
              put16(at, 0xf3af);
              put16(at + 2, 0x8000);
              break;
            }
            if (t.type === STT_SECTION) {
              // ld treats a branch to a section symbol as a plain long branch.
            } else if (t.thumb) {
              if (rel.type === R_ARM_THM_CALL) lower |= 0x1800; // make sure it's BL, not BLX
            } else {
              fail(`${where}: branch to a non-Thumb symbol is not supported (it would need BLX or a veneer).`);
            }
            const offset = t.value - P;
            if (offset < -(1 << 24) || offset >= (1 << 24)) fail(`${where}: branch out of range.`);
            const sign = offset < 0 ? 1 : 0;
            put16(at, (upper & ~0x7ff) | ((offset >> 12) & 0x3ff) | (sign << 10));
            put16(at + 2, (lower & ~0x2fff) | (((((offset >> 23) & 1) ^ 1) ^ sign) << 13) |
              (((((offset >> 22) & 1) ^ 1) ^ sign) << 11) | ((offset >> 1) & 0x7ff));
            break;
          }
          case R_ARM_THM_MOVW_ABS_NC:
          case R_ARM_THM_MOVT_ABS: {
            // imm16 = imm4:i:imm3:imm8; the REL addend is imm16, sign-extended.
            const upper = get16(at);
            const lower = get16(at + 2);
            const imm16 = ((upper & 0xf) << 12) | ((upper & 0x400) << 1) | ((lower & 0x7000) >> 4) | (lower & 0xff);
            const t = symbolValue(obj, rel.sym, (imm16 ^ 0x8000) - 0x8000);
            let value = (t.thumb ? t.value | 1 : t.value) >>> 0;
            if (rel.type === R_ARM_THM_MOVT_ABS) value >>>= 16;
            value &= 0xffff;
            put16(at, (upper & 0xfbf0) | ((value >> 12) & 0xf) | ((value >> 1) & 0x400));
            put16(at + 2, (lower & 0x8f00) | ((value << 4) & 0x7000) | (value & 0xff));
            break;
          }
          default:
            fail(`${where}: relocation type ${rel.type} is not supported.`);
        }
      }
    }
  }

  // .ARM.exidx contents.
  for (const s of outputs.exidx) {
    let p = addr.get(s);
    for (const entry of exidxEntries.get(s)) {
      if (entry.cantUnwindAfter) {
        const end = addr.get(entry.cantUnwindAfter) + sizeOf(entry.cantUnwindAfter);
        put32(p, (end - p) & 0x7fffffff);
        put32(p + 4, 1);
      } else {
        const t = symbolValue(entry.obj, entry.rel.sym, entry.addend);
        const value = (t.thumb ? t.value | 1 : t.value) - p;
        put32(p, (value & 0x7fffffff) | (entry.word0 & 0x80000000));
        put32(p + 4, entry.word1);
      }
      p += 8;
    }
  }

  // Header.
  const entryPoint = symbolValue(objects[0], objects[0].symbols.findIndex((s) => s && s.name === '_start'), 0);
  put32(flashStart, APP_MAGIC);
  put32(flashStart + 8, nameStart - flashStart);
  put32(flashStart + 12, iconSize);
  put32(flashStart + 16, iconStart - flashStart);
  put32(flashStart + 20, entryPoint.value - flashStart);
  put32(flashStart + 24, appEnd - flashStart);
  put32(flashStart + 28, APP_MAGIC);

  // objcopy -O binary stops at the end of the last section with contents.
  let end = appEnd;
  for (const s of outputs.exidx) end = Math.max(end, addr.get(s) + exidxSize(s));
  if (dataSize > 0) end = dataLoad + dataSize;
  return {
    bin: image.subarray(0, end - flashStart),
    entry: entryPoint.value,
    appEnd,
    externalDataStart: externalObject ? addr.get(externalObject.sections[1]) : null,
    flashUsed: flashDot - flashStart,
    ramUsed: heapStart - ramStart,
  };
}
