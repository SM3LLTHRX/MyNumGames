# -*- coding: utf-8 -*-
"""Afficher de vraies images (pixels) dans un terminal, pour obtenir le GLOW
impossible en ASCII. Trois protocoles : kitty, iTerm2 inline, sixel.

Détection auto (variables d'env + requête DA1 pour le sixel). Si rien n'est
supporté, `detect()` renvoie None et l'appelant retombe sur l'ASCII.
"""
import base64
import io
import os
import select
import sys

ESC = "\x1b"


# ───────────────── détection ─────────────────

def _query(seq, end_bytes, timeout=0.25):
    """Envoie une requête au terminal et lit la réponse (si tty)."""
    if not (sys.stdin.isatty() and sys.stdout.isatty()):
        return ""
    try:
        import termios, tty
    except Exception:
        return ""
    fd = sys.stdin.fileno()
    old = termios.tcgetattr(fd)
    buf = ""
    try:
        tty.setcbreak(fd)
        sys.stdout.write(seq)
        sys.stdout.flush()
        while True:
            r, _, _ = select.select([sys.stdin], [], [], timeout)
            if not r:
                break
            ch = sys.stdin.read(1)
            buf += ch
            if ch in end_bytes:
                break
    except Exception:
        pass
    finally:
        termios.tcsetattr(fd, termios.TCSADRAIN, old)
    return buf


def detect():
    """Renvoie 'kitty', 'iterm', 'sixel' ou None."""
    env = os.environ
    if os.environ.get("SMVLL_FORCE_PROTO"):
        return os.environ["SMVLL_FORCE_PROTO"] or None
    tp = env.get("TERM_PROGRAM", "")
    term = env.get("TERM", "")
    # kitty / WezTerm (gèrent le kitty graphics protocol)
    if "KITTY_WINDOW_ID" in env or term == "xterm-kitty" or tp == "WezTerm":
        return "kitty"
    if tp == "iTerm.app" or tp == "WarpTerminal":
        return "iterm"
    # sixel : requête DA1 → la réponse contient ";4" si supporté
    da = _query(ESC + "[c", "c")
    if ";4" in da or ";4;" in da or da.endswith("4c"):
        return "sixel"
    # kitty : requête graphique (réponse _G...)
    kq = _query(ESC + "_Gi=31,s=1,v=1,a=q,t=d,f=24;AAAA" + ESC + "\\" + ESC + "[c", "c")
    if "_Gi=31" in kq or ";OK" in kq:
        return "kitty"
    if any(x in term for x in ("foot", "contour", "mlterm", "yaft")):
        return "sixel"
    return None


# ───────────────── encodage sixel ─────────────────

def encode_sixel(img):
    import numpy as np
    from PIL import Image
    img = img.convert("RGB")
    q = img.quantize(colors=255, method=Image.FASTOCTREE)
    pal = q.getpalette()
    a = np.asarray(q, dtype=np.int32)
    H, W = a.shape
    out = [f"{ESC}P0;1;0q\"1;1;{W};{H}"]
    for i in range(256):
        if i * 3 + 2 >= len(pal):
            break
        r = pal[i * 3] * 100 // 255
        g = pal[i * 3 + 1] * 100 // 255
        b = pal[i * 3 + 2] * 100 // 255
        out.append(f"#{i};2;{r};{g};{b}")
    for top in range(0, H, 6):
        band = a[top:top + 6]
        bh = band.shape[0]
        colors = np.unique(band)
        last = colors[-1]
        for col in colors:
            mask = (band == col)
            bits = np.zeros(W, dtype=np.int32)
            for b in range(bh):
                bits |= (mask[b].astype(np.int32) << b)
            chars = bits + 63
            line = [f"#{int(col)}"]
            j = 0
            Wn = W
            cl = chars.tolist()
            while j < Wn:
                k = j
                cj = cl[j]
                while k < Wn and cl[k] == cj:
                    k += 1
                run = k - j
                ch = chr(cj)
                line.append(f"!{run}{ch}" if run > 3 else ch * run)
                j = k
            out.append("".join(line))
            out.append("$" if col != last else "")
        out.append("-")
    out.append(ESC + "\\")
    return "".join(out)


# ───────────────── émission ─────────────────

def png_bytes_from_surface(surface):
    import pygame
    buf = io.BytesIO()
    pygame.image.save(surface, buf, "img.png")
    return buf.getvalue()


def _emit_kitty(png):
    b = base64.standard_b64encode(png).decode()
    w = sys.stdout.write
    w(ESC + "_Ga=d" + ESC + "\\")          # efface les images précédentes
    w(ESC + "[H")
    i = 0
    chunk = 4096
    first = True
    n = len(b)
    while i < n:
        part = b[i:i + chunk]
        i += chunk
        more = 1 if i < n else 0
        if first:
            w(f"{ESC}_Ga=T,f=100,q=2,m={more};{part}{ESC}\\")
            first = False
        else:
            w(f"{ESC}_Gm={more};{part}{ESC}\\")
    sys.stdout.flush()


def _emit_iterm(png):
    b = base64.standard_b64encode(png).decode()
    sys.stdout.write(ESC + "[H")
    sys.stdout.write(f"{ESC}]1337;File=inline=1;preserveAspectRatio=1;size={len(png)}:{b}\a")
    sys.stdout.flush()


def _emit_sixel(png):
    from PIL import Image
    img = Image.open(io.BytesIO(png))
    sys.stdout.write(ESC + "[H")
    sys.stdout.write(encode_sixel(img))
    sys.stdout.flush()


_EMIT = {"kitty": _emit_kitty, "iterm": _emit_iterm, "sixel": _emit_sixel}


class Display:
    def __init__(self, proto):
        self.proto = proto

    def clear(self):
        sys.stdout.write(ESC + "[2J" + ESC + "[H")
        sys.stdout.flush()

    def show(self, png):
        _EMIT[self.proto](png)

    def show_surface(self, surface):
        self.show(png_bytes_from_surface(surface))
