"""
C skeleton emitter.

When DWARF is present we can emit a genuinely useful source scaffold: the real
types, the real global declarations, and one stub per function carrying its true
signature, source location, locals, and the list of functions it calls plus the
string literals it references (both pulled from the call graph and the data
resolution). The bodies are intentionally stubs — this is a navigable map of the
program, byte-exact in its data and honest about what is recovered vs. inferred,
not a decompiler's guess at the original statements.

Without DWARF the same scaffold is emitted from symbol names so the file is still
a complete index of the binary.
"""

from __future__ import annotations

from typing import Dict, List, Set

from .image import Image
from .dwarf import DwarfInfo


def emit(img: Image, dwarf: DwarfInfo, edges: Dict[str, Set[str]],
         strings_by_func: Dict[str, List[str]]) -> Dict[str, str]:
    files: Dict[str, str] = {}
    files["types.h"] = _types_h(dwarf)
    files["globals.h"] = _globals_h(img, dwarf)
    files["app.c"] = _app_c(img, dwarf, edges, strings_by_func)
    return files


def _types_h(dwarf: DwarfInfo) -> str:
    L = ["/* Recovered types (from DWARF debug info). */",
         "#ifndef NWA_TYPES_H", "#define NWA_TYPES_H", "",
         "#include <stdint.h>", "#include <stddef.h>", ""]
    if dwarf.present and dwarf.types_c.strip():
        L.append(dwarf.types_c)
    else:
        L.append("/* No DWARF type information available. */")
    L.append("")
    L.append("#endif")
    return "\n".join(L) + "\n"


def _globals_h(img: Image, dwarf: DwarfInfo) -> str:
    L = ["/* Recovered globals. */", '#include "types.h"', ""]
    if dwarf.present and dwarf.globals:
        for g in dwarf.globals:
            loc = f"  /* {g.decl_file}:{g.decl_line} */" if g.decl_file else ""
            L.append(f"extern {g.type} {g.name};{loc}")
    else:
        for s in img.objects():
            if s.name and s.defined:
                L.append(f"extern unsigned char {_c(s.name)}[{s.size}];  /* {img.sections[s.shndx].name} */")
    return "\n".join(L) + "\n"


def _c(name: str) -> str:
    return "".join(ch if (ch.isalnum() or ch == "_") else "_" for ch in name)


def _app_c(img: Image, dwarf: DwarfInfo, edges, strings_by_func) -> str:
    L = ['/* Function scaffold.', " *",
         " * Each stub has the recovered signature and, in its body comment, the",
         " * functions it calls and the string literals it references. Data tables",
         " * live in ../recovered/data_tables.h and are byte-exact.",
         " */",
         '#include "types.h"', '#include "globals.h"', ""]

    if dwarf.present and dwarf.funcs:
        for f in dwarf.funcs:
            plist = ", ".join(f"{p.type} {p.name}" for p in f.params) or "void"
            loc = f"{f.decl_file}:{f.decl_line}" if f.decl_file else f"line {f.decl_line}"
            L.append(f"/* {loc} */")
            L.append(f"{f.ret} {f.name}({plist}) {{")
            for lv in f.locals:
                L.append(f"    /* local: {lv.type} {lv.name}; */")
            _emit_refs(L, f.name, edges, strings_by_func)
            if f.ret not in ("void", ""):
                L.append("    return 0;  /* stub */")
            L.append("}")
            L.append("")
    else:
        for s in img.functions():
            L.append(f"/* {img.sections[s.shndx].name}+{s.value:#x}  size={s.size} */")
            L.append(f"void {_c(s.name)}(void) {{")
            _emit_refs(L, s.name, edges, strings_by_func)
            L.append("}")
            L.append("")
    return "\n".join(L) + "\n"


def _emit_refs(L, fname, edges, strings_by_func):
    callees = sorted(edges.get(fname, []))
    if callees:
        L.append(f"    /* calls: {', '.join(callees)} */")
    strs = strings_by_func.get(fname, [])
    if strs:
        shown = ", ".join(repr(s) for s in strs[:12])
        more = "" if len(strs) <= 12 else f" (+{len(strs) - 12} more)"
        L.append(f"    /* strings: {shown}{more} */")
