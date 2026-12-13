# -*- coding: utf-8 -*-
"""
bloom_term — portage terminal du bloom3d.py d'edwardjones7 (ascii-art).

Même rose 3D : pétales paramétriques (cumsum de sin/cos d'un angle de courbure),
rotation 3D, éclairage diffus + spéculaire + occlusion, tri de profondeur sur une
grille ASCII, puis envol des pétales au vent à partir de BLOW_START.

L'original dessine en pygame avec un glow additif ; ici on rend directement en
ANSI truecolor dans le terminal (pas de glow, le reste est identique).

Dépend de numpy. Source : https://github.com/edwardjones7/ascii-art  (bloom/bloom3d.py)
"""
import math
import os
import sys
import time

import numpy as np

# ───────────────── constantes (reprises telles quelles du bloom3d) ─────────────────
W, H = 960, 760
FPS = 30
DURATION = 10.0
MESSAGE = "let it bloom "
TYPED = "bloom()"
RAMP = ".:;=+*xo%#&@"
GLITCH = "01<>{}[]#$%&*+=?!ABXZ"
ELEV = math.radians(55)
SCALE = 265
LIGHT = np.array([-0.45, -0.75, 0.9])

LAYERS = [
    (6, 1.00, 0.34, 80, 2.0, 5.2, 0.70, 0.00, 1.00),
    (6, 0.80, 0.30, 58, 2.3, 5.5, 0.50, math.pi / 6, 0.95),
    (5, 0.62, 0.27, 40, 2.6, 5.8, 0.35, 0.30, 0.90),
    (4, 0.46, 0.24, 26, 2.9, 6.1, 0.20, 0.90, 0.85),
]
BLOW_START = 7.6

RAMP_ARR = np.array(list(RAMP))
LETTERS = np.array([c for c in MESSAGE if c != " "])
rng = np.random.default_rng(11)


def ss(a, b, x):
    k = np.clip((x - a) / (b - a), 0.0, 1.0)
    return k * k * (3 - 2 * k)


# surface paramétrique d'un pétale
U, V = 64, 45
uu = np.linspace(0, 1, U)[None, :, None]
vv = np.linspace(-1, 1, V)[None, None, :]

pet = {k: [] for k in ("theta", "L", "W", "open", "t0", "t1", "curl", "tint", "delay")}
for li, (n, L, Wd, op, t0, t1, curl, az, tint) in enumerate(LAYERS):
    for k in range(n):
        pet["theta"].append(az + 2 * math.pi * k / n + rng.uniform(-0.08, 0.08))
        pet["L"].append(L * rng.uniform(0.95, 1.05))
        pet["W"].append(Wd)
        pet["open"].append(math.radians(op))
        pet["t0"].append(t0 + rng.uniform(-0.1, 0.1))
        pet["t1"].append(t1)
        pet["curl"].append(curl)
        pet["tint"].append(tint * rng.uniform(0.8, 1.1))
        pet["delay"].append(BLOW_START + 0.22 * li + rng.uniform(0, 0.35))
pet = {k: np.array(v) for k, v in pet.items()}
P = len(pet["theta"])
NPET = P * U * V

JIT = rng.normal(size=(NPET, 3)) * np.array([0.6, 0.6, 0.9])
PID = rng.integers(0, 10_000, NPET)

STOPS = np.array([[0.70, 0.02, 0.20], [1.00, 0.12, 0.38],
                  [1.00, 0.42, 0.62], [1.00, 0.80, 0.84]])
cu = np.linspace(0, 1, U) * (len(STOPS) - 1)
i0 = np.minimum(cu.astype(int), len(STOPS) - 2)
fr = (cu - i0)[:, None]
UCOL = STOPS[i0] * (1 - fr) + STOPS[i0 + 1] * fr
PCOL = (UCOL[None, :, None, :] * pet["tint"][:, None, None, None]
        * np.ones((1, 1, V, 1))).reshape(-1, 3)

