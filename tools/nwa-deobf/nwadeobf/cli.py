"""Command-line entry point: ``python -m nwadeobf input.nwa -o out/``."""

from __future__ import annotations

import argparse
import os
import sys

from .emit import deobfuscate
from .image import NotAnElf


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="nwadeobf",
        description="Deobfuscate / reverse-engineer a NumWorks .nwa (relocatable ARM ELF). "
                    "Produces a zip with byte-exact data tables, strings, DWARF, annotated "
                    "disassembly and a call graph.")
    p.add_argument("input", help="path to the .nwa file")
    p.add_argument("-o", "--out", default=".", help="output directory (default: .)")
    p.add_argument("--dir", action="store_true",
                   help="also write the unzipped tree next to the zip")
    p.add_argument("--no-disasm", action="store_true", help="skip per-function disassembly")
    p.add_argument("--max-disasm-funcs", type=int, default=0,
                   help="cap the number of functions disassembled (0 = all)")
    p.add_argument("-q", "--quiet", action="store_true")
    return p


def main(argv=None) -> int:
    args = build_parser().parse_args(argv)
    try:
        with open(args.input, "rb") as fh:
            data = fh.read()
    except OSError as e:
        print(f"error: cannot read {args.input}: {e}", file=sys.stderr)
        return 2

    try:
        res = deobfuscate(
            data,
            name=os.path.basename(args.input),
            out_root=args.out,
            do_disasm=not args.no_disasm,
            max_disasm_funcs=args.max_disasm_funcs,
            write_dir=args.dir,
        )
    except NotAnElf as e:
        print(f"error: {e}", file=sys.stderr)
        return 3
    except Exception as e:  # never crash silently; report the file that broke it
        print(f"error: deobfuscation failed: {e}", file=sys.stderr)
        return 1

    if not args.quiet:
        s = res.stats
        print(f"  tables:        {s['tables']} (byte-exact)")
        print(f"  strings:       {s['strings']}")
        print(f"  functions:     {s['functions']}  (disassembled {s['disasm_functions']})")
        print(f"  relocations:   {s['relocations']}")
        print(f"  DWARF:         {'yes, ' + str(s['dwarf_funcs']) + ' funcs' if s['dwarf'] else 'no'}")
        print(f"  elapsed:       {res.elapsed*1000:.0f} ms")
        if res.out_dir:
            print(f"  tree:          {res.out_dir}")
        print(f"  zip:           {res.zip_path}")
    else:
        print(res.zip_path)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
