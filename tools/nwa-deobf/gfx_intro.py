# -*- coding: utf-8 -*-
"""Rendu graphique (pixels + GLOW) de l'intro et du menu SmvllNumTool, identique
à la vidéo. Sort des surfaces pygame envoyées au terminal par termimg (kitty /
iTerm2 / sixel). Dépend de pygame, numpy, Pillow.

Utilisé seulement si le terminal supporte les images. Sinon → repli ASCII.
"""
import math
import os
import random
import sys
import time

os.environ.setdefault("SDL_VIDEODRIVER", "dummy")
os.environ.setdefault("SDL_AUDIODRIVER", "dummy")

import numpy as np
import pygame
from PIL import Image as PImage, ImageDraw as PDraw, ImageFont as PFont

import bloom_term as B

W, H = 760, 600
BG = (0, 0, 0)
RAMP = ".:;=+*xo%#&@"
STOPS = np.array([[0.70, 0.02, 0.20], [1.00, 0.12, 0.38],
                  [1.00, 0.42, 0.62], [1.00, 0.80, 0.84]])

_ASSETS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "assets")
_FONT_CANDIDATES = [
    os.path.join(_ASSETS, "title.ttf"),
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf",
    "/Library/Fonts/Arial Bold.ttf",
]

_init = False
screen = font = None
cw = ch = COLS = ROWS = 0
COV = EDGE = None
y0 = y1 = 0
STARS = []
_rose_cache = {}


def _font_path():
    for p in _FONT_CANDIDATES:
        if os.path.isfile(p):
            return p
    return None


def init():
    global _init, screen, font, cw, ch, COLS, ROWS, COV, y0, y1, STARS
    if _init:
        return True
    try:
        pygame.init()
        screen = pygame.display.set_mode((W, H))
        font = pygame.font.SysFont(
            "consolas,menlo,dejavusansmono,liberationmono,couriernew", 10, bold=True)
        cw, ch = font.size("M")
        COLS, ROWS = W // cw, H // ch
        _build_title()
        _init = True
        return True
    except Exception:
        return False


def pal(t):
    t = max(0.0, min(1.0, t)) * (len(STOPS) - 1)
    i = min(int(t), len(STOPS) - 2)
    f = t - i
    return STOPS[i] * (1 - f) + STOPS[i + 1] * f


_gc = {}


def glyph(c, rgb):
    k = (c, rgb)
    s = _gc.get(k)
    if s is None:
        s = font.render(c, True, rgb)
        _gc[k] = s
    return s


