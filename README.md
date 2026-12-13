<div align="center">

<img src="docs/home.png" alt="MyNumGames" width="100%">

# MyNumGames

### Full source code — runnable in local.

Le code source complet de **[mynumgames.com](https://mynumgames.com)** — jeux, thèmes et
installeur — qui tourne **en local, hors-ligne, sans compte**.

`NumWorks · Casio · Texas Instruments`

</div>

---

## Lancer en local

```bash
git clone https://github.com/SM3LLTHRX/MyNumGames.git
cd MyNumGames
python3 serve.py --open
```

Ça ouvre **`http://127.0.0.1:8080/fr/`** — site complet, **hors-ligne, aucun compte requis**.
Accueil anglais sur `/`.

Aucune dépendance (Python 3 seul). Ouvre la page dans **Chrome** ou **Edge** : l'installeur
vers calculatrice (WebUSB) et quelques runtimes WASM n'existent pas sur Firefox/Safari.

---

## Aperçu

<div align="center">
<img src="docs/themes.png" alt="Themes NumGames" width="100%">
</div>

---

## Sans compte en local

Sur le site public, installer un thème ou jouer demande un compte. En local, deux choses
rendent tout accessible sans connexion :

- `src/` **ne contient pas** `website/config.local.js`. Sans ce fichier, le site démarre en
  **backend démo** (comptes stockés en local, voir `src/website/accounts/auth.js`).
- Servi sur `127.0.0.1` / `localhost`, il **connecte tout seul** un compte dev déjà validé
  (`devLogin`) à la première visite — donc aucun écran de connexion, aucun questionnaire.

**Rien à configurer.** `serve.py` sert simplement le site (bon MIME, en-têtes COOP/COEP
pour le WASM, pas de cache).

---

## Jeux (.nwa)

Les binaires `.nwa` des jeux vivent dans un bucket privé et **ne sont pas** dans le dépôt.
Sans eux, le site se parcourt entièrement (pages, images, thèmes) mais lancer un jeu affiche
« indisponible ». Pour les récupérer, depuis ta machine :

```bash
MNM_EMAIL="toi@exemple.com" MNM_PASSWORD="motdepasse" python3 tools/fetch-games.py
```

Le script lit le catalogue `src/play/nwa/games.json`, télécharge chaque `.nwa`, vérifie
taille + SHA-256 et l'écrit dans `src/db/numgames/files/…`, où le mode démo va le chercher.
Détails : **[src/db/numgames/files/README.md](src/db/numgames/files/README.md)**.

---

## Contenu

```
MyNumGames/
├─ serve.py           serveur local hors-ligne (0 dependance)
├─ ARCHITECTURE.md    comment le site et l'installeur fonctionnent
├─ tools/
│  ├─ nwa-deobf/      déobfuscateur .nwa « SmvllNumTool » (intro animée) + moteur
│  └─ fetch-games.py  télécharge les .nwa des jeux dans src/db/numgames/files/
└─ src/               miroir rendu complet de mynumgames.com (hors-ligne)
   ├─ index.html · fr/        accueils EN / FR (pages déjà rendues)
   ├─ website/                installeur (WebUSB/DFU/firmware/nwa-link), comptes,
   │                          leaderboard, catalogue, i18n
   ├─ play/                   lecteur + catalogue de jeux + manifestes .nwa
   ├─ themes/ · apps/ · calculators/   thèmes, apps (maker/video), fiches calculatrices
   ├─ img/ · icons/ · shots/ · visuals/   toutes les images du site
   ├─ vendor/ · fonts/ · solve-assets/    libs, polices, solveur WASM
   └─ db/numgames/files/      emplacement local des .nwa (voir fetch-games.py)
```

Details techniques complets dans **[ARCHITECTURE.md](ARCHITECTURE.md)**.

## Outils

**`tools/nwa-deobf`** — `SmvllNumTool`, un déobfuscateur de `.nwa` avec intro animée
(rose ASCII qui éclot, pétales qui s'envolent, titre dégoulinant) et un menu
simple. Reverse complet d'un ELF ARM relogeable NumWorks.

```bash
cd tools/nwa-deobf
pip install -r requirements.txt
python3 smvllnumtool.py
```

Détails : **[tools/nwa-deobf/README.md](tools/nwa-deobf/README.md)**.

---

<div align="center">

Made by **@smvll** on Discord

</div>
