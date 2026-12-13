"""ELF-level reports: header, sections, symbols, relocations, and the top-level summary."""

from __future__ import annotations

from typing import List

from .image import Image

# NumWorks EADK required exports / known imports, used to classify an app.
EADK_EXPORTS = ("main", "eadk_app_name", "eadk_api_level", "eadk_app_icon")


def render_header(img: Image) -> str:
    e = img.elf
    lines = ["# ELF header", ""]
    lines.append(f"class:        ELF{img.ei_class}")
    lines.append(f"endianness:   {'little' if img.little_endian else 'big'}")
    lines.append(f"type:         {img.e_type}")
    lines.append(f"machine:      {img.e_machine}")
    lines.append(f"flags:        {e['e_flags']:#010x}")
    lines.append(f"sections:     {e['e_shnum']}")
    lines.append(f"relocatable:  {img.is_relocatable_arm}")
    return "\n".join(lines) + "\n"


def render_sections(img: Image) -> str:
    lines = ["# Sections", "",
             f"{'idx':>3}  {'name':<34} {'type':<14} {'size':>8}  flags"]
    for idx in sorted(img.sections):
        s = img.sections[idx]
        fl = []
        if s.is_alloc: fl.append("A")
        if s.is_exec: fl.append("X")
        if s.is_strings: fl.append("S")
        if s.flags & SecMerge: fl.append("M")
        lines.append(f"{idx:>3}  {s.name:<34} {s.sh_type:<14} {s.size:>8}  {''.join(fl)}")
    return "\n".join(lines) + "\n"


SecMerge = 0x10


def render_symbols(img: Image) -> str:
    lines = ["# Symbols", "",
             f"{'value':>10} {'size':>8}  {'type':<12} {'bind':<10} section  name"]
    for s in img.syms:
        if not s.name:
            continue
        sec = img.sections[s.shndx].name if isinstance(s.shndx, int) else str(s.shndx)
        lines.append(f"{s.value:>#10x} {s.size:>8}  {s.type:<12} {s.bind:<10} {sec:<22} {s.name}")
    return "\n".join(lines) + "\n"


def render_relocations(img: Image) -> str:
    lines = ["# Relocations (grouped by the section they patch)", ""]
    counts = {}
    for sec_idx, rels in sorted(img.relocs.items()):
        sec = img.sections.get(sec_idx)
        if sec is None:
            continue
        lines.append(f"\n==== {sec.name}  ({len(rels)} relocs) ====")
        for off in sorted(rels):
            r = rels[off]
            counts[r.type_name] = counts.get(r.type_name, 0) + 1
            sym = img.sym(r.sym_index)
            sname = (sym.name if sym and sym.name else
                     (img.sections[sym.shndx].name if sym and isinstance(sym.shndx, int) else "?"))
            lines.append(f"  {off:#08x}  {r.type_name:<20} {sname}")
    head = ["# Relocation type histogram"]
    for t in sorted(counts, key=lambda k: -counts[k]):
        head.append(f"  {t:<22} {counts[t]}")
    return "\n".join(head) + "\n\n" + "\n".join(lines) + "\n"


def classify(img: Image) -> dict:
    sym_names = {s.name for s in img.syms if s.name}
    exports = [e for e in EADK_EXPORTS if e in sym_names]
    undef = [s.name for s in img.undefined_syms()]
    eadk_undef = [n for n in undef if n.startswith("eadk_")]
    non_eadk_undef = [n for n in undef if not n.startswith("eadk_")]
    return {
        "is_nwa": img.is_relocatable_arm and len(exports) >= 2,
        "eadk_exports": exports,
        "missing_exports": [e for e in EADK_EXPORTS if e not in sym_names],
        "eadk_imports": sorted(eadk_undef),
        "other_undefined": sorted(non_eadk_undef),
    }


def render_summary(img: Image, cls: dict, dwarf_present: bool, n_tables: int,
                   n_strings: int, n_funcs: int) -> str:
    L = []
    L.append(f"# NWA deobfuscation report — {img.name}")
    L.append("")
    L.append(f"- ELF: ELF{img.ei_class} {('LE' if img.little_endian else 'BE')} "
             f"{img.e_type} / {img.e_machine}  (relocatable ARM: {img.is_relocatable_arm})")
    L.append(f"- Looks like a NumWorks app: **{cls['is_nwa']}**")
    if cls["eadk_exports"]:
        L.append(f"- EADK exports present: {', '.join(cls['eadk_exports'])}")
    if cls["missing_exports"]:
        L.append(f"- EADK exports missing: {', '.join(cls['missing_exports'])}")
    if cls["eadk_imports"]:
        L.append(f"- EADK imports (firmware-resolved): {', '.join(cls['eadk_imports'])}")
    if cls["other_undefined"]:
        L.append(f"- Other undefined symbols (must be bundled to relink): "
                 f"{', '.join(cls['other_undefined'])}")
    L.append("")
    L.append("## What was recovered")
    L.append(f"- Data tables reconstructed byte-exact from relocations: **{n_tables}**  "
             "→ `recovered/data_tables.h`")
    L.append(f"- Strings: **{n_strings}**  → `recovered/strings.txt`")
    L.append(f"- Functions (symbols): **{n_funcs}**  → `elf/symbols.txt`, `disasm/`")
    L.append(f"- DWARF debug info: **{'present' if dwarf_present else 'absent'}**"
             + ("  → `dwarf/functions.txt`, `dwarf/types.h`, `dwarf/source_map.txt`, `src/`"
                if dwarf_present else "  (names are LTO-minified; disasm + data are still exact)"))
    L.append("")
    L.append("## How to read this")
    L.append("- `recovered/` is **exact**: the data tables and strings are reproduced bit-for-bit")
    L.append("  from the file's own relocations — this is the real deobfuscation of the content.")
    L.append("- `disasm/` is the exact machine code, annotated with resolved call targets and")
    L.append("  string loads. `disasm/callgraph.txt` is built straight from call relocations.")
    if dwarf_present:
        L.append("- `dwarf/` and `src/` recover the **original** names, types, file/line and")
        L.append("  function signatures from the retained debug info.")
    else:
        L.append("- No DWARF: original identifiers are not in the file. `src/` is a scaffold whose")
        L.append("  names are derived from symbols; it is a map of the binary, not reconstructed C.")
    return "\n".join(L) + "\n"
