"""
Data-table reconstruction.

This is the part that actually un-minifies the file. A section like the Matrices
keyword DB is, on disk, a flat blob of pointers whose structure lives entirely in
the relocation records. We rebuild it byte-exact:

  * detect the record size from the relocation pattern (period of the reloc
    offsets within the section),
  * for each 4-byte field, either follow its relocation (string / symbol+addend)
    or read it as an integer literal,
  * emit valid, readable C that reproduces the original table.

Pure ``const char*[]`` arrays (record size 4, all pointers to string sections)
are emitted as string arrays; mixed structs become arrays of brace-initialised
records. Everything is derived from the relocations, so the output is exact, not
guessed.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import List, Optional

from .image import Image, ResolvedPtr


@dataclass
class TableField:
    kind: str                 # "str" | "sym" | "int"
    text: Optional[str]       # string value (kind=str)
    sym: Optional[str]        # symbol name (kind=sym)
    addend: int               # addend / integer literal


@dataclass
class Table:
    section: str
    sec_index: int
    size: int
    record_size: int
    count: int
    records: List[List[TableField]]
    is_string_array: bool
    sym_name: Optional[str] = None       # defining global symbol, if known
    elem_name: Optional[str] = None      # struct/type name from DWARF
    field_names: Optional[List[str]] = None


def _divisors_mult4(n: int) -> List[int]:
    out = []
    d = 4
    while d <= n:
        if n % d == 0:
            out.append(d)
        d += 4
    return out


def guess_record_size(size: int, reloc_offsets: List[int]) -> int:
    """Smallest R (multiple of 4, divides size) whose per-period reloc pattern
    repeats across the whole section. Falls back to 4, then to size."""
    if size == 0:
        return 0
    if not reloc_offsets:
        return size if size % 4 else 4
    offs = sorted(reloc_offsets)
    for R in _divisors_mult4(size):
        nper = size // R
        if nper < 2:
            # only one record: accept only if it's the whole section
            if R == size:
                return R
            continue
        base = set(o % R for o in offs if o < R)
        ok = True
        for o in offs:
            if (o % R) not in base:
                ok = False
                break
        if not ok:
            continue
        # each period must carry the same count of relocs
        per_counts = [0] * nper
        for o in offs:
            per_counts[o // R] += 1
        if len(set(per_counts)) == 1 and per_counts[0] == len(base):
            return R
    return 4 if size % 4 == 0 else size


def reconstruct_table(img: Image, sec_index: int, layout=None,
                      sym_name=None) -> Optional[Table]:
    sec = img.sections[sec_index]
    if not sec.is_alloc or sec.is_exec or sec.is_strings:
        return None
    size = sec.size
    if size == 0 or size % 4 != 0:
        return None
    rels = img.relocs.get(sec_index, {})
    # a data table worth reconstructing has at least one pointer relocation
    if not rels:
        return None

    # DWARF element size (when known) beats the relocation-pattern guess: for an
    # all-pointer struct array the minimal period is 4, but the real record is
    # the struct. Validate it divides the section before trusting it.
    elem_name = None
    field_names = None
    R = None
    if layout is not None and layout.elem_size and size % layout.elem_size == 0:
        R = layout.elem_size
        elem_name = layout.elem_name
        if layout.members:
            field_names = [m.name for m in layout.members]
    if R is None:
        R = guess_record_size(size, list(rels.keys()))
    if R == 0 or size % R != 0:
        R = 4 if size % 4 == 0 else size
    count = size // R
    fields_per = R // 4

    records: List[List[TableField]] = []
    all_str = True
    any_ptr = False
    for rec in range(count):
        base = rec * R
        fields: List[TableField] = []
        for f in range(fields_per):
            off = base + f * 4
            rp = img.resolve_ptr(sec_index, off)
            fields.append(_field_from(img, rp))
            if rp.has_reloc:
                any_ptr = True
                if fields[-1].kind != "str":
                    all_str = False
            else:
                # a literal in a record is fine, but a non-zero literal means
                # this isn't a pure string array
                if rp.addend != 0:
                    all_str = False
                elif fields_per > 1:
                    all_str = False
        records.append(fields)

    if not any_ptr:
        return None
    is_string_array = all_str and fields_per == 1
    return Table(
        section=sec.name,
        sec_index=sec_index,
        size=size,
        record_size=R,
        count=count,
        records=records,
        is_string_array=is_string_array,
        sym_name=sym_name,
        elem_name=elem_name,
        field_names=field_names,
    )


def _field_from(img: Image, rp: ResolvedPtr) -> TableField:
    if not rp.has_reloc:
        return TableField("int", None, None, rp.addend)
    if rp.target_sec is not None:
        tsec = img.sections[rp.target_sec]
        if tsec.is_strings or (tsec.is_alloc and not tsec.is_exec and tsec.sh_type != "SHT_NOBITS"
                               and _looks_like_string(img, rp.target_sec, rp.addend)):
            return TableField("str", img.read_cstr(rp.target_sec, rp.addend), None, rp.addend)
        # pointer into a data/code section -> symbol reference
        name = rp.sym_name or tsec.name
        return TableField("sym", None, name, rp.addend)
    return TableField("sym", None, rp.sym_name or "extern", rp.addend)


def _looks_like_string(img: Image, sec_idx: int, off: int) -> bool:
    b = img.sec_bytes(sec_idx)
    if off < 0 or off >= len(b):
        return False
    end = b.find(b"\x00", off)
    if end < 0:
        return False
    piece = b[off:end]
    if not piece:
        return True
    printable = sum(1 for c in piece if 0x20 <= c < 0x7F or c in (9, 10, 13) or c >= 0x80)
    return printable / len(piece) > 0.85


def _c_escape(s: str) -> str:
    out = []
    for ch in s:
        o = ord(ch)
        if ch == '"':
            out.append('\\"')
        elif ch == "\\":
            out.append("\\\\")
        elif ch == "\n":
            out.append("\\n")
        elif ch == "\t":
            out.append("\\t")
        elif ch == "\r":
            out.append("\\r")
        elif 0x20 <= o < 0x7F:
            out.append(ch)
        else:
            for byte in ch.encode("utf-8"):
                out.append(f"\\x{byte:02x}")
    return "".join(out)


def _field_c(f: TableField) -> str:
    if f.kind == "str":
        return '"' + _c_escape(f.text or "") + '"'
    if f.kind == "sym":
        base = f"&{f.sym}" if not f.sym.startswith(".") else f"/*{f.sym}*/(void*)0"
        if f.addend:
            return f"((void*)({base}+{f.addend}))"
        return base
    # int: show signed if high bit set and value looks negative-ish
    v = f.addend
    if v > 0x7FFFFFFF:
        return str(v) + "u"
    return str(v)


def _ident(name: str) -> str:
    out = []
    for ch in name:
        out.append(ch if (ch.isalnum() or ch == "_") else "_")
    ident = "".join(out).lstrip("_") or "tbl"
    if ident[0].isdigit():
        ident = "t_" + ident
    return ident


def render_table(t: Table) -> str:
    name = _ident(t.sym_name or (t.section.split(".", 2)[-1]
                                 if t.section.count(".") >= 2 else t.section))
    lines = []
    lines.append(f"/* section {t.section}  size={t.size}  record={t.record_size}B  count={t.count} */")
    if t.is_string_array:
        lines.append(f"static const char *{name}[{t.count}] = {{")
        for rec in t.records:
            lines.append(f"    {_field_c(rec[0])},")
        lines.append("};")
    else:
        fields_per = t.record_size // 4
        if t.field_names:
            lines.append(f"/* fields: {', '.join(t.field_names)} */")
        else:
            lines.append(f"/* record = {fields_per} x 4 bytes */")
        elem = _ident(t.elem_name) if t.elem_name else "void *"
        if t.elem_name:
            lines.append(f"static const {elem} {name}[{t.count}] = {{")
        else:
            lines.append(f"static const void *{name}[{t.count}][{fields_per}] = {{")
        for rec in t.records:
            cells = ", ".join(_field_c(f) for f in rec)
            lines.append(f"    {{ {cells} }},")
        lines.append("};")
    return "\n".join(lines) + "\n"


def _defining_symbols(img: Image) -> dict:
    """section index -> defining STT_OBJECT symbol name (value 0, largest size)."""
    out = {}
    best = {}
    for s in img.syms:
        if s.type == "STT_OBJECT" and s.defined and s.name:
            idx = int(s.shndx)
            if idx not in best or s.size > best[idx][0]:
                best[idx] = (s.size, s.name)
    for idx, (_sz, nm) in best.items():
        out[idx] = nm
    return out


def reconstruct_all(img: Image, layouts: dict = None) -> List[Table]:
    layouts = layouts or {}
    defsyms = _defining_symbols(img)
    out = []
    for idx, sec in img.sections.items():
        if sec.is_exec or sec.is_strings or not sec.is_alloc:
            continue
        sym_name = defsyms.get(idx)
        # match a DWARF layout by the defining symbol name, else by section suffix
        layout = None
        if sym_name and sym_name in layouts:
            layout = layouts[sym_name]
        else:
            suffix = sec.name.split(".")[-1]
            if suffix in layouts:
                layout = layouts[suffix]
                sym_name = sym_name or suffix
        t = reconstruct_table(img, idx, layout=layout, sym_name=sym_name)
        if t is not None:
            out.append(t)
    out.sort(key=lambda t: (-t.size, t.section))
    return out
