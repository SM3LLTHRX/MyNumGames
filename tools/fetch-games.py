#!/usr/bin/env python3
"""
fetch-games.py — télécharge les binaires .nwa des jeux dans le dépôt, pour que le
site local joue les jeux hors-ligne, sans compte.

Les .nwa vivent dans un bucket privé Supabase (`numgames-builds`). Il faut un compte
Num Games validé pour les lire. Ce script se connecte avec TES identifiants, lit le
catalogue local `src/play/nwa/games.json`, télécharge chaque .nwa, vérifie sa taille
et son SHA-256, et l'écrit à l'emplacement que le mode démo attend :

    src/db/numgames/files/games/<id>/<version>/<id>.nwa

À lancer DEPUIS TA MACHINE (ici, dans le conteneur cloud, l'hôte supabase est bloqué).

Identifiants — par variables d'environnement, jamais en dur :

    # option simple : email + mot de passe (le script récupère un token frais)
    MNM_EMAIL="toi@exemple.com" MNM_PASSWORD="motdepasse" python3 tools/fetch-games.py

    # ou : un access token déjà obtenu (attention, un token supabase expire en ~1h)
    MNM_TOKEN="eyJ..." python3 tools/fetch-games.py

Options :
    --only id1,id2     ne télécharger que ces jeux (ids de games.json)
    --force            re-télécharger même si le fichier existe et est valide
    --list             juste lister les jeux du catalogue et quitter

Aucune dépendance : bibliothèque standard de Python 3 uniquement.
"""
import argparse
import hashlib
import json
import os
import sys
import urllib.error
import urllib.request

# Valeurs PUBLIQUES du client web (présentes dans chaque navigateur, pas des secrets) :
# l'URL du projet et la clé anonyme. La sécurité vient des règles RLS côté serveur,
# pas du secret de cette clé. Surchargeables par env si besoin.
SUPABASE_URL = os.environ.get(
    "MNM_SUPABASE_URL", "https://qgtcumhitwheoacozzly.supabase.co"
).rstrip("/")
ANON_KEY = os.environ.get(
    "MNM_ANON_KEY",
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFndGN1bWhp"
    "dHdoZW9hY296emx5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQ4MDMxMzcsImV4cCI6MjEwMDM3OTEzN30."
    "6TC1cPYnd5RuhNSz3L7jJ-rR_K0WPV6sg1NiWfQ1sH0",
)
BUCKET = "numgames-builds"

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
GAMES_JSON = os.path.join(REPO, "src", "play", "nwa", "games.json")
OUT_ROOT = os.path.join(REPO, "src", "db", "numgames", "files")


def die(msg):
    sys.stderr.write("erreur: " + msg + "\n")
    sys.exit(1)


def sign_in(email, password):
    """Connexion mot de passe -> access_token frais (évite l'expiration ~1h)."""
    url = f"{SUPABASE_URL}/auth/v1/token?grant_type=password"
    body = json.dumps({"email": email, "password": password}).encode()
    req = urllib.request.Request(
        url,
        data=body,
        method="POST",
        headers={"apikey": ANON_KEY, "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            tok = json.load(r).get("access_token")
    except urllib.error.HTTPError as e:
        die(f"connexion refusée (HTTP {e.code}). Vérifie MNM_EMAIL / MNM_PASSWORD.")
    except urllib.error.URLError as e:
        die(f"réseau: {e.reason} (l'hôte supabase doit être joignable depuis cette machine).")
    if not tok:
        die("connexion: pas d'access_token renvoyé.")
    return tok


def download(key, token):
    url = f"{SUPABASE_URL}/storage/v1/object/{BUCKET}/{key}"
    req = urllib.request.Request(
        url, headers={"apikey": ANON_KEY, "Authorization": f"Bearer {token}"}
    )
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read()


def main():
    ap = argparse.ArgumentParser(description="Télécharge les .nwa dans src/db/numgames/files/.")
    ap.add_argument("--only", default="", help="ids séparés par des virgules")
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--list", action="store_true")
    args = ap.parse_args()

    if not os.path.isfile(GAMES_JSON):
        die(f"catalogue introuvable: {GAMES_JSON}")
    games = json.load(open(GAMES_JSON, encoding="utf-8"))

    if args.only:
        wanted = {x.strip() for x in args.only.split(",") if x.strip()}
        games = [g for g in games if g.get("id") in wanted]

    if args.list:
        for g in games:
            print(f"{g['id']:24} {g.get('size',0):>9}  {g['key']}")
        print(f"\n{len(games)} jeux.")
        return

    token = os.environ.get("MNM_TOKEN", "").strip()
    if not token:
        email = os.environ.get("MNM_EMAIL", "").strip()
        pw = os.environ.get("MNM_PASSWORD", "")
        if not (email and pw):
            die("donne MNM_TOKEN, ou MNM_EMAIL + MNM_PASSWORD (voir l'en-tête du script).")
        print("connexion…")
        token = sign_in(email, pw)
        print("  ok, token obtenu.")

    ok = skip = fail = 0
    for i, g in enumerate(games, 1):
        key = g["key"]
        dest = os.path.join(OUT_ROOT, *key.split("/"))
        tag = f"[{i}/{len(games)}] {g['id']}"
        if (not args.force) and os.path.isfile(dest) and os.path.getsize(dest) == g.get("size", -1):
            if "sha256" not in g or hashlib.sha256(open(dest, "rb").read()).hexdigest() == g["sha256"]:
                print(f"{tag}: déjà là, ok")
                skip += 1
                continue
        try:
            data = download(key, token)
        except urllib.error.HTTPError as e:
            if e.code in (401, 403):
                die(f"{tag}: accès refusé (HTTP {e.code}). Token expiré ou compte non validé.")
            print(f"{tag}: ÉCHEC HTTP {e.code}")
            fail += 1
            continue
        except urllib.error.URLError as e:
            print(f"{tag}: ÉCHEC réseau {e.reason}")
            fail += 1
            continue
        if "size" in g and len(data) != g["size"]:
            print(f"{tag}: ÉCHEC taille {len(data)} != {g['size']}")
            fail += 1
            continue
        if "sha256" in g and hashlib.sha256(data).hexdigest() != g["sha256"]:
            print(f"{tag}: ÉCHEC sha256")
            fail += 1
            continue
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        with open(dest, "wb") as f:
            f.write(data)
        print(f"{tag}: ok ({len(data)} o)")
        ok += 1

    print(f"\nterminé — {ok} téléchargés, {skip} déjà présents, {fail} en échec.")
    if fail:
        sys.exit(1)


if __name__ == "__main__":
    main()
