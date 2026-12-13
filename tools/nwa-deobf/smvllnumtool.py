#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
SmvllNumTool — déobfuscateur de .nwa avec une intro animée.

Une rose éclot en ASCII, ses pétales s'envolent, puis le titre apparaît en
dégoulinant. Ensuite un menu :

    [1] Déobfusquer un .nwa
    [2] Dossier de sortie
    [3] Crédits

Moteur : le paquet local `nwadeobf` (reverse d'ELF ARM relogeable NumWorks).
Rien que la bibliothèque standard pour l'animation et la petite mélodie.

    python3 smvllnumtool.py

Made by @smvll on Discord.
"""
import math
import os
import random
import shutil
import struct
import sys
import tempfile
import threading
import time
import wave

# ───────────────────────────── terminal ─────────────────────────────

ESC = "\x1b"
RAMP = ".:;=+*xo%#&@"           # mêmes symboles que l'ascii de la rose
USE_COLOR = True


def _enable_windows_vt():
    if os.name != "nt":
        return
    try:
        import ctypes
        k = ctypes.windll.kernel32
        k.SetConsoleMode(k.GetStdHandle(-11), 7)  # ENABLE_VIRTUAL_TERMINAL_PROCESSING
    except Exception:
        pass


def _supports_color():
    if os.environ.get("NO_COLOR"):
        return False
    if not sys.stdout.isatty():
        return False
    return True


def hide_cursor():  sys.stdout.write(ESC + "[?25l")
def show_cursor():  sys.stdout.write(ESC + "[?25h")
def clear():        sys.stdout.write(ESC + "[2J" + ESC + "[H")
def home():         sys.stdout.write(ESC + "[H")


# Beaucoup de terminaux (dont Minis Shell sur mobile) ignorent le truecolor
# (ESC[38;2;r;g;b m) → texte blanc. On passe en 256 couleurs par défaut, qui est
# supporté bien plus largement, sauf si le terminal annonce le truecolor.
TRUECOLOR = os.environ.get("COLORTERM", "") in ("truecolor", "24bit") \
    or bool(os.environ.get("SMVLL_TRUECOLOR"))


def _rgb_to_256(r, g, b):
    r, g, b = int(r), int(g), int(b)
    if abs(r - g) < 12 and abs(g - b) < 12:            # gris
        if r < 8:
            return 16
        if r > 248:
            return 231
        return 232 + min(23, (r - 8) * 24 // 247)
    return 16 + 36 * (r * 5 // 255) + 6 * (g * 5 // 255) + (b * 5 // 255)


def fg(rgb):
    if not USE_COLOR:
        return ""
    r, g, b = rgb
    if TRUECOLOR:
        return f"{ESC}[38;2;{int(r)};{int(g)};{int(b)}m"
    return f"{ESC}[38;5;{_rgb_to_256(r, g, b)}m"


RESET = ESC + "[0m"


def term_size():
    s = shutil.get_terminal_size((90, 30))
    return max(40, s.columns), max(20, s.lines)


# ───────────────────────────── palette rose ─────────────────────────────
# reprend le rose du site NumGames (#ff4fa3) + profondeur / éclats.
_STOPS = [
    (0.00, (90, 12, 52)),     # cœur sombre
    (0.38, (196, 30, 104)),   # rose profond
    (0.68, (255, 79, 163)),   # accent (rose du site)
    (0.88, (255, 140, 200)),  # rose clair
    (1.00, (255, 210, 232)),  # presque blanc rosé
]


def rose(t):
    t = 0.0 if t < 0 else 1.0 if t > 1 else t
    for i in range(len(_STOPS) - 1):
        t0, c0 = _STOPS[i]
        t1, c1 = _STOPS[i + 1]
        if t <= t1:
            k = (t - t0) / (t1 - t0) if t1 > t0 else 0.0
            return tuple(c0[j] + (c1[j] - c0[j]) * k for j in range(3))
    return _STOPS[-1][1]


# ───────────────────────────── audio (douce, best-effort) ─────────────────────────────

def _render_melody(path):
    """Petite mélodie calme et lisse (sinus doux + bourdon grave), non bloquante."""
    sr = 22050
    # Do majeur apaisant : bourdon grave + arpège aigu lent
    notes = [  # (freq, start_s, dur_s, gain)
        (130.81, 0.00, 3.8, 0.16),   # C3 bourdon
        (196.00, 0.00, 3.8, 0.10),   # G3 bourdon
        (523.25, 0.15, 1.1, 0.22),   # C5
        (659.25, 0.90, 1.1, 0.20),   # E5
        (783.99, 1.65, 1.2, 0.20),   # G5
        (659.25, 2.45, 1.0, 0.16),   # E5
        (587.33, 3.05, 1.3, 0.16),   # D5
    ]
    total = 4.2
    n = int(sr * total)
    buf = [0.0] * n
    for freq, st, dur, g in notes:
        a = int(sr * st)
        ln = int(sr * dur)
        for i in range(ln):
            if a + i >= n:
                break
            tt = i / sr
            env = math.sin(math.pi * min(1.0, tt / dur)) ** 1.5   # attaque/détente douce
            # sinus + 1ère harmonique très atténuée = timbre « verre »
            s = math.sin(2 * math.pi * freq * tt) + 0.18 * math.sin(4 * math.pi * freq * tt)
            buf[a + i] += g * env * s
    # léger fade global + normalisation douce
    peak = max(1e-6, max(abs(x) for x in buf))
    norm = 0.86 / peak
    with wave.open(path, "w") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        frames = bytearray()
        for i, x in enumerate(buf):
            fade = 1.0
            if i > n - sr // 2:
                fade = (n - i) / (sr / 2)
            v = int(max(-1.0, min(1.0, x * norm * fade)) * 32000)
            frames += struct.pack("<h", v)
        w.writeframes(bytes(frames))


def play_melody():
    def _run():
        try:
            path = os.path.join(tempfile.gettempdir(), "smvllnumtool_intro.wav")
            _render_melody(path)
            if os.name == "nt":
                import winsound
                winsound.PlaySound(path, winsound.SND_FILENAME | winsound.SND_ASYNC)
                return
            import subprocess
            for cmd in (["afplay"], ["paplay"], ["aplay", "-q"],
                        ["ffplay", "-nodisp", "-autoexit", "-loglevel", "quiet"]):
                if shutil.which(cmd[0]):
                    subprocess.Popen(cmd + [path],
                                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                    return
        except Exception:
            pass
    threading.Thread(target=_run, daemon=True).start()


# ───────────────────────────── la rose (champ ombré 2D) ─────────────────────────────

def rose_field(W, H, bloom, sway=0.0):
    """Retourne une grille [(char, t_couleur)] d'une rose qui éclot (bloom 0..1)."""
    cx, cy = W / 2.0, H / 2.0
    rad = min(W, H * 2.0) * 0.46
    # couches de pétales (nb de pétales, échelle, rotation, profondeur de teinte)
    layers = [
        (5, 1.00, 0.00, 1.00),
        (5, 0.78, 0.63, 0.82),
        (4, 0.58, 1.20, 0.64),
        (3, 0.40, 1.90, 0.46),
    ]
    grid = [[None] * W for _ in range(H)]
    for y in range(H):
        for x in range(W):
            nx = (x - cx) / rad
            ny = (y - cy) / rad * 2.0          # compense le ratio 2:1 des cellules
            r = math.hypot(nx, ny)
            if r > 1.15:
                continue
            th = math.atan2(ny, nx) + r * 2.4 + sway   # spirale = aspect « rose »
            best = 0.0
            for k, sc, rot, depth in layers:
                petal = abs(math.cos(k * (th * 0.5 + rot)))
                bound = sc * (0.30 + 0.70 * petal) * bloom
                if r <= bound and bound > 1e-3:
                    edge = 1.0 - r / bound
                    shade = depth * (0.35 + 0.65 * edge) * (0.65 + 0.35 * petal)
                    if shade > best:
                        best = shade
            if best > 0.06:
                idx = min(len(RAMP) - 1, int(best * (len(RAMP) - 1)))
                grid[y][x] = (RAMP[idx], 0.18 + 0.82 * best)
    return grid


def draw_grid(grid, W, H, ox, oy):
    out = [ESC + "[H"]
    prev = None
    for y in range(H):
        out.append(ESC + f"[{oy + y + 1};{ox + 1}H")
        row = grid[y]
        line = []
        for x in range(W):
            cell = row[x]
            if cell is None:
                line.append(" ")
                prev = None
                continue
            ch, t = cell
            col = rose(t)
            if col != prev:
                line.append(fg(col))
                prev = col
            line.append(ch)
        out.append("".join(line) + RESET)
        prev = None
    sys.stdout.write("".join(out))
    sys.stdout.flush()


def animate_rose(skip=False):
    W0, H0 = term_size()
    W = min(72, W0 - 2)
    H = min(26, H0 - 3)
    ox = max(0, (W0 - W) // 2)
    oy = max(0, (H0 - H) // 2 - 1)
    clear()
    # floraison
    frames = 1 if skip else 26
    for f in range(frames):
        bloom = (f + 1) / frames
        bloom = bloom * bloom * (3 - 2 * bloom)          # ease in-out
        draw_grid(rose_field(W, H, bloom, sway=f * 0.05), W, H, ox, oy)
        if not skip:
            time.sleep(0.045)
    if not skip:
        # petit souffle avant l'envol
        for f in range(8):
            draw_grid(rose_field(W, H, 1.0, sway=0.5 + f * 0.09), W, H, ox, oy)
            time.sleep(0.05)
    # les pétales se détachent et s'envolent
    final = rose_field(W, H, 1.0, sway=1.2)
    parts = []
    for y in range(H):
        for x in range(W):
            if final[y][x]:
                ch, t = final[y][x]
                parts.append([x + 0.0, y + 0.0,
                              random.uniform(0.25, 1.1),       # vx (vers la droite)
                              random.uniform(-0.9, -0.25),     # vy (vers le haut)
                              ch, t, random.uniform(0.0, 0.4)])
    if skip:
        return
    for step in range(22):
        canvas = [[None] * W for _ in range(H)]
        for p in parts:
            p[0] += p[2]
            p[1] += p[3]
            p[3] += 0.03                       # gravité légère
            p[6] += 0.045                      # fondu
            xi, yi = int(round(p[0])), int(round(p[1]))
            if 0 <= xi < W and 0 <= yi < H and p[6] < 1.0:
                fade = max(0.0, 1.0 - p[6])
                canvas[yi][xi] = (p[4], p[5] * fade)
        draw_grid(canvas, W, H, ox, oy)
        time.sleep(0.05)


# ───────────────────────────── titre dégoulinant ─────────────────────────────

FONT = {
    "N": ["█    █", "██   █", "█ █  █", "█  █ █", "█   ██", "█    █"],
    "U": ["█    █", "█    █", "█    █", "█    █", "█    █", " ████ "],
    "M": ["█    █", "██  ██", "█ ██ █", "█    █", "█    █", "█    █"],
    "O": [" ████ ", "█    █", "█    █", "█    █", "█    █", " ████ "],
    "S": [" █████", "█     ", " ████ ", "     █", "     █", "█████ "],
    "V": ["█    █", "█    █", "█    █", " █  █ ", " █  █ ", "  ██  "],
    "L": ["█     ", "█     ", "█     ", "█     ", "█     ", "██████"],
    "T": ["██████", "  ██  ", "  ██  ", "  ██  ", "  ██  ", "  ██  "],
    " ": ["      ", "      ", "      ", "      ", "      ", "      "],
}
TITLE_LINES = ["SMVLL", "NUMTOOL"]


def _title_cells():
    """Deux mots empilés : SMVLL / NUMTOOL. Renvoie (cells, largeur, hauteur)."""
    cells = []           # (x, y)
    y0 = 0
    width = 0
    for line in TITLE_LINES:
        rows = ["" for _ in range(6)]
        for ch in line:
            g = FONT.get(ch, FONT[" "])
            for i in range(6):
                rows[i] += g[i] + "  "
        lw = max(len(r) for r in rows)
        width = max(width, lw)
        off = 0  # on centrera chaque ligne après coup
        pad = 0
        for y, row in enumerate(rows):
            for x, cc in enumerate(row):
                if cc == "█":
                    cells.append((x + pad, y0 + y))
        y0 += 7      # 6 lignes + 1 d'espacement
    height = y0 - 1
    # recentre chaque mot horizontalement
    by_line = {}
    for (x, y) in cells:
        by_line.setdefault(y // 7, []).append((x, y))
    centered = []
    for xs in by_line.values():
        mx = max(x for x, _ in xs)
        shift = (width - mx) // 2
        centered.extend((x + shift, y) for (x, y) in xs)
    return centered, width, height


def animate_title(skip=False):
    W0, H0 = term_size()
    cells, tw, th = _title_cells()
    ox = max(0, (W0 - tw) // 2)
    oy = max(1, (H0 - th) // 2 - 3)
    filled = set(cells)

    def put(x, y, ch, col):
        if 0 <= x < W0 and 0 <= y < H0:
            buf.append(ESC + f"[{y + 1};{x + 1}H" + fg(col) + ch)

    # apparition lettre par lettre
    steps = 1 if skip else 7
    for s in range(steps):
        clear()
        buf = []
        cut = tw * (s + 1) / steps
        for (x, y) in cells:
            if x <= cut:
                t = 0.45 + 0.5 * (y / th) + 0.1 * math.sin(x * 0.4)
                put(ox + x, oy + y, "█", rose(min(1.0, t)))
        buf.append(RESET)
        sys.stdout.write("".join(buf))
        sys.stdout.flush()
        if not skip:
            time.sleep(0.08)

    # dégoulinades roses
    cols = {}
    for (x, y) in cells:
        cols[x] = max(cols.get(x, -1), y)
    drips = []
    for x, ymax in cols.items():
        if random.random() < 0.55:
            drips.append([x, ymax + 1, random.randint(2, 5), random.uniform(0, 0.5)])
    frames = 1 if skip else 16
    for f in range(frames):
        buf = []
        for (x, y) in cells:                    # garde le titre
            t = 0.45 + 0.5 * (y / th) + 0.1 * math.sin(x * 0.4)
            put(ox + x, oy + y, "█", rose(min(1.0, t)))
        for d in drips:
            x, ystart, length, delay = d
            grow = f - delay * frames
            if grow <= 0:
                continue
            drop = min(length, grow * 0.6)
            for j in range(int(drop) + 1):
                yy = oy + ystart + j
                inten = max(0.05, 1.0 - j / (length + 1) - f * 0.02)
                ch = RAMP[min(len(RAMP) - 1, int(inten * (len(RAMP) - 1)))]
                put(ox + x, yy, ch, rose(0.2 + 0.5 * inten))
        buf.append(RESET)
        sys.stdout.write("".join(buf))
        sys.stdout.flush()
        if not skip:
            time.sleep(0.07)

    # sous-titre
    sub = "déobfuscateur .nwa"
    sx = max(0, (W0 - len(sub)) // 2)
    sys.stdout.write(ESC + f"[{oy + th + 5};{sx + 1}H" + fg(rose(0.72)) + sub + RESET + "\n")
    sys.stdout.flush()


# ───────────────────────────── habillage ─────────────────────────────

def c(t, s):
    return fg(rose(t)) + s + RESET


def banner_small():
    sys.stdout.write(c(0.68, "  ✿ ") + c(0.9, "SmvllNumTool") + c(0.5, "  ·  déobf .nwa") + "\n")


def rule(W=46):
    sys.stdout.write("  " + c(0.4, "─" * W) + "\n")


def spinner_deobf(stop_evt):
    """Animation pendant que la déobf tourne : pétales qui tournent + étapes."""
    steps = ["Lecture de l'ELF relogeable", "Lecture des relocations",
             "Reconstruction des tables", "Extraction des chaînes",
             "Lecture du DWARF", "Désassemblage ARM/Thumb",
             "Graphe d'appels", "Écriture de la sortie"]
    petals = "✿❀✾❁✽"
    i = 0
    si = 0
    t0 = time.time()
    while not stop_evt.is_set():
        wave = "".join(
            fg(rose(0.3 + 0.6 * (0.5 + 0.5 * math.sin(i * 0.4 + k * 0.6)))) + RAMP[(i + k) % len(RAMP)]
            for k in range(14)
        )
        pet = fg(rose(0.75)) + petals[i % len(petals)] + RESET
        st = steps[min(len(steps) - 1, int((time.time() - t0) / 0.8)) % len(steps)]
        sys.stdout.write("\r  " + pet + " " + wave + RESET +
                         "  " + fg(rose(0.85)) + st + "…" + RESET + "   ")
        sys.stdout.flush()
        i += 1
        time.sleep(0.09)
    sys.stdout.write("\r" + " " * (term_size()[0] - 1) + "\r")
    sys.stdout.flush()


# ───────────────────────────── actions ─────────────────────────────

STATE = {"out": os.path.abspath("deobf-out")}
GFX = None          # Display image (kitty/iTerm2/sixel) si le terminal le supporte


def _import_engine():
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from nwadeobf.emit import deobfuscate      # noqa
    from nwadeobf.image import NotAnElf         # noqa
    return deobfuscate, NotAnElf


def action_deobf():
    clear(); banner_small(); rule()
    sys.stdout.write("\n  " + c(0.85, "Chemin du fichier .nwa") + c(0.5, " (glisse-le ici) :") + "\n  > ")
    sys.stdout.flush()
    path = input().strip().strip('"').strip("'")
    if not path:
        return
    path = os.path.expanduser(path)
    if not os.path.isfile(path):
        sys.stdout.write("\n  " + c(0.3, "✗ Fichier introuvable : ") + path + "\n")
        return _pause()
    try:
        deobfuscate, NotAnElf = _import_engine()
    except Exception as e:
        sys.stdout.write("\n  " + c(0.3, "✗ Moteur indisponible : ") + str(e) +
                         "\n  " + c(0.5, "Installe les dépendances : pip install -r requirements.txt") + "\n")
        return _pause()

    app = os.path.splitext(os.path.basename(path))[0]
    out_root = os.path.join(STATE["out"], app)
    os.makedirs(out_root, exist_ok=True)
    data = open(path, "rb").read()

    sys.stdout.write("\n  " + c(0.6, "Cible : ") + c(0.9, app) +
                     c(0.5, f"  ({len(data):,} octets)") + "\n")
    sys.stdout.write("  " + c(0.6, "Sortie : ") + out_root + "\n\n")

    result = {}
    stop = threading.Event()

    def work():
        try:
            result["res"] = deobfuscate(data, os.path.basename(path), out_root,
                                        do_disasm=True, write_dir=True)
        except Exception as e:
            result["err"] = e
        finally:
            stop.set()

    th = threading.Thread(target=work)
    th.start()
    spinner_deobf(stop)
    th.join()

    if "err" in result:
        e = result["err"]
        name = type(e).__name__
        sys.stdout.write("  " + c(0.3, f"✗ {name} : ") + str(e) + "\n")
        return _pause()

    # récap
    files = []
    for root, _, fs in os.walk(out_root):
        for f in fs:
            fp = os.path.join(root, f)
            files.append((os.path.relpath(fp, out_root), os.path.getsize(fp)))
    files.sort()
    sys.stdout.write("  " + c(0.8, "✓ Terminé.") + c(0.5, f"  {len(files)} fichiers") + "\n")
    rule()
    for rel, sz in files[:14]:
        sys.stdout.write("  " + c(0.65, "✿ ") + rel + c(0.4, f"   {sz:,} o") + "\n")
    if len(files) > 14:
        sys.stdout.write("  " + c(0.4, f"  … +{len(files) - 14} autres") + "\n")
    rule()
    sys.stdout.write("  " + c(0.85, "→ " + out_root) + "\n")
    _pause()


def action_output():
    clear(); banner_small(); rule()
    sys.stdout.write("\n  " + c(0.6, "Dossier de sortie actuel :") + "\n  " + c(0.9, STATE["out"]) + "\n")
    sys.stdout.write("\n  " + c(0.7, "Nouveau dossier") + c(0.5, " (vide = garder) :") + "\n  > ")
    sys.stdout.flush()
    v = input().strip().strip('"').strip("'")
    if v:
        STATE["out"] = os.path.abspath(os.path.expanduser(v))
        os.makedirs(STATE["out"], exist_ok=True)
        sys.stdout.write("\n  " + c(0.8, "✓ Sortie : ") + STATE["out"] + "\n")
        sys.stdout.write("  " + c(0.5, "Chaque déobf crée ici un sous-dossier au nom de l'app.") + "\n")
    _pause()


def action_credits():
    clear()
    W0, _ = term_size()
    lines = [
        "",
        c(0.9, "S M V L L   N U M T O O L"),
        c(0.55, "déobfuscateur de .nwa NumWorks"),
        "",
        c(0.7, "Interface, intro & animations") + c(0.4, "  ·  ") + c(0.85, "@smvll"),
        c(0.7, "Moteur de reverse (nwadeobf)") + c(0.4, "  ·  ") + c(0.85, "@smvll"),
        c(0.7, "Rose 3D (bloom3d)") + c(0.4, "  ·  ") + c(0.6, "edwardjones7/ascii-art"),
        "",
        c(0.5, "Analyse statique uniquement. .nwa = ELF ARM relogeable ;"),
        c(0.5, "ce qui ressemble à de l'obfuscation = renommage LTO + tables à plat."),
        "",
        c(0.95, "Made by @smvll on Discord"),
        "",
    ]
    for ln in lines:
        raw = ln
        # centrage approximatif (longueur sans codes ANSI)
        import re
        plain = re.sub(r"\x1b\[[0-9;]*m", "", raw)
        pad = max(0, (W0 - len(plain)) // 2)
        sys.stdout.write(" " * pad + raw + "\n")
    _pause()


def _pause():
    sys.stdout.write("\n  " + c(0.5, "↵ Entrée pour revenir au menu") + " ")
    sys.stdout.flush()
    try:
        input()
    except EOFError:
        pass


def _menu_static():
    while True:
        clear()
        banner_small()
        rule()
        sys.stdout.write("\n")
        items = [
            ("1", "Déobfusquer un .nwa", "lance le reverse d'un fichier"),
            ("2", "Dossier de sortie", STATE["out"]),
            ("3", "Crédits", "qui a fait ce truc"),
            ("0", "Quitter", ""),
        ]
        for k, title, desc in items:
            sys.stdout.write("   " + fg(rose(0.75)) + f"[{k}] " + RESET +
                             c(0.92, title.ljust(22)) + c(0.45, desc) + "\n")
        sys.stdout.write("\n  > ")
        sys.stdout.flush()
        try:
            ch = input().strip()
        except (EOFError, KeyboardInterrupt):
            break
        if ch == "1":
            action_deobf()
        elif ch == "2":
            action_output()
        elif ch == "3":
            action_credits()
        elif ch in ("0", "q", "Q"):
            break
    clear()
    sys.stdout.write(c(0.8, "  ✿ à bientôt.\n"))


def _gfx_menu():
    """Menu en mode IMAGE (glow) : rendu pygame envoyé au terminal, navigation ↑↓."""
    import gfx_intro
    try:
        import termios, select, tty
    except Exception:
        return _menu_static()
    items = ["1", "2", "3", "0"]
    sel = 0
    frame = 0
    fd = sys.stdin.fileno()
    old = termios.tcgetattr(fd)
    try:
        tty.setcbreak(fd)
        running = True
        while running:
            gfx_intro.menu_png(GFX, sel, frame)
            frame += 1
            r, _, _ = select.select([sys.stdin], [], [], 0.12)
            if not r:
                continue
            ch = sys.stdin.read(1)
            if ch == "\x1b":
                seq = ""
                r2, _, _ = select.select([sys.stdin], [], [], 0.002)
                if r2:
                    seq = sys.stdin.read(2)
                if seq == "[A":
                    sel = (sel - 1) % len(items)
                elif seq == "[B":
                    sel = (sel + 1) % len(items)
                else:
                    break
                continue
            if ch in "\r\n":
                k = items[sel]
            elif ch in "0123qQ":
                k = ch
            else:
                continue
            termios.tcsetattr(fd, termios.TCSADRAIN, old)
            GFX.clear()
            clear()
            if k == "1":
                action_deobf()
            elif k == "2":
                action_output()
            elif k == "3":
                action_credits()
            elif k in ("0", "q", "Q"):
                running = False
            if running:
                tty.setcbreak(fd)
    except (KeyboardInterrupt, EOFError):
        pass
    finally:
        termios.tcsetattr(fd, termios.TCSADRAIN, old)
    GFX.clear()
    clear()
    sys.stdout.write(c(0.8, "  ✿ à bientôt.\n"))


def menu():
    """Menu animé : rose en filigrane, cadre qui pulse, sélection qui scintille."""
    if GFX is not None:
        return _gfx_menu()
    try:
        import termios, select, tty
        if not (sys.stdout.isatty() and sys.stdin.isatty()):
            raise RuntimeError
    except Exception:
        return _menu_static()

    cells = {}
    try:
        import bloom_term
        _, _, cells = bloom_term.rose_static_cells(dim=0.30)
    except Exception:
        cells = {}

    items = [("1", "Déobfusquer un .nwa"), ("2", "Dossier de sortie"),
             ("3", "Crédits"), ("0", "Quitter")]
    sel = 0
    frame = 0
    fd = sys.stdin.fileno()
    old = termios.tcgetattr(fd)
    pw, ph = 50, 15

    def draw():
        W0, H0 = term_size()
        px = max(1, (W0 - pw) // 2)
        py = max(1, (H0 - ph) // 2)
        out = [ESC + "[2J"]
        for (r, cc), (chh, rgb) in cells.items():          # rose filigrane (hors panneau)
            if px - 1 <= cc <= px + pw and py - 1 <= r <= py + ph:
                continue
            if r < H0 and cc < W0:
                out.append(ESC + f"[{r + 1};{cc + 1}H" +
                           f"{ESC}[38;2;{rgb[0]};{rgb[1]};{rgb[2]}m" + chh)
        pulse = 0.55 + 0.35 * math.sin(frame * 0.18)

        def at(x, y, s, t):
            out.append(ESC + f"[{py + y + 1};{px + x + 1}H" + fg(rose(min(1.0, t))) + s + RESET)

        at(0, 0, "┌" + "─" * (pw - 2) + "┐", 0.5)
        for yy in range(1, ph - 1):
            at(0, yy, "│", 0.45)
            at(pw - 1, yy, "│", 0.45)
        at(0, ph - 1, "└" + "─" * (pw - 2) + "┘", 0.5)
        at(2, 1, "✿ SmvllNumTool", 0.65 + 0.35 * pulse)
        at(17, 1, "· déobf .nwa", 0.45)
        at(2, 2, "─" * (pw - 6), 0.35)
        for i, (k, ti) in enumerate(items):
            y = 4 + i
            if i == sel:
                sh = 0.72 + 0.28 * (0.5 + 0.5 * math.sin(frame * 0.3))
                at(2, y, f"▶ [{k}] {ti}", sh)
            else:
                at(2, y, f"  [{k}] {ti}", 0.58)
        at(2, ph - 4, STATE["out"], 0.4)
        blink = "▉" if (frame // 5) % 2 else " "
        at(2, ph - 2, "↑↓ bouger · Entrée valider · 0 quitter " + blink, 0.4)
        out.append(RESET)
        sys.stdout.write("".join(out))
        sys.stdout.flush()

    try:
        tty.setcbreak(fd)
        running = True
        while running:
            draw()
            frame += 1
            r, _, _ = select.select([sys.stdin], [], [], 0.08)
            if not r:
                continue
            ch = sys.stdin.read(1)
            if ch == "\x1b":                               # flèches ou Échap
                seq = ""
                r2, _, _ = select.select([sys.stdin], [], [], 0.0015)
                if r2:
                    seq = sys.stdin.read(2)
                if seq == "[A":
                    sel = (sel - 1) % len(items)
                elif seq == "[B":
                    sel = (sel + 1) % len(items)
                else:
                    break
                continue
            if ch in "\r\n":
                k = items[sel][0]
            elif ch in "0123qQ":
                k = ch
            else:
                continue
            termios.tcsetattr(fd, termios.TCSADRAIN, old)   # mode cuit pour les actions
            if k == "1":
                action_deobf()
            elif k == "2":
                action_output()
            elif k == "3":
                action_credits()
            elif k in ("0", "q", "Q"):
                running = False
            if running:
                tty.setcbreak(fd)
    except (KeyboardInterrupt, EOFError):
        pass
    finally:
        termios.tcsetattr(fd, termios.TCSADRAIN, old)
    clear()
    sys.stdout.write(c(0.8, "  ✿ à bientôt.\n"))


def main():
    global USE_COLOR
    args = set(sys.argv[1:])
    USE_COLOR = _supports_color() and "--no-color" not in args
    _enable_windows_vt()

    if "--render-test" in args:               # dump texte brut pour vérifier les formes
        W, H = 72, 26
        g = rose_field(W, H, 1.0, sway=0.6)
        for y in range(H):
            print("".join((g[y][x][0] if g[y][x] else " ") for x in range(W)))
        print()
        for line in TITLE_LINES:
            rows = ["" for _ in range(6)]
            for ch in line:
                gg = FONT.get(ch, FONT[" "])
                for i in range(6):
                    rows[i] += gg[i] + "  "
            for r in rows:
                print(r)
            print()
        return

    skip = "--skip-intro" in args or not sys.stdout.isatty()

    # ── mode IMAGE (glow identique à la vidéo) : OPT-IN seulement (--image),
    #    car un terminal sans support image affiche du vide. Par défaut = ASCII. ──
    global GFX
    GFX = None
    if ("--image" in args or os.environ.get("SMVLL_IMAGE")) and sys.stdout.isatty():
        try:
            import termimg, gfx_intro
            proto = termimg.detect()
            if proto and gfx_intro.init():
                GFX = termimg.Display(proto)
            else:
                sys.stdout.write(RESET + "\n  Terminal sans support image (kitty/iTerm2/sixel) — mode ASCII.\n")
                time.sleep(1.2)
        except Exception:
            GFX = None

    try:
        hide_cursor()
        if GFX is not None:
            if not skip:
                import gfx_intro
                gfx_intro.play_intro(GFX, melody=play_melody)
            menu()
            return
        if not skip:
            play_melody()
            # vraie rose 3D (portage terminal du bloom3d d'edwardjones7)
            bloomed = False
            try:
                import bloom_term
                bloom_term.play(use_color=USE_COLOR)   # éclot puis les pétales s'envolent
                bloomed = True
            except Exception:
                bloomed = False
            if not bloomed:
                animate_rose(skip=False)     # repli si numpy absent
        titled = False
        if not skip:
            try:
                import bloom_term
                bloom_term.play_title(use_color=USE_COLOR)
                titled = True
            except Exception:
                titled = False
        if not titled:
            animate_title(skip=skip)
        if not skip:
            time.sleep(1.1)
        menu()
    except KeyboardInterrupt:
        pass
    finally:
        show_cursor()
        sys.stdout.write(RESET + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
