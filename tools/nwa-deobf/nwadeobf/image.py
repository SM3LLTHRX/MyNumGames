"""
Core NWA/ELF image loader and relocation resolver.

A NumWorks ``.nwa`` is a relocatable (``ET_REL``) 32-bit little-endian ARM EABI
object. The final link happens on the calculator at install time, so every
cross-reference in the file is an ELF relocation, not a baked-in address. That
is exactly what makes these files look "obfuscated": LTO renames every static
to ``z36``/``z248``/... and the data tables are a flat blob whose structure only
exists in the relocation records.

``Image`` reads the ELF once and exposes everything the rest of the toolkit
needs: section bytes (cached), the symbol table, a per-section relocation map,
and the two resolution primitives that un-minify the data — ``resolve_ptr`` and
``resolve_str``.

Nothing here raises on a merely unusual file; it raises only when the input is
not an ELF we can work with, and it degrades gracefully (missing symtab,
missing relocations, odd sections) everywhere else.
"""

from __future__ import annotations

import io
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Tuple

from elftools.elf.elffile import ELFFile
from elftools.elf.descriptions import describe_reloc_type
from elftools.common.exceptions import ELFError


class NotAnElf(ValueError):
    """Raised when the input is not a valid/parseable ELF object."""


@dataclass
class Sym:
    name: str
    index: int
    type: str          # STT_FUNC / STT_OBJECT / STT_SECTION / STT_NOTYPE / ...
    bind: str          # STB_LOCAL / STB_GLOBAL / STB_WEAK
    shndx: object       # section index (int) or 'SHN_UNDEF' / 'SHN_ABS' / ...
    value: int
    size: int

    @property
    def defined(self) -> bool:
        return isinstance(self.shndx, int)

    @property
    def undefined(self) -> bool:
        return self.shndx == "SHN_UNDEF"


@dataclass
class Reloc:
    offset: int        # offset into the target section
    sym_index: int
    type_name: str     # e.g. R_ARM_ABS32, R_ARM_THM_CALL
    addend: int        # explicit addend (RELA) or 0 (REL -> addend is inline)


@dataclass
class SecInfo:
    index: int
    name: str
    sh_type: str
    flags: int
    addr: int
    size: int
    info: int
    link: int
    entsize: int

    ALLOC = 0x2
    EXEC = 0x4
    MERGE = 0x10
    STRINGS = 0x20

    @property
    def is_alloc(self) -> bool:
        return bool(self.flags & self.ALLOC)

    @property
    def is_exec(self) -> bool:
        return bool(self.flags & self.EXEC)

    @property
    def is_strings(self) -> bool:
        return bool(self.flags & self.STRINGS)

    @property
    def is_nobits(self) -> bool:
        return self.sh_type == "SHT_NOBITS"


@dataclass
class ResolvedPtr:
    """Result of resolving a 4-byte word that may carry a relocation."""
    target_sec: Optional[int]   # section index the pointer lands in, or None
    addend: int                 # offset within that section (or raw literal)
    sym_name: Optional[str]     # symbol the relocation referenced, if any
    sym_type: Optional[str]     # STT_* of that symbol
    has_reloc: bool             # True if a relocation applied to this word

    @property
    def is_null(self) -> bool:
        return not self.has_reloc and self.addend == 0


