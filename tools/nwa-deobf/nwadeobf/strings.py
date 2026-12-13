"""
String recovery.

GCC puts string literals in ``SHF_STRINGS`` sections (``.rodata.str1.1`` and the
per-function ``.rodata.<sym>.str1.1`` variants LTO emits). Those are the real,
exact strings of the program. We also do a loose printable-run scan over the
remaining rodata so nothing readable is lost even when a section isn't flagged
as a string pool.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Dict, List

from .image import Image


@dataclass
class StringRec:
    section: str
    offset: int
    text: str


def _split_pool(data: bytes) -> List[tuple]:
    """Split a NUL-delimited string pool into (offset, bytes) pieces."""
    out = []
    i = 0
    n = len(data)
    while i < n:
        end = data.find(b"\x00", i)
        if end < 0:
            end = n
        piece = data[i:end]
        if piece:
            out.append((i, piece))
        i = end + 1
    return out


def _decode(raw: bytes) -> str:
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        return raw.decode("latin1")


def extract_strings(img: Image) -> Dict[str, List[StringRec]]:
    """Return {section_name: [StringRec, ...]} for every string-bearing section."""
    out: Dict[str, List[StringRec]] = {}
    for idx, sec in img.sections.items():
        if not sec.is_alloc or sec.is_exec or sec.is_nobits:
            continue
        data = img.sec_bytes(idx)
        if not data:
            continue
        recs: List[StringRec] = []
        if sec.is_strings:
            for off, piece in _split_pool(data):
                recs.append(StringRec(sec.name, off, _decode(piece)))
        else:
            # loose scan: printable runs of length >= 4, NUL-terminated
            for off, piece in _printable_runs(data):
                recs.append(StringRec(sec.name, off, _decode(piece)))
        if recs:
            out[sec.name] = recs
    return out


def _printable_runs(data: bytes, minlen: int = 4):
    n = len(data)
    i = 0
    while i < n:
        if 0x20 <= data[i] < 0x7F or data[i] in (0x09, 0x0A, 0x0D) or data[i] >= 0x80:
            start = i
            while i < n and (0x20 <= data[i] < 0x7F or data[i] in (0x09, 0x0A, 0x0D) or data[i] >= 0x80):
                i += 1
            if i - start >= minlen:
                yield start, data[start:i]
        else:
            i += 1


def render(strings: Dict[str, List[StringRec]]) -> str:
    lines = []
    total = sum(len(v) for v in strings.values())
    lines.append(f"# {total} strings across {len(strings)} section(s)\n")
    for name in sorted(strings):
        recs = strings[name]
        lines.append(f"\n==== {name}  ({len(recs)} strings) ====")
        for r in recs:
            lines.append(f"  [{r.offset:#06x}] {r.text!r}")
    return "\n".join(lines) + "\n"