AO = ((0.25 + 0.75 * np.linspace(0, 1, U) ** 0.8)[None, :, None]
      * (1 - 0.35 * np.abs(np.linspace(-1, 1, V)) ** 3)[None, None, :]
      * np.ones((P, 1, 1))).reshape(-1)

# cœur de la fleur
NC = 2600
kk = np.arange(NC)
C_R = np.sqrt((kk + 0.5) / NC)
C_A = kk * 2.39996323
C_JIT = rng.normal(size=(NC, 3)) * np.array([0.5, 0.5, 0.9])
C_PID = rng.integers(0, 10_000, NC)
C_COL = np.array([1.0, 0.85, 0.35]) * (1 - C_R[:, None]) + np.array([1.0, 0.45, 0.08]) * C_R[:, None]
C_DELAY = BLOW_START + 1.15

CAM_D = np.array([0.0, -math.cos(ELEV), math.sin(ELEV)])
CAM_UP = np.array([0.0, math.sin(ELEV), math.cos(ELEV)])
LIGHT_N = LIGHT / np.linalg.norm(LIGHT)
HALF = (LIGHT_N + CAM_D) / np.linalg.norm(LIGHT_N + CAM_D)
WIND = np.array([1.7, 0.0, 0.75])


def petals(t):
    prog = ss(pet["t0"], pet["t1"], t)
    alpha = np.radians(6) + (pet["open"] - np.radians(6)) * prog
    phi = alpha[:, None, None] * (0.25 + 0.75 * uu) + (pet["curl"] * prog)[:, None, None] * uu ** 2
    du = 1 / (U - 1)
    Lr = pet["L"][:, None, None]
    rho = np.cumsum(np.sin(phi), axis=1) * du * Lr
    z = np.cumsum(np.cos(phi), axis=1) * du * Lr
    w = pet["W"][:, None, None] * np.sin(np.pi * uu ** 1.6) ** 0.7
    off_t = vv * w
    off_n = 0.55 * vv ** 2 * w
    R = 0.04 + rho - off_n * np.cos(phi)
    Z = z + off_n * np.sin(phi)
    th = pet["theta"][:, None, None]
    x = R * np.cos(th) - off_t * np.sin(th)
    y = R * np.sin(th) + off_t * np.cos(th)
    pts = np.stack(np.broadcast_arrays(x, y, Z), axis=-1)
    nrm = np.cross(np.gradient(pts, axis=1), np.gradient(pts, axis=2))
    nrm /= np.linalg.norm(nrm, axis=-1, keepdims=True) + 1e-9
    delay = np.repeat(pet["delay"], U * V)
    return pts.reshape(-1, 3), nrm.reshape(-1, 3), delay


