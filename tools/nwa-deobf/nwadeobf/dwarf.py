"""
DWARF recovery.

NumWorks apps are frequently shipped with ``.debug_info`` intact even though the
symbol names are LTO-minified. When present, DWARF hands back the *original*
function names, their source file/line, parameter and local names, and the real
struct/enum/typedef definitions - i.e. the actual deobfuscated structure. All of
this is best-effort: any malformed/absent DWARF degrades to "no DWARF", never an
exception.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, List, Optional

from .image import Image


@dataclass
class Param:
    name: str
    type: str


@dataclass
class Func:
    name: str
    decl_file: str
    decl_line: int
    ret: str
    params: List[Param] = field(default_factory=list)
    locals: List[Param] = field(default_factory=list)
    low_pc: Optional[int] = None
    external: bool = False


@dataclass
class Global:
    name: str
    type: str
    decl_file: str
    decl_line: int


@dataclass
class Member:
    name: str
    type: str
    offset: int
    size: int


@dataclass
class Layout:
    """Element layout of a global array, recovered from DWARF — lets the table
    reconstructor group an all-pointer blob into its real struct records."""
    name: str                 # global name (e.g. KB)
    elem_size: int            # bytes per element (Entry -> 8)
    count: int
    elem_kind: str            # "struct" | "ptr" | "base"
    elem_name: str            # struct/typedef/type name
    members: List[Member] = field(default_factory=list)


@dataclass
class DwarfInfo:
    present: bool
    producer: str
    funcs: List[Func] = field(default_factory=list)
    globals: List[Global] = field(default_factory=list)
    types_c: str = ""
    line_map: List[tuple] = field(default_factory=list)   # (addr, file, line)
    array_layouts: Dict[str, Layout] = field(default_factory=dict)


def _attr(die, name, default=None):
    a = die.attributes.get(name)
    return a.value if a is not None else default


def _str(v) -> str:
    if isinstance(v, bytes):
        try:
            return v.decode("utf-8")
        except UnicodeDecodeError:
            return v.decode("latin1")
    return v if isinstance(v, str) else ("" if v is None else str(v))


class _TypeResolver:
    def __init__(self, dwarf):
        self.dwarf = dwarf
        self._cache: Dict[int, str] = {}

    def name_of(self, die, depth: int = 0) -> str:
        if die is None or depth > 16:
            return "void"
        key = die.offset
        if key in self._cache:
            return self._cache[key]
        self._cache[key] = "..."  # break cycles
        result = self._compute(die, depth)
        self._cache[key] = result
        return result

    def _ref(self, die):
        try:
            return die.get_DIE_from_attribute("DW_AT_type")
        except Exception:
            return None

    def _compute(self, die, depth: int) -> str:
        tag = die.tag
        nm = _str(_attr(die, "DW_AT_name"))
        if tag == "DW_TAG_base_type":
            return nm or "int"
        if tag == "DW_TAG_typedef":
            return nm or self.name_of(self._ref(die), depth + 1)
        if tag in ("DW_TAG_structure_type",):
            return f"struct {nm}" if nm else "struct {...}"
        if tag == "DW_TAG_union_type":
            return f"union {nm}" if nm else "union {...}"
        if tag == "DW_TAG_enumeration_type":
            return f"enum {nm}" if nm else "enum {...}"
        if tag == "DW_TAG_pointer_type":
            return self.name_of(self._ref(die), depth + 1) + " *"
        if tag == "DW_TAG_const_type":
            return "const " + self.name_of(self._ref(die), depth + 1)
        if tag == "DW_TAG_volatile_type":
            return "volatile " + self.name_of(self._ref(die), depth + 1)
        if tag == "DW_TAG_array_type":
            inner = self.name_of(self._ref(die), depth + 1)
            n = self._array_len(die)
            return f"{inner}[{n if n is not None else ''}]"
        if nm:
            return nm
        return self.name_of(self._ref(die), depth + 1)

    def _array_len(self, die) -> Optional[int]:
        for child in die.iter_children():
            if child.tag == "DW_TAG_subrange_type":
                ub = _attr(child, "DW_AT_upper_bound")
                cnt = _attr(child, "DW_AT_count")
                if isinstance(cnt, int):
                    return cnt
                if isinstance(ub, int):
                    return ub + 1
        return None


def _file_name(dwarf, cu, idx) -> str:
    if not isinstance(idx, int):
        return ""
    try:
        lp = dwarf.line_program_for_CU(cu)
        if lp is None:
            return ""
        entries = lp.header["file_entry"]
        ver = lp.header["version"]
        # DWARF<=4: file index is 1-based; DWARF5: 0-based
        i = idx if ver >= 5 else idx - 1
        if 0 <= i < len(entries):
            return _str(entries[i].name)
    except Exception:
        return ""
    return ""


def analyze(img: Image) -> DwarfInfo:
    if not img.elf.has_dwarf_info():
        return DwarfInfo(present=False, producer="")
    try:
        dwarf = img.elf.get_dwarf_info()
    except Exception:
        return DwarfInfo(present=False, producer="")

    resolver = _TypeResolver(dwarf)
    funcs: List[Func] = []
    globals_: List[Global] = []
    array_layouts: Dict[str, Layout] = {}
    struct_defs: List[str] = []
    enum_defs: List[str] = []
    typedef_defs: List[str] = []
    seen_types = set()
    producer = ""

    try:
        cus = list(dwarf.iter_CUs())
    except Exception:
        return DwarfInfo(present=False, producer="")

    for cu in cus:
        try:
            top = cu.get_top_DIE()
        except Exception:
            continue
        if not producer:
            producer = _str(_attr(top, "DW_AT_producer"))
        for die in cu.iter_DIEs():
            try:
                tag = die.tag
                if tag == "DW_TAG_subprogram":
                    name = _str(_attr(die, "DW_AT_name"))
                    if not name:
                        continue
                    ret = resolver.name_of(_safe_ref(die))
                    params, locals_ = _collect_params(die, resolver)
                    funcs.append(Func(
                        name=name,
                        decl_file=_file_name(dwarf, cu, _attr(die, "DW_AT_decl_file")),
                        decl_line=_attr(die, "DW_AT_decl_line", 0) or 0,
                        ret=ret,
                        params=params,
                        locals=locals_,
                        low_pc=_attr(die, "DW_AT_low_pc"),
                        external=bool(_attr(die, "DW_AT_external", False)),
                    ))
                elif tag == "DW_TAG_variable" and die.get_parent() and die.get_parent().tag == "DW_TAG_compile_unit":
                    name = _str(_attr(die, "DW_AT_name"))
                    if name:
                        globals_.append(Global(
                            name=name,
                            type=resolver.name_of(_safe_ref(die)),
                            decl_file=_file_name(dwarf, cu, _attr(die, "DW_AT_decl_file")),
                            decl_line=_attr(die, "DW_AT_decl_line", 0) or 0,
                        ))
                        lay = _array_layout(name, _safe_ref(die), resolver)
                        if lay is not None:
                            array_layouts.setdefault(name, lay)
                elif tag == "DW_TAG_structure_type":
                    s = _render_struct(die, resolver)
                    if s and s not in seen_types:
                        seen_types.add(s)
                        struct_defs.append(s)
                elif tag == "DW_TAG_enumeration_type":
                    s = _render_enum(die)
                    if s and s not in seen_types:
                        seen_types.add(s)
                        enum_defs.append(s)
                elif tag == "DW_TAG_typedef":
                    nm = _str(_attr(die, "DW_AT_name"))
                    if nm:
                        td = f"typedef {resolver.name_of(_safe_ref(die))} {nm};"
                        if td not in seen_types:
                            seen_types.add(td)
                            typedef_defs.append(td)
            except Exception:
                continue

    line_map = _line_map(dwarf, cus)
    types_c = "\n\n".join(enum_defs + struct_defs) + ("\n\n" if typedef_defs else "") + "\n".join(typedef_defs)
    funcs.sort(key=lambda f: (f.decl_file, f.decl_line, f.name))
    return DwarfInfo(
        present=True,
        producer=producer,
        funcs=funcs,
        globals=globals_,
        types_c=types_c.strip() + "\n",
        line_map=line_map,
        array_layouts=array_layouts,
    )


def _peel(die):
    """Strip const/volatile/typedef wrappers, returning the underlying DIE."""
    for _ in range(16):
        if die is None:
            return None
        if die.tag in ("DW_TAG_const_type", "DW_TAG_volatile_type", "DW_TAG_typedef"):
            die = _safe_ref(die)
            continue
        return die
    return die


def _peel_named(die):
    """Like _peel, but also return the last typedef name seen while peeling."""
    tdname = None
    for _ in range(16):
        if die is None:
            return None, tdname
        if die.tag == "DW_TAG_typedef":
            tdname = _str(_attr(die, "DW_AT_name")) or tdname
            die = _safe_ref(die)
            continue
        if die.tag in ("DW_TAG_const_type", "DW_TAG_volatile_type"):
            die = _safe_ref(die)
            continue
        return die, tdname
    return die, tdname


def _byte_size(die) -> Optional[int]:
    die = _peel(die)
    if die is None:
        return None
    bs = _attr(die, "DW_AT_byte_size")
    if isinstance(bs, int):
        return bs
    if die.tag == "DW_TAG_pointer_type":
        return 4
    return None


def _array_layout(name, type_die, resolver) -> Optional["Layout"]:
    arr = _peel(type_die)
    if arr is None or arr.tag != "DW_TAG_array_type":
        return None
    # count
    count = None
    for child in arr.iter_children():
        if child.tag == "DW_TAG_subrange_type":
            cnt = _attr(child, "DW_AT_count")
            ub = _attr(child, "DW_AT_upper_bound")
            if isinstance(cnt, int):
                count = cnt
            elif isinstance(ub, int):
                count = ub + 1
    elem_die, typedef_name = _peel_named(_safe_ref(arr))
    if elem_die is None:
        return None
    esize = _byte_size(elem_die)
    if not esize or esize % 4 != 0:
        return None
    if elem_die.tag in ("DW_TAG_structure_type", "DW_TAG_union_type"):
        kind = "struct"
        ename = _str(_attr(elem_die, "DW_AT_name")) or typedef_name or name + "_rec"
        members = []
        for m in elem_die.iter_children():
            if m.tag != "DW_TAG_member":
                continue
            mloc = _attr(m, "DW_AT_data_member_location", 0)
            members.append(Member(
                name=_str(_attr(m, "DW_AT_name")) or f"f{len(members)}",
                type=resolver.name_of(_safe_ref(m)),
                offset=mloc if isinstance(mloc, int) else 0,
                size=_byte_size(_safe_ref(m)) or 4,
            ))
        return Layout(name, esize, count or 0, kind, ename, members)
    if elem_die.tag == "DW_TAG_pointer_type":
        return Layout(name, 4, count or 0, "ptr", resolver.name_of(elem_die), [])
    return Layout(name, esize, count or 0, "base", resolver.name_of(elem_die), [])


def _safe_ref(die):
    try:
        return die.get_DIE_from_attribute("DW_AT_type")
    except Exception:
        return None


def _collect_params(die, resolver):
    params, locals_ = [], []
    for child in die.iter_children():
        if child.tag == "DW_TAG_formal_parameter":
            params.append(Param(_str(_attr(child, "DW_AT_name")) or f"a{len(params)}",
                                 resolver.name_of(_safe_ref(child))))
        elif child.tag == "DW_TAG_variable":
            nm = _str(_attr(child, "DW_AT_name"))
            if nm:
                locals_.append(Param(nm, resolver.name_of(_safe_ref(child))))
    return params, locals_


def _render_struct(die, resolver) -> str:
    nm = _str(_attr(die, "DW_AT_name"))
    members = []
    for child in die.iter_children():
        if child.tag != "DW_TAG_member":
            continue
        mnm = _str(_attr(child, "DW_AT_name")) or f"field{len(members)}"
        mty = resolver.name_of(_safe_ref(child))
        if "[" in mty:  # move array dims next to the name
            base, dim = mty.split("[", 1)
            members.append(f"    {base.strip()} {mnm}[{dim}")
        else:
            members.append(f"    {mty} {mnm};")
    if not members:
        return ""
    head = f"struct {nm} {{" if nm else "struct {"
    return head + "\n" + "\n".join(members) + "\n};"


def _render_enum(die) -> str:
    nm = _str(_attr(die, "DW_AT_name"))
    vals = []
    for child in die.iter_children():
        if child.tag == "DW_TAG_enumerator":
            en = _str(_attr(child, "DW_AT_name"))
            ev = _attr(child, "DW_AT_const_value", 0)
            vals.append(f"    {en} = {ev},")
    if not vals:
        return ""
    head = f"enum {nm} {{" if nm else "enum {"
    return head + "\n" + "\n".join(vals) + "\n};"


def _line_map(dwarf, cus):
    out = []
    for cu in cus:
        try:
            lp = dwarf.line_program_for_CU(cu)
            if lp is None:
                continue
            for e in lp.get_entries():
                st = e.state
                if st is None or st.end_sequence:
                    continue
                fname = _file_name(dwarf, cu, st.file)
                out.append((st.address, fname, st.line))
        except Exception:
            continue
    out.sort(key=lambda t: t[0])
    return out


def render_functions(info: DwarfInfo) -> str:
    lines = [f"# DWARF functions  (producer: {info.producer or 'unknown'})",
             f"# {len(info.funcs)} subprograms, {len(info.globals)} globals\n"]
    for f in info.funcs:
        loc = f"{f.decl_file}:{f.decl_line}" if f.decl_file else f"line {f.decl_line}"
        ext = "extern " if f.external else ""
        plist = ", ".join(f"{p.type} {p.name}" for p in f.params) or "void"
        lines.append(f"{ext}{f.ret} {f.name}({plist});   /* {loc} */")
        for lv in f.locals:
            lines.append(f"    local: {lv.type} {lv.name}")
    if info.globals:
        lines.append("\n# Globals")
        for g in info.globals:
            loc = f"{g.decl_file}:{g.decl_line}" if g.decl_file else ""
            lines.append(f"{g.type} {g.name};   /* {loc} */")
    return "\n".join(lines) + "\n"
