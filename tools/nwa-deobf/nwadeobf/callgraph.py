"""
Call graph, built purely from relocations.

Every call in a relocatable ARM object is a ``R_ARM_THM_CALL`` / ``R_ARM_CALL``
(or the ``*_JUMP24`` tail-call variants) relocation sitting at some offset inside
a function. The caller is the function symbol whose range covers that offset; the
callee is the relocation's target symbol. No disassembly is needed, so this is
fast and always available even when capstone isn't installed.
"""

from __future__ import annotations

from collections import defaultdict
from typing import Dict, List, Set, Tuple

from .image import Image

CALL_TYPES = {
    "R_ARM_THM_CALL", "R_ARM_CALL", "R_ARM_THM_JUMP24", "R_ARM_JUMP24",
    "R_ARM_THM_JUMP19", "R_ARM_PLT32", "R_ARM_THM_PC22", "R_ARM_PC24",
}


def build(img: Image) -> Tuple[Dict[str, Set[str]], Dict[str, Set[str]]]:
    """Return (edges, reverse_edges): caller -> {callees}, callee -> {callers}."""
    edges: Dict[str, Set[str]] = defaultdict(set)
    rev: Dict[str, Set[str]] = defaultdict(set)
    for sec_idx, rels in img.relocs.items():
        sec = img.sections.get(sec_idx)
        if sec is None or not sec.is_exec:
            continue
        for off, rel in rels.items():
            if rel.type_name not in CALL_TYPES:
                continue
            caller = img.func_at(sec_idx, off)
            caller_name = caller.name if caller else f"{sec.name}+{off:#x}"
            target = img.sym(rel.sym_index)
            if target is None:
                continue
            callee_name = target.name or (f"{img.sections[target.shndx].name}"
                                          if isinstance(target.shndx, int) else "?")
            if not callee_name:
                continue
            edges[caller_name].add(callee_name)
            rev[callee_name].add(caller_name)
    return edges, rev


def render(edges: Dict[str, Set[str]], rev: Dict[str, Set[str]]) -> str:
    lines = ["# Call graph (caller -> callees), derived from call relocations\n"]
    for caller in sorted(edges):
        callees = sorted(edges[caller])
        lines.append(f"{caller}  ({len(callees)})")
        for c in callees:
            lines.append(f"    -> {c}")
    # leaf / root summary
    all_nodes = set(edges) | set(rev)
    roots = sorted(n for n in all_nodes if n not in rev)
    leaves = sorted(n for n in all_nodes if n not in edges)
    lines.append("\n# Roots (never called within this object):")
    lines.extend(f"  {r}" for r in roots)
    lines.append("\n# Leaves (call nothing within this object):")
    lines.extend(f"  {l}" for l in leaves)
    return "\n".join(lines) + "\n"


def render_dot(edges: Dict[str, Set[str]]) -> str:
    def q(s: str) -> str:
        return '"' + s.replace('"', '\\"') + '"'
    lines = ["digraph callgraph {", "  rankdir=LR;", '  node [shape=box,fontname="monospace"];']
    for caller in sorted(edges):
        for callee in sorted(edges[caller]):
            lines.append(f"  {q(caller)} -> {q(callee)};")
    lines.append("}")
    return "\n".join(lines) + "\n"