def glow():
    for div in (5, 18):
        sm = pygame.transform.smoothscale(screen, (max(1, W // div), max(1, H // div)))
        screen.blit(pygame.transform.smoothscale(sm, (W, H)), (0, 0),
                    special_flags=pygame.BLEND_ADD)


def _fit(text, maxw, maxh):
    sz, prev = 10, None
    md = PDraw.Draw(PImage.new("L", (10, 10)))
    fp = _font_path()
    while sz < 500:
        f = PFont.truetype(fp, sz)
        bb = md.textbbox((0, 0), text, font=f)
        if bb[2] - bb[0] > maxw or bb[3] - bb[1] > maxh:
            break
        prev = f
        sz += 2
    return prev or PFont.truetype(fp, 10)


def _build_title():
    global COV, y0, y1, STARS
    mask = PImage.new("L", (W, H), 0)
    md = PDraw.Draw(mask)
    lines = ["SMVLL", "NUMTOOL"]
    fs = [_fit(lines[0], int(W * 0.78), int(H * 0.30)),
          _fit(lines[1], int(W * 0.90), int(H * 0.30))]
    hs = [md.textbbox((0, 0), t, font=f)[3] - md.textbbox((0, 0), t, font=f)[1]
          for t, f in zip(lines, fs)]
    gap = 18
    y = (H - (sum(hs) + gap)) // 2 - 6
    for t, f, hh in zip(lines, fs, hs):
        bb = md.textbbox((0, 0), t, font=f)
        x = (W - (bb[2] - bb[0])) // 2 - bb[0]
        md.text((x, y - bb[1]), t, fill=255, font=f)
        y += hh + gap
    arr = np.asarray(mask, float) / 255.0
    COV = np.clip(arr[:ROWS * ch, :COLS * cw].reshape(ROWS, ch, COLS, cw).mean(axis=(1, 3)) * 1.4 - 0.1, 0, 1)
    rws = np.where(COV.max(axis=1) > 0.05)[0]
    y0, y1 = (int(rws.min()), int(rws.max())) if len(rws) else (0, ROWS)
    random.seed(3)
    STARS = [(random.randint(2, COLS - 2), random.randint(1, max(2, y0 - 2)),
              random.choice("·.*+◆•"), random.uniform(0, 6.28)) for _ in range(80)]


# ───────────────── titre (hybride C) ─────────────────

def _title_blits(cut, frame, drips, show_drip):
    bl = []
    for (sc, sr, chr_, ph) in STARS:
        tw_ = 0.4 + 0.6 * (0.5 + 0.5 * math.sin(frame * 0.3 + ph))
        bl.append((glyph(chr_, (int(230 * tw_), int(170 * tw_), int(220 * tw_))), (sc * cw, sr * ch)))
    for r in range(ROWS):
        for c in range(COLS):
            v = COV[r, c]
            if v < 0.14 or c > cut:
                continue
            ty = (r - y0) / max(1, (y1 - y0))
            tex = 0.5 + 0.5 * math.sin(c * 0.8 + r * 0.5) * math.cos(c * 0.3 - r * 0.6)
            sheen = max(0.0, 1.0 - abs(ty - 0.20) / 0.17)
            shade = min(1.0, (0.30 + 0.80 * v) * (0.74 + 0.42 * tex) + 0.25 * sheen)
            chr_ = RAMP[min(len(RAMP) - 1, int(shade * (len(RAMP) - 1)))]
            col = pal(min(1.0, 0.30 + 0.50 * ty + 0.26 * v + 0.30 * sheen))
            lum = min(1.0, 0.56 + 0.44 * shade + 0.30 * sheen)
            rgb = tuple(int(x * 255 * lum) for x in col)
            if sum(rgb) < 12:
                continue
            bl.append((glyph(chr_, rgb), (c * cw, r * ch)))
    if show_drip:
        for (c, ystart, length, delay) in drips:
            if c > cut:
                continue
            grow = frame - delay
            if grow <= 0:
                continue
            drop = min(length, grow * 0.6)
            for j in range(int(drop) + 1):
                inten = max(0.05, 1.0 - j / (length + 1) - frame * 0.012)
                tex = 0.5 + 0.5 * math.sin(c * 0.7 + j * 0.9)
                chr_ = RAMP[min(len(RAMP) - 1, int(min(1.0, inten * (0.7 + 0.5 * tex)) * (len(RAMP) - 1)))]
                col = pal(0.28 + 0.5 * inten)
                rgb = tuple(int(x * 255 * (0.55 + 0.45 * inten)) for x in col)
                bl.append((glyph(chr_, rgb), (c * cw, (ystart + j) * ch)))
    return bl


def _rose_frame_blits(t):
    cwf, chf, CY = W / COLS, H / ROWS, H * 0.56
    res = B.rasterize(t, COLS, ROWS, cwf, chf, CY)
    bl = []
    if res:
        Lg, Cg, Dg, Fg, Pg = res
        filled = Lg > 0.03
        chars = B.RAMP_ARR[np.clip((Lg * (len(RAMP) - 1)).astype(int), 0, len(RAMP) - 1)]
        for r in range(ROWS):
            for c in range(COLS):
                if not filled[r, c]:
                    continue
                rgb = tuple(int(min(1.0, x) * 255) for x in Cg[r, c])
                if sum(rgb) < 10:
                    continue
                bl.append((glyph(str(chars[r, c]), rgb), (c * cwf, r * chf)))
    return bl


def play_intro(disp, melody=None):
    if melody:
        try:
            melody()
        except Exception:
            pass
    # rose : floraison + envol (t 0 → 9.2)
    t0 = time.perf_counter()
    dur = 9.2
    while True:
        t = time.perf_counter() - t0
        if t >= dur:
            break
        screen.fill(BG)
        screen.blits(_rose_frame_blits(t), doreturn=False)
        glow()
        disp.show_surface(screen)
    # titre : reveal → dégoulinades
    cols_on = [c for c in range(COLS) if COV[:, c].max() > 0.08]
    cmin, cmax = (min(cols_on), max(cols_on)) if cols_on else (0, COLS)
    random.seed(7)
    bottom = {}
    for c in range(COLS):
        rr = np.where(COV[:, c] > 0.25)[0]
        if len(rr):
            bottom[c] = int(rr.max())
    drips = [(c, ym + 1, random.randint(3, 9), random.uniform(0, 6))
             for c, ym in bottom.items() if random.random() < 0.7]
    for s in range(20):
        screen.fill(BG)
        screen.blits(_title_blits(cmin + (cmax - cmin) * (s + 1) / 20, s, drips, False), doreturn=False)
        glow()
        disp.show_surface(screen)
        time.sleep(0.03)
    for fr in range(26):
        screen.fill(BG)
        bl = _title_blits(cmax, fr, drips, True)
        screen.blits(bl, doreturn=False)
        if fr > 8:
            sub = "déobfuscateur .nwa  —  NumWorks"
            sf = pygame.font.SysFont("consolas,dejavusansmono", 18, bold=True)
            surf = sf.render(sub, True, (243, 120, 165))
            screen.blit(surf, ((W - surf.get_width()) // 2, (y1 + 3) * ch))
        glow()
        disp.show_surface(screen)
        time.sleep(0.05)
    time.sleep(0.8)


# ───────────────── menu (filigrane rose + cadre) ─────────────────

def _rose_bg():
    if "bg" not in _rose_cache:
        cwf, chf, CY = W / COLS, H / ROWS, H * 0.56
        res = B.rasterize(5.3, COLS, ROWS, cwf, chf, CY)
        bl = []
        if res:
            Lg, Cg, Dg, Fg, Pg = res
            chars = B.RAMP_ARR[np.clip((Lg * (len(RAMP) - 1)).astype(int), 0, len(RAMP) - 1)]
            for r in range(ROWS):
                for c in range(COLS):
                    if Lg[r, c] > 0.03:
                        rgb = tuple(int(min(1, x) * 255 * 0.33) for x in Cg[r, c])
                        if sum(rgb) > 9:
                            bl.append((glyph(str(chars[r, c]), rgb), (c * cwf, r * chf)))
        _rose_cache["bg"] = bl
    return _rose_cache["bg"]


def _Pc(t):
    return tuple(int(x * 255) for x in pal(t))


def _panel(lines, frame=0):
    screen.fill(BG)
    screen.blits(_rose_bg(), doreturn=False)
    pw, ph = int(W * 0.72), int(H * 0.66)
    px, py = (W - pw) // 2, (H - ph) // 2
    s = pygame.Surface((pw, ph))
    s.set_alpha(205)
    s.fill((6, 2, 6))
    screen.blit(s, (px, py))
    f = pygame.font.SysFont("consolas,dejavusansmono", 20, bold=True)
    pulse = 0.6 + 0.4 * math.sin(frame * 0.2)
    # cadre
    col = _Pc(0.5 + 0.2 * pulse)
    pygame.draw.rect(screen, col, (px, py, pw, ph), 2)
    bx, by = px + 26, py + 22
    for (c, r, text, t) in lines:
        fg = _Pc(min(1.0, t))
        screen.blit(f.render(text, True, fg), (bx + c * 11, by + r * 30))
    glow()
    return screen


def menu_png(disp, sel, frame):
    items = [("1", "Déobfusquer un .nwa"), ("2", "Dossier de sortie"),
             ("3", "Crédits"), ("0", "Quitter")]
    L = [(0, 0, "✦ S M V L L N U M T O O L", 0.9), (0, 1, "déobfuscateur .nwa NumWorks", 0.5)]
    for i, (k, ti) in enumerate(items):
        y = 3 + i
        if i == sel:
            sh = 0.72 + 0.28 * (0.5 + 0.5 * math.sin(frame * 0.3))
            L.append((0, y, f">  [{k}]  {ti}", sh))
        else:
            L.append((0, y, f"   [{k}]  {ti}", 0.6))
    L += [(0, 9, "made by @smvll on discord", 0.6)]
    _panel(L, frame)
    disp.show_surface(screen)


def screen_png(disp, lines, frame=0):
    _panel(lines, frame)
    disp.show_surface(screen)
