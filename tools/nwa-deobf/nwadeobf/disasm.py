"""
Disassembly with relocation and literal-pool annotation.

Primary path uses capstone in Thumb mode (fast, in-process). For each function
symbol we disassemble its byte range and annotate:

  * any instruction whose encoding carries a relocation (the branch/call target,
    or an ``R_ARM_ABS32`` word) with the resolved symbol / string,
  * PC-relative literal loads (``ldr rX, [pc, #imm]``) by reading the pooled word
    and resolving it the same way the data tables are resolved — this is what
    turns an opaque ``ldr r0, [pc, #40]`` back into ``load &"some string"``.

If capstone isn't present we shell out to ``llvm-objdump``/``objdump`` with ``-dr``
so the tool still produces disassembly; the function is a no-op degradation, never
an error.
"""

from __future__ import annotations

import shutil
import subprocess
from typing import List, Optional

from .image import Image

try:
    import capstone  # type: ignore
    _HAVE_CAPSTONE = True
except Exception:  # pragma: no cover
    _HAVE_CAPSTONE = False


def have_capstone() -> bool:
    return _HAVE_CAPSTONE


def _annotate_word_target(img: Image, sec_idx: int, off: int) -> Optional[str]:
    rp = img.resolve_ptr(sec_idx, off)
    if not rp.has_reloc:
        return None
    if rp.target_sec is not None:
        tsec = img.sections[rp.target_sec]
        if tsec.is_strings:
            return f'"{img.read_cstr(rp.target_sec, rp.addend)}"'
        label = rp.sym_name or tsec.name
        return f"{label}+{rp.addend:#x}" if rp.addend else label
    return rp.sym_name


def disassemble_function(img: Image, sym, max_bytes: int = 1 << 20) -> str:
    sec_idx = int(sym.shndx)
    sec = img.sections[sec_idx]
    data = img.sec_bytes(sec_idx)
    start = sym.value & ~1          # clear the Thumb bit stored in function symbols
    size = sym.size or (len(data) - start)
    size = min(size, max_bytes)
    code = data[start:start + size]
    header = f"; {sym.name}  @ {sec.name}+{start:#x}  size={size}\n"
    if not _HAVE_CAPSTONE:
        return header + ";   (capstone unavailable - see disasm/_raw_objdump.txt)\n"

    md = capstone.Cs(capstone.CS_ARCH_ARM, capstone.CS_MODE_THUMB + capstone.CS_MODE_MCLASS)
    md.detail = False
    rels = img.relocs.get(sec_idx, {})
    lines = [header]
    for insn in md.disasm(code, start):
        off = insn.address
        text = f"  {off:#08x}:  {insn.mnemonic:<8} {insn.op_str}"
        note = None
        # relocation directly on this instruction
        for k in range(insn.size):
            if (off + k) in rels:
                tgt = _reloc_target(img, sec_idx, off + k, rels[off + k])
                if tgt:
                    note = tgt
                break
        # PC-relative literal load
        if note is None and insn.mnemonic.startswith("ldr") and "[pc" in insn.op_str:
            lit = _literal_addr(off, insn.size, insn.op_str)
            if lit is not None and 0 <= lit + 4 <= len(data):
                ann = _annotate_word_target(img, sec_idx, lit)
                if ann:
                    note = f"load {ann}"
                else:
                    note = f"= {img.word_le(sec_idx, lit):#x}"
        if note:
            text += f"   ; {note}"
        lines.append(text)
    return "\n".join(lines) + "\n"


def _reloc_target(img: Image, sec_idx: int, off: int, rel) -> Optional[str]:
    target = img.sym(rel.sym_index)
    if target is None:
        return None
    if target.type == "STT_SECTION" and isinstance(target.shndx, int):
        tsec = img.sections[int(target.shndx)]
        if tsec.is_strings:
            return f'-> "{img.read_cstr(int(target.shndx), rel.addend)}" [{rel.type_name}]'
        return f"-> {tsec.name}+{rel.addend:#x} [{rel.type_name}]"
    name = target.name or "?"
    return f"-> {name} [{rel.type_name}]"


def _literal_addr(pc: int, insn_size: int, op_str: str) -> Optional[int]:
    """Compute the pooled-word address for ``ldr rX, [pc, #imm]`` in Thumb."""
    try:
        if "#" not in op_str:
            return None
        imm_s = op_str.split("#", 1)[1].rstrip("]").strip()
        imm = int(imm_s, 0)
    except (ValueError, IndexError):
        return None
    base = (pc + 4) & ~0x3  # Thumb PC alignment for literal loads
    return base + imm


def objdump_fallback(path: str) -> str:
    """Full-object -dr disassembly via an external disassembler, if available."""
    for tool, args in (
        ("llvm-objdump", ["-dr", "--triple=thumbv7em-none-eabi"]),
        ("arm-none-eabi-objdump", ["-dr"]),
        ("objdump", ["-dr", "-m", "arm"]),
    ):
        if shutil.which(tool):
            try:
                out = subprocess.run([tool, *args, path], capture_output=True,
                                     text=True, timeout=120)
                if out.stdout:
                    return f"; via {tool} {' '.join(args)}\n\n" + out.stdout
            except Exception:
                continue
    return "; no external disassembler available\n"