class Image:
    def __init__(self, data: bytes, name: str = "input.nwa"):
        if len(data) < 4 or data[:4] != b"\x7fELF":
            raise NotAnElf("input is not an ELF object (bad magic)")
        self.name = name
        self._raw = data
        self._stream = io.BytesIO(data)
        try:
            self.elf = ELFFile(self._stream)
        except ELFError as e:
            raise NotAnElf(f"malformed ELF: {e}") from e

        self.ei_class = self.elf.elfclass                     # 32 / 64
        self.little_endian = self.elf.little_endian
        self.e_type = self.elf["e_type"]                      # ET_REL / ET_EXEC / ...
        self.e_machine = self.elf["e_machine"]                # EM_ARM / ...

        self._sections = list(self.elf.iter_sections())
        self.sections: Dict[int, SecInfo] = {}
        self.name2idx: Dict[str, int] = {}
        self._bytes_cache: Dict[int, bytes] = {}
        for i, s in enumerate(self._sections):
            si = SecInfo(
                index=i,
                name=s.name or f".sec{i}",
                sh_type=s["sh_type"],
                flags=int(s["sh_flags"]),
                addr=int(s["sh_addr"]),
                size=int(s["sh_size"]),
                info=int(s["sh_info"]),
                link=int(s["sh_link"]),
                entsize=int(s["sh_entsize"]),
            )
            self.sections[i] = si
            # first definition wins for duplicate names
            self.name2idx.setdefault(si.name, i)

        self.syms: List[Sym] = self._load_symbols()
        # relocations keyed by the section they modify
        self.relocs: Dict[int, Dict[int, Reloc]] = self._load_relocations()
        # function symbols indexed by containing section for fast offset lookup
        self._func_index = self._build_func_index()

    # -- loading ---------------------------------------------------------------

    def _load_symbols(self) -> List[Sym]:
        symtab = self.elf.get_section_by_name(".symtab") or self.elf.get_section_by_name(".dynsym")
        out: List[Sym] = []
        if symtab is None:
            return out
        for idx, sym in enumerate(symtab.iter_symbols()):
            out.append(
                Sym(
                    name=sym.name,
                    index=idx,
                    type=sym["st_info"]["type"],
                    bind=sym["st_info"]["bind"],
                    shndx=sym["st_shndx"],
                    value=int(sym["st_value"]),
                    size=int(sym["st_size"]),
                )
            )
        return out

    def _load_relocations(self) -> Dict[int, Dict[int, Reloc]]:
        out: Dict[int, Dict[int, Reloc]] = {}
        for s in self._sections:
            if s["sh_type"] not in ("SHT_REL", "SHT_RELA"):
                continue
            target = int(s["sh_info"])
            bucket = out.setdefault(target, {})
            for r in s.iter_relocations():
                rtype = r["r_info_type"]
                try:
                    tname = describe_reloc_type(rtype, self.elf)
                except Exception:
                    tname = f"R_{rtype}"
                bucket[int(r["r_offset"])] = Reloc(
                    offset=int(r["r_offset"]),
                    sym_index=int(r["r_info_sym"]),
                    type_name=tname,
                    addend=int(r["r_addend"]) if r.entry.get("r_addend") is not None else 0,
                )
        return out

    def _build_func_index(self) -> Dict[int, List[Sym]]:
        idx: Dict[int, List[Sym]] = {}
        for sym in self.syms:
            if sym.type == "STT_FUNC" and sym.defined:
                idx.setdefault(int(sym.shndx), []).append(sym)
        for lst in idx.values():
            lst.sort(key=lambda s: s.value & ~1)
        return idx

    # -- accessors -------------------------------------------------------------

    def sec_bytes(self, idx: int) -> bytes:
        if idx in self._bytes_cache:
            return self._bytes_cache[idx]
        s = self._sections[idx]
        if s["sh_type"] == "SHT_NOBITS":
            data = b"\x00" * int(s["sh_size"])
        else:
            data = s.data()
        self._bytes_cache[idx] = data
        return data

    def read_cstr(self, idx: int, off: int, limit: int = 4096) -> str:
        b = self.sec_bytes(idx)
        if off < 0 or off >= len(b):
            return ""
        end = b.find(b"\x00", off)
        if end < 0:
            end = min(len(b), off + limit)
        raw = b[off:end]
        try:
            return raw.decode("utf-8")
        except UnicodeDecodeError:
            return raw.decode("latin1")

    def sym(self, index: int) -> Optional[Sym]:
        if 0 <= index < len(self.syms):
            return self.syms[index]
        return None

    def word_le(self, idx: int, off: int) -> int:
        b = self.sec_bytes(idx)
        if off < 0 or off + 4 > len(b):
            return 0
        return int.from_bytes(b[off:off + 4], "little")

    # -- the resolution primitives --------------------------------------------

    def resolve_ptr(self, data_idx: int, off: int) -> ResolvedPtr:
        """Resolve a 4-byte word at ``off`` in section ``data_idx``.

        If a relocation applies, follow it: for ``STT_SECTION`` symbols the
        destination is that section and the stored word is the in-section
        offset (ARM REL keeps the addend inline); for a named symbol we keep the
        symbol name and treat the word as an additional addend.
        """
        raw_addend = self.word_le(data_idx, off)
        rel = self.relocs.get(data_idx, {}).get(off)
        if rel is None:
            return ResolvedPtr(None, raw_addend, None, None, False)

        sym = self.sym(rel.sym_index)
        addend = raw_addend + rel.addend
        if sym is None:
            return ResolvedPtr(None, addend, None, None, True)

        if sym.type == "STT_SECTION" and isinstance(sym.shndx, int):
            return ResolvedPtr(int(sym.shndx), addend, sym.name, sym.type, True)
        if isinstance(sym.shndx, int):
            # named symbol defined in a section: target that section at sym.value+addend
            return ResolvedPtr(int(sym.shndx), sym.value + addend, sym.name, sym.type, True)
        # undefined / absolute symbol: keep the name, no concrete section
        return ResolvedPtr(None, addend, sym.name, sym.type, True)

    def resolve_str(self, data_idx: int, off: int) -> Optional[str]:
        rp = self.resolve_ptr(data_idx, off)
        if rp.target_sec is None:
            if rp.sym_name:
                return None
            return None if rp.addend == 0 else None
        return self.read_cstr(rp.target_sec, rp.addend)

    # -- derived views ---------------------------------------------------------

    def functions(self) -> List[Sym]:
        return [s for s in self.syms if s.type == "STT_FUNC" and s.defined]

    def objects(self) -> List[Sym]:
        return [s for s in self.syms if s.type == "STT_OBJECT"]

    def undefined_syms(self) -> List[Sym]:
        seen = set()
        out = []
        for s in self.syms:
            if s.undefined and s.name and s.name not in seen:
                seen.add(s.name)
                out.append(s)
        return out

    def func_at(self, sec_idx: int, off: int) -> Optional[Sym]:
        """Return the function symbol whose range covers ``off`` in ``sec_idx``."""
        lst = self._func_index.get(sec_idx)
        if not lst:
            return None
        best = None
        for s in lst:
            v = s.value & ~1
            if v <= off and (s.size == 0 or off < v + s.size):
                best = s
            elif v > off:
                break
        return best

    @property
    def is_relocatable_arm(self) -> bool:
        return self.e_type == "ET_REL" and self.e_machine in ("EM_ARM", "EM_AARCH64")