def centre(t):
    rc = 0.17 * ss(3.0, 5.5, t)
    r = C_R * rc
    pts = np.stack([r * np.cos(C_A), r * np.sin(C_A),
                    0.10 + 0.10 * (1 - C_R ** 2) * ss(3, 5.5, t)], -1)
    n = np.stack([np.cos(C_A) * C_R * 0.7, np.sin(C_A) * C_R * 0.7, np.ones(NC)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return pts, n


def rasterize(t, COLS, ROWS, cw, ch, CY):
    pp, pn, pdelay = petals(t)
    cp, cn = centre(t)
    pos = np.concatenate([pp, cp])
    nrm = np.concatenate([pn, cn])
    col = np.concatenate([PCOL, C_COL])
    delay = np.concatenate([pdelay, np.full(NC, C_DELAY)])
    jit = np.concatenate([JIT, C_JIT])
    ao = np.concatenate([AO, np.ones(NC)])
    pid = np.concatenate([PID, C_PID])

    s = ss(0.9, 2.6, t) * (1 + 0.02 * math.sin(2 * math.pi * (t - 6) / 2.4) * ss(6, 6.8, t))
    if s <= 0:
        return None
    pos = pos * s

    yaw = 0.4 + 0.32 * t
    cy_, sy_ = math.cos(yaw), math.sin(yaw)
    rot = np.array([[cy_, -sy_, 0], [sy_, cy_, 0], [0, 0, 1]])
    pos = pos @ rot.T
    nrm = nrm @ rot.T

    tau = np.maximum(0.0, t - delay)
    brk = np.maximum(0.0, tau - 0.3)
    pos = pos + WIND * (tau ** 2)[:, None] * 1.5 + jit * (brk ** 1.5 * 0.9)[:, None]
    pos[:, 2] += 0.1 * np.sin(tau * 5 + pid % 7) * brk
    keep = (brk == 0) | (pid % 9 == 0)
    fade = np.clip(1 - tau / 1.5, 0, 1) * keep
    flying = brk > 0

    depth = pos @ CAM_D
    nd = nrm @ CAM_D
    nrm = np.where((nd < 0)[:, None], -nrm, nrm)
    nd = np.abs(nd)
    diff = np.maximum(nrm @ LIGHT_N, 0)
    spec = np.maximum(nrm @ HALF, 0) ** 24
    lum = (0.25 + 0.95 * diff + 0.3 * (1 - nd) ** 2) * (0.35 + 0.65 * ao)
    dof = 0.55 + 0.45 * np.clip((depth + 0.8) / 1.6, 0, 1)
    rgb = (col * lum[:, None] * 1.2 + 0.45 * spec[:, None]) * (dof * fade)[:, None]
    lumt = np.clip((lum + 0.45 * spec) * dof * fade, 0, 1)

    k = 5.0 / (5.0 - depth)
    sx = pos[:, 0] * k
    sy = (pos @ CAM_UP) * k
    c = ((W / 2 + sx * SCALE) / cw).astype(int)
    r = ((CY - sy * SCALE) / ch).astype(int)
    ok = (c >= 0) & (c < COLS) & (r >= 0) & (r < ROWS) & (fade > 0)
    idx = np.nonzero(ok)[0]
    ids = r[idx] * COLS + c[idx]
    order = np.argsort(-depth[idx], kind="stable")
    uid, first = np.unique(ids[order], return_index=True)
    win = idx[order[first]]

    Lg = np.zeros(ROWS * COLS)
    Cg = np.zeros((ROWS * COLS, 3))
    Dg = np.full(ROWS * COLS, -3.0)
    Fg = np.zeros(ROWS * COLS, bool)
    Pg = np.zeros(ROWS * COLS, int)
    Lg[uid] = lumt[win]
    Cg[uid] = rgb[win]
    Dg[uid] = depth[win]
    Fg[uid] = flying[win]
    Pg[uid] = pid[win]
    sh = (ROWS, COLS)
    return Lg.reshape(sh), Cg.reshape(sh + (3,)), Dg.reshape(sh), Fg.reshape(sh), Pg.reshape(sh)


def edge_chars(filled, D, cw, ch):
    F = np.where(filled, D, -3.0)
    Fp = np.pad(F, 1, constant_values=-3.0)
    nbs = [Fp[1:-1, 2:], Fp[1:-1, :-2], Fp[2:, 1:-1], Fp[:-2, 1:-1]]
    jump = np.max([np.abs(F - nb) for nb in nbs], axis=0)
    edge = filled & (jump > 0.35) & ((jump > 2.0) | (F >= np.max(nbs, axis=0)))
    gx = (Fp[1:-1, 2:] - Fp[1:-1, :-2]) / cw
    gy = (Fp[2:, 1:-1] - Fp[:-2, 1:-1]) / ch
    a = np.degrees(np.arctan2(-gx, -gy)) % 180
    ech = np.select([(a < 22.5) | (a >= 157.5), a < 67.5, a < 112.5], ["-", "/", "|"], "\\")
    return edge, ech


# ───────────────── rendu terminal ─────────────────
ESC = "\x1b"

# 256 couleurs par défaut (Minis Shell & co ignorent le truecolor → texte blanc)
TRUECOLOR = os.environ.get("COLORTERM", "") in ("truecolor", "24bit") \
    or bool(os.environ.get("SMVLL_TRUECOLOR"))


def _fgc(r, g, b):
    r, g, b = int(r), int(g), int(b)
    if TRUECOLOR:
        return f"{ESC}[38;2;{r};{g};{b}m"
    if abs(r - g) < 12 and abs(g - b) < 12:
        if r < 8:
            return f"{ESC}[38;5;16m"
        if r > 248:
            return f"{ESC}[38;5;231m"
        return f"{ESC}[38;5;{232 + min(23, (r - 8) * 24 // 247)}m"
    return f"{ESC}[38;5;{16 + 36 * (r * 5 // 255) + 6 * (g * 5 // 255) + (b * 5 // 255)}m"


def _grid_dims():
    import shutil
    s = shutil.get_terminal_size((100, 40))
    COLS = max(40, min(140, s.columns))
    # cellule terminal ≈ 2:1 → garde le ratio du plan 960x760
    ROWS = max(20, min(60, s.lines - 1))
    cw = W / COLS
    ch = H / ROWS
    CY = H * 0.56
    return COLS, ROWS, cw, ch, CY


def _frame_to_ansi(Lg, Cg, Dg, Fg, Pg, COLS, ROWS, cw, ch, msg_grid, use_color):
    filled = Lg > 0.03
    edge, ech = edge_chars(filled, Dg, cw, ch)
    edge &= ~Fg
    chars = RAMP_ARR[np.clip((Lg * (len(RAMP) - 1)).astype(int), 0, len(RAMP) - 1)]
    chars = np.where(Lg > 0.86, msg_grid, chars)
    chars = np.where(edge, ech, chars)
    chars = np.where(Fg, LETTERS[Pg % len(LETTERS)], chars)
    colr = np.where(edge[..., None], Cg * 1.25 + 0.06, Cg)
    colr = colr * 1.55 + 0.04        # compense l'absence du glow additif pygame
    colr = (np.clip(colr, 0, 1) * 255).astype(int)

    out = [ESC + "[H"]
    for r in range(ROWS):
        out.append(ESC + f"[{r + 1};1H")
        line = []
        prev = None
        row_f = filled[r]
        for cc in range(COLS):
            if not row_f[cc]:
                line.append(" ")
                prev = None
                continue
            ch_ = chars[r, cc]
            if ch_ == " ":
                line.append(" ")
                prev = None
                continue
            R, G, B = int(colr[r, cc, 0]), int(colr[r, cc, 1]), int(colr[r, cc, 2])
            if R + G + B < 12:
                line.append(" ")
                prev = None
                continue
            if use_color:
                key = (R, G, B)
                if key != prev:
                    line.append(_fgc(R, G, B))
                    prev = key
            line.append(str(ch_))
        out.append("".join(line))
    out.append(ESC + "[0m")
    return "".join(out)


def play(duration=9.6, use_color=True):
    """Joue la floraison jusqu'à l'envol des pétales, puis rend la main."""
    COLS, ROWS, cw, ch, CY = _grid_dims()
    msg_grid = np.array([[MESSAGE[(r * COLS + c) % len(MESSAGE)] for c in range(COLS)]
                         for r in range(ROWS)])
    sys.stdout.write(ESC + "[2J")
    t0 = time.perf_counter()
    while True:
        t = time.perf_counter() - t0
        if t >= duration:
            break
        res = rasterize(t, COLS, ROWS, cw, ch, CY)
        if res is not None:
            frame = _frame_to_ansi(*res, COLS, ROWS, cw, ch, msg_grid, use_color)
            sys.stdout.write(frame)
            sys.stdout.flush()
        dt = (time.perf_counter() - t0) - t
        if dt < 1 / FPS:
            time.sleep(1 / FPS - dt)


STOPS_T = np.array([[0.70, 0.02, 0.20], [1.00, 0.12, 0.38],
                    [1.00, 0.42, 0.62], [1.00, 0.80, 0.84]])


def _pal(t):
    t = max(0.0, min(1.0, t)) * (len(STOPS_T) - 1)
    i = min(int(t), len(STOPS_T) - 2)
    f = t - i
    return STOPS_T[i] * (1 - f) + STOPS_T[i + 1] * f


def _title_cov():
    """Masque de couverture des deux mots, ombré (sans police système)."""
    import smvllnumtool as S
    FONT, lines = S.FONT, S.TITLE_LINES
    grids = []
    for line in lines:
        rows = [""] * 6
        for chh in line:
            gph = FONT.get(chh, FONT[" "])
            for i in range(6):
                rows[i] += gph[i] + " "
        grids.append(rows)
    gap = 2
    width = max(max(len(r) for r in rows) for rows in grids)
    Ht = 6 * len(grids) + gap * (len(grids) - 1)
    m = np.zeros((Ht, width))
    y = 0
    for rows in grids:
        for i, r in enumerate(rows):
            off = (width - len(r)) // 2
            for x, chh in enumerate(r):
                if chh == "█":
                    m[y + i, off + x] = 1.0
        y += 6 + gap
    return m


def _upscale_blur(m, k):
    m = np.repeat(np.repeat(m, k, 0), k, 1)
    for _ in range(2):
        p = np.pad(m, 1, mode="edge")
        m = (p[1:-1, 1:-1] + p[:-2, 1:-1] + p[2:, 1:-1] + p[1:-1, :-2] + p[1:-1, 2:]) / 5.0
    return m


def play_title(use_color=True):
    """Titre SMVLL/NUMTOOL en caractères RAMP ombrés + dégradé rose + dégoulinades."""
    import random
    COLS, ROWS, cw, ch, CY = _grid_dims()
    cov = _title_cov()
    k = max(1, round((COLS * 0.82) / cov.shape[1]))
    cov = _upscale_blur(cov, k)
    cov = np.clip((cov - 0.1) / 0.7, 0, 1)
    th, tw = cov.shape
    oy = max(0, (ROWS - th) // 2 - 1)
    ox = max(0, (COLS - tw) // 2)
    rws = np.where(cov.max(axis=1) > 0.05)[0]
    y0, y1 = (int(rws.min()), int(rws.max())) if len(rws) else (0, th)

    cols_on = [c for c in range(tw) if cov[:, c].max() > 0.08]
    cmin, cmax = (min(cols_on), max(cols_on)) if cols_on else (0, tw)
    random.seed(7)
    bottom = {}
    for c in range(tw):
        rr = np.where(cov[:, c] > 0.2)[0]
        if len(rr):
            bottom[c] = int(rr.max())
    drips = [(c, ymax + 1, random.randint(3, 8), random.uniform(0, 5))
             for c, ymax in bottom.items() if random.random() < 0.6]
    sub = "déobfuscateur .nwa  —  NumWorks"

    def render(cut, frame, show_drip, gain=1.0):
        out = [ESC + "[2J" + ESC + "[H"]
        for r in range(th):
            line = []
            prev = None
            lastx = -2
            for c in range(tw):
                v = cov[r, c]
                if v < 0.14 or c > cut:       # lettres en symboles (matière rose) + gloss
                    continue
                X = ox + c + 1
                Y = oy + r + 1
                ty = (r - y0) / max(1, (y1 - y0))
                tex = 0.5 + 0.5 * math.sin(c * 0.8 + r * 0.5) * math.cos(c * 0.3 - r * 0.6)
                sheen = max(0.0, 1.0 - abs(ty - 0.20) / 0.17)
                shade = min(1.0, (0.30 + 0.80 * v) * (0.74 + 0.42 * tex) + 0.25 * sheen)
                chh = RAMP[min(len(RAMP) - 1, int(shade * (len(RAMP) - 1)))]
                col = _pal(min(1.0, 0.30 + 0.50 * ty + 0.26 * v + 0.30 * sheen))
                lum = min(1.0, 0.56 + 0.44 * shade + 0.30 * sheen)
                R, G, Bb = (int(col[0] * 255 * lum * gain), int(col[1] * 255 * lum * gain), int(col[2] * 255 * lum * gain))
                if R + G + Bb < 12:
                    continue
                if X != lastx + 1:
                    out.append(ESC + f"[{Y};{X}H")
                lastx = X
                if use_color and (R, G, Bb) != prev:
                    out.append(_fgc(R, G, Bb))
                    prev = (R, G, Bb)
                out.append(chh)
        if show_drip:
            for (c, ystart, length, delay) in drips:
                if c > cut:
                    continue
                grow = frame - delay
                if grow <= 0:
                    continue
                drop = min(length, grow * 0.6)
                for j in range(int(drop) + 1):
                    inten = max(0.05, 1.0 - j / (length + 1) - frame * 0.02)
                    tex = 0.5 + 0.5 * math.sin(c * 0.7 + j * 0.9)
                    chh = RAMP[min(len(RAMP) - 1, int(min(1.0, inten * (0.7 + 0.5 * tex)) * (len(RAMP) - 1)))]
                    col = _pal(0.25 + 0.5 * inten)
                    R, G, Bb = (int(col[0] * 255 * (0.5 + 0.5 * inten) * gain),
                                int(col[1] * 255 * (0.5 + 0.5 * inten) * gain),
                                int(col[2] * 255 * (0.5 + 0.5 * inten) * gain))
                    out.append(ESC + f"[{oy + ystart + j + 1};{ox + c + 1}H")
                    if use_color:
                        out.append(_fgc(R, G, Bb))
                    out.append(chh)
        if show_drip and frame > 6:
            sx = max(1, ox + (tw - len(sub)) // 2)
            out.append(ESC + f"[{oy + y1 + 3};{sx}H")
            if use_color:
                out.append(_fgc(int(243 * gain), int(120 * gain), int(165 * gain)))
            out.append(sub)
        out.append(ESC + "[0m")
        sys.stdout.write("".join(out))
        sys.stdout.flush()

    # fondu d'entrée : les pétales viennent de s'envoler, le titre apparaît en fondu
    for s in range(14):
        g = (s + 1) / 14
        g = g * g * (3 - 2 * g)           # smoothstep 0->1
        render(cmax, 0, False, gain=max(0.06, g))
        time.sleep(0.05)
    for fr in range(22):
        render(cmax, fr, True)
        time.sleep(0.06)
    render(cmax, 22, True)


def rose_static_cells(dim=0.32, t=5.3):
    """Rose bloomée figée (dim) pour le filigrane du menu : {(r,c): (char,(r,g,b))}."""
    COLS, ROWS, cw, ch, CY = _grid_dims()
    res = rasterize(t, COLS, ROWS, W / COLS, H / ROWS, CY)
    cells = {}
    if res:
        Lg, Cg, Dg, Fg, Pg = res
        chars = RAMP_ARR[np.clip((Lg * (len(RAMP) - 1)).astype(int), 0, len(RAMP) - 1)]
        for r in range(ROWS):
            for c in range(COLS):
                if Lg[r, c] > 0.03:
                    col = Cg[r, c] * 1.55 * dim + 0.015
                    rgb = tuple(int(min(1.0, x) * 255) for x in col)
                    if sum(rgb) > 9:
                        cells[(r, c)] = (str(chars[r, c]), rgb)
    return COLS, ROWS, cells


def render_frames(out_dir, duration=9.6, cols=120, rows=48):
    """Hors-ligne : dump des frames ANSI en texte (debug) — non utilisé par le tool."""
    os.makedirs(out_dir, exist_ok=True)
    cw, ch, CY = W / cols, H / rows, H * 0.56
    msg_grid = np.array([[MESSAGE[(r * cols + c) % len(MESSAGE)] for c in range(cols)]
                         for r in range(rows)])
    n = int(duration * FPS)
    for i in range(n):
        t = i / FPS
        res = rasterize(t, cols, rows, cw, ch, CY)
        txt = _frame_to_ansi(*res, cols, rows, cw, ch, msg_grid, True) if res else ""
        open(os.path.join(out_dir, f"f{i:04d}.ans"), "w").write(txt)


if __name__ == "__main__":
    try:
        sys.stdout.write("\x1b[?25l")
        play(use_color="--no-color" not in sys.argv)
    finally:
        sys.stdout.write("\x1b[?25h\x1b[0m\n")
