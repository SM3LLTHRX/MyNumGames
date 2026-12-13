"""
Orchestration: run every analysis pass over an Image and write the output tree,
then zip it. Deterministic and fast; nothing here fails the whole run because one
optional pass (DWARF, disasm) came up empty.
"""

from __future__ import annotations

import io
import os
import time
import zipfile
from dataclasses import dataclass
from typing import Dict, List, Optional, Set

from . import callgraph, disasm, dwarf as dwarf_mod, report, skeleton, strings, tables
from .image import Image


@dataclass
class Result:
    out_dir: str
    zip_path: str
    files: Dict[str, str]           # relative path -> text content
    binary_files: Dict[str, bytes]
    stats: Dict[str, int]
    elapsed: float


def _safe_fname(name: str) -> str:
    out = "".join(c if (c.isalnum() or c in "._-+") else "_" for c in name)
    return out[:120] or "unnamed"


def strings_by_function(img: Image) -> Dict[str, List[str]]:
    """Map each function to the string literals its code references via relocations."""
    out: Dict[str, List[str]] = {}
    for sec_idx, rels in img.relocs.items():
        sec = img.sections.get(sec_idx)
        if sec is None or not sec.is_exec:
            continue
        for off, rel in rels.items():
            tgt = img.sym(rel.sym_index)
            if tgt is None or not isinstance(tgt.shndx, int):
                continue
            tsec = img.sections.get(int(tgt.shndx))
            if tsec is None or not tsec.is_strings:
                continue
            s = img.read_cstr(int(tgt.shndx), rel.addend)
            if not s:
                continue
            fn = img.func_at(sec_idx, off)
            key = fn.name if fn else f"{sec.name}+{off:#x}"
            lst = out.setdefault(key, [])
            if s not in lst:
                lst.append(s)
    return out


def analyze(img: Image, do_disasm: bool = True, max_disasm_funcs: int = 0) -> Result:
    t0 = time.time()
    files: Dict[str, str] = {}
    binary: Dict[str, bytes] = {}

    cls = report.classify(img)
    dw = dwarf_mod.analyze(img)
    tbls = tables.reconstruct_all(img, dw.array_layouts)
    strs = strings.extract_strings(img)
    edges, rev = callgraph.build(img)
    sbf = strings_by_function(img)

    n_strings = sum(len(v) for v in strs.values())
    n_funcs = len(img.functions())

    # --- summary / elf ---
    files["REPORT.md"] = report.render_summary(
        img, cls, dw.present, len(tbls), n_strings, n_funcs)
    files["elf/header.txt"] = report.render_header(img)
    files["elf/sections.txt"] = report.render_sections(img)
    files["elf/symbols.txt"] = report.render_symbols(img)
    files["elf/relocations.txt"] = report.render_relocations(img)

    # --- recovered (exact) ---
    th = ["/* Byte-exact data tables reconstructed from relocations. */",
          "#include <stddef.h>", ""]
    for t in tbls:
        th.append(tables.render_table(t))
    files["recovered/data_tables.h"] = "\n".join(th) + "\n"
    files["recovered/strings.txt"] = strings.render(strs)

    # --- dwarf ---
    if dw.present:
        files["dwarf/functions.txt"] = dwarf_mod.render_functions(dw)
        files["dwarf/types.h"] = "/* Recovered types from DWARF. */\n\n" + dw.types_c
        if dw.line_map:
            lm = ["# address -> file:line"]
            lm += [f"{a:#010x}  {f}:{l}" for a, f, l in dw.line_map]
            files["dwarf/source_map.txt"] = "\n".join(lm) + "\n"

    # --- call graph ---
    files["disasm/callgraph.txt"] = callgraph.render(edges, rev)
    files["disasm/callgraph.dot"] = callgraph.render_dot(edges)

    # --- disassembly ---
    n_disasm = 0
    if do_disasm:
        funcs = img.functions()
        if max_disasm_funcs and max_disasm_funcs > 0:
            funcs = funcs[:max_disasm_funcs]
        if disasm.have_capstone():
            for s in funcs:
                try:
                    files[f"disasm/fn/{_safe_fname(s.name)}.s"] = disasm.disassemble_function(img, s)
                    n_disasm += 1
                except Exception as e:
                    files[f"disasm/fn/{_safe_fname(s.name)}.s"] = f"; disasm failed: {e}\n"
        else:
            files["disasm/_note.txt"] = ("capstone not installed; install it for per-function "
                                         "annotated disassembly. Falling back to objdump dump.\n")

    # --- src scaffold ---
    sk = skeleton.emit(img, dw, edges, sbf)
    for rel, content in sk.items():
        files[f"src/{rel}"] = content

    stats = {
        "tables": len(tbls),
        "strings": n_strings,
        "functions": n_funcs,
        "disasm_functions": n_disasm,
        "relocations": sum(len(v) for v in img.relocs.values()),
        "dwarf_funcs": len(dw.funcs),
        "dwarf": 1 if dw.present else 0,
    }
    return Result("", "", files, binary, stats, time.time() - t0)


def write_tree(res: Result, out_root: str, stem: str) -> Result:
    base = os.path.join(out_root, f"{stem}_deobf")
    for rel, content in res.files.items():
        path = os.path.join(base, rel)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(content)
    for rel, blob in res.binary_files.items():
        path = os.path.join(base, rel)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as fh:
            fh.write(blob)
    res.out_dir = base
    return res


def write_zip(res: Result, out_root: str, stem: str) -> str:
    zip_path = os.path.join(out_root, f"{stem}_deobf.zip")
    root = f"{stem}_deobf"
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for rel, content in sorted(res.files.items()):
            z.writestr(f"{root}/{rel}", content)
        for rel, blob in sorted(res.binary_files.items()):
            z.writestr(f"{root}/{rel}", blob)
    res.zip_path = zip_path
    return zip_path


def deobfuscate(data: bytes, name: str, out_root: str,
                do_disasm: bool = True, max_disasm_funcs: int = 0,
                write_dir: bool = False) -> Result:
    img = Image(data, name=name)
    res = analyze(img, do_disasm=do_disasm, max_disasm_funcs=max_disasm_funcs)
    stem = _safe_fname(os.path.splitext(os.path.basename(name))[0]) or "app"
    os.makedirs(out_root, exist_ok=True)
    if write_dir:
        write_tree(res, out_root, stem)
    write_zip(res, out_root, stem)
    return res
