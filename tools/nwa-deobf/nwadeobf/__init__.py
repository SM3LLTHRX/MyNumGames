"""nwadeobf — a fast, deterministic NumWorks .nwa deobfuscator / RE toolkit.

Public API:
    from nwadeobf import deobfuscate, Image
    res = deobfuscate(open("app.nwa","rb").read(), "app.nwa", "out/")
    print(res.zip_path, res.stats)
"""

from .image import Image, NotAnElf           # noqa: F401
from .emit import deobfuscate, analyze, Result  # noqa: F401

__version__ = "1.0.0"
__all__ = ["deobfuscate", "analyze", "Image", "NotAnElf", "Result", "__version__"]
