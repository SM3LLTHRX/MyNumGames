#!/usr/bin/env python3
"""
NumGames — serveur local hors-ligne, sans compte.

Sert le site complet (dossier `src/`, miroir rendu de mynumgames.com) sur
http://127.0.0.1:8080. Tout est statique : les pages sont déjà rendues, les
images/CSS/JS/polices sont dans le dépôt. Aucune connexion n'est nécessaire.

SANS COMPTE : `src/` ne contient pas `website/config.local.js`. Sans ce fichier,
le site démarre en « backend démo » (voir src/website/accounts/auth.js). En plus,
servi sur 127.0.0.1 / localhost, il connecte tout seul un compte dev déjà validé
(devLogin) à la première visite d'un onglet — donc aucun écran de connexion, aucun
questionnaire. Tout est débloqué localement.

JEUX (.nwa) : en mode démo, le lecteur va chercher le binaire du jeu en local, à
  /db/numgames/files/games/<id>/<version>/<id>.nwa
Ces binaires vivent dans un bucket privé (supabase) : ils ne sont pas dans le
dépôt. Récupère-les avec `tools/fetch-games.py` (voir src/db/numgames/files/README).
Tant qu'ils ne sont pas là, le site se parcourt entièrement mais un jeu lancé
affiche « indisponible ». Dépose un .nwa au bon chemin et il se lance aussitôt.

Lancer :  python3 serve.py            (puis ouvrir le lien affiché)
          python3 serve.py --port 9000
          python3 serve.py --open     (ouvre le navigateur tout seul)

Aucune dépendance : rien que la bibliothèque standard de Python 3.

Ouvre le site dans Chrome ou Edge : l'installeur vers calculatrice (WebUSB) et
quelques runtimes WASM n'existent pas sur Firefox/Safari.
"""
import argparse
import http.server
import os
import socketserver
import sys
import webbrowser

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "src")

# Certains builds de Python servent .mjs/.wasm avec le mauvais Content-Type, ce qui
# fait rejeter les modules ES et WebAssembly.instantiateStreaming par le navigateur.
MIME = {
    ".mjs": "text/javascript",
    ".js": "text/javascript",
    ".json": "application/json",
    ".css": "text/css",
    ".html": "text/html; charset=utf-8",
    ".svg": "image/svg+xml",
    ".map": "application/json",
    ".wasm": "application/wasm",
    ".woff2": "font/woff2",
    ".webmanifest": "application/manifest+json",
    ".nwa": "application/octet-stream",
}


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, **MIME}

    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    def guess_type(self, path):
        ext = os.path.splitext(path)[1].lower()
        return MIME.get(ext) or super().guess_type(path)

    def end_headers(self):
        # Local uniquement : pas de cache. COOP/COEP + CORP pour que le solveur WASM
        # et les modules ES chargent sans accroc (tout est de même origine ici).
        self.send_header("Cache-Control", "no-store")
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        self.send_header("Cross-Origin-Resource-Policy", "cross-origin")
        super().end_headers()

    def log_message(self, fmt, *args):
        # Ne logge que les erreurs (4xx/5xx) pour garder la console lisible.
        try:
            if args and str(args[1])[0] in "45":
                sys.stderr.write("  %s\n" % (fmt % args))
        except Exception:
            pass


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


def main():
    ap = argparse.ArgumentParser(description="Serveur local NumGames (hors-ligne, sans compte).")
    ap.add_argument("--port", type=int, default=8080)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--open", action="store_true", help="ouvre le navigateur automatiquement")
    args = ap.parse_args()

    if not os.path.isdir(ROOT):
        sys.exit("Dossier src/ introuvable — lance ce script depuis la racine du dépôt.")

    with Server((args.host, args.port), Handler) as httpd:
        base = f"http://{args.host}:{args.port}"
        print("\n  \033[1;35mNumGames\033[0m — serveur local hors-ligne, sans compte")
        print(f"  Source servie depuis : {ROOT}")
        print(f"\n  Accueil (FR) : \033[1;36m{base}/fr/\033[0m   <-- ouvre ce lien")
        print(f"  Accueil (EN) : \033[4m{base}/\033[0m")
        print("\n  Ouvre-le dans \033[1mChrome ou Edge\033[0m (WebUSB/WASM absents de Firefox/Safari).")
        print("  Ctrl+C pour arrêter.\n")
        if args.open:
            webbrowser.open(f"{base}/fr/")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\n  Arrêté.")


if __name__ == "__main__":
    main()
