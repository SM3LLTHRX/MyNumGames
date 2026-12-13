# mynumgames.com — miroir statique complet (vrais fichiers, pas un remake)

Copie fidèle et **fonctionnelle** de mynumgames.com : ce sont leurs vrais
fichiers tels que le serveur les livre au navigateur (pages, modules, runtime,
assets, logique d'install), pas une reconstruction. Toutes les pages FR + EN,
la recherche, le runtime x-dc (React + Babel vendorisés en local), l'aperçu de
jeu, le solveur NumSolve (WASM) et **l'installation de thème hors-ligne pour les
28 thèmes**.

## Lancer

```bash
cd mirror
python3 serve.py          # http://localhost:8777
```

- **Accueil FR** : http://localhost:8777/fr/
- **Accueil EN** : http://localhost:8777/   (l'anglais est à la racine, pas de `/en/`)
- **Thèmes**     : http://localhost:8777/themes/  → clique un thème → `?theme=<id>`

> Sers-le en HTTP (pas `file://`) : les modules ES (`.mjs`) et le WASM exigent
> une vraie origine. `serve.py` force les bons types MIME `.mjs`/`.wasm`.

## Installation de thème — **marche hors-ligne**

Le site a un **mode dev** câblé : quand il est servi en local (`localhost`,
`127.x`, `::1`), l'installeur bascule sur les fichiers du dépôt et **ne demande
aucun compte**. Concrètement :

- `website/home-themes/install.js` lit les images depuis `/firmware/home/dist/<thème>/`
  (chemin dev) **sans token**, au lieu de `/themes/dist/` (prod, gated).
- `mirror/firmware/home/dist` est un lien vers `../../../themes/dist`, qui
  contient les **28 thèmes** : 28 manifests + 336 binaires `.bin`
  (userland + persisting-bytes, par modèle n0110/n0115/n0120 × slot A/B), tous
  vérifiés sha256.
- Le flux complet tourne : choix du thème, sélection du modèle, planification du
  firmware (`firmware.js` : slot A/B, n'écrit que le slot inactif, jamais le
  kernel), relinking des `.nwa` dans le navigateur (`nwa-link.js`, identique à
  `nwlink`), budget de stockage.

Le patch qui active le dev en local : une seule ligne par page
(`dev: !!this.navPreview || /localhost|127\./.test(location.hostname)`), sur
`themes/`, `fr/themes/`, `index.html`, `fr/`, `apps/`, `fr/apps/`.

### Le seul vrai mur : le flash physique (WebUSB)

Écrire sur une **vraie calculatrice** se fait par **WebUSB (DfuSe)** —
`website/installer/dfu.js`. Ça exige :

- un navigateur **desktop Chrome ou Edge** (WebUSB),
- une **vraie NumWorks branchée en USB**, mise en mode DFU.

**iOS/Safari n'a pas WebUSB du tout** : l'écriture finale ne peut pas se faire
depuis un iPhone, quel que soit le miroir. Le miroir fait tout jusqu'à
« branche ta calculatrice » ; l'octet-à-octet USB a besoin du desktop + câble.

## Ce qui marche hors-ligne

- Toutes les pages FR + EN, la navigation, le rendu x-dc.
- **La recherche** (« Rechercher un jeu », filtrage client, sans accents).
- **L'install de thème** pour les 28 thèmes (voir ci-dessus).
- L'aperçu de jeu sur l'accueil, le runtime émulateur NWA (`/play/nwa/*`).
- **NumSolve** : solveur `numsolve.wasm` + données JSON.
- Toute la chaîne d'install (installer/, home-themes/) lisible et exécutable.

## Ce qui a besoin du backend live (hors périmètre d'un miroir statique)

- **Comptes / connexion** : Supabase (`qgtcumhitwheoacozzly.supabase.co`).
- **Jouer aux jeux** : chaque jeu fait tourner son vrai `.nwa`, tiré du **bucket
  privé Supabase `numgames-builds`** via le compte (`play/nwa/gate.mjs`). Ces
  126 binaires ne sont **pas** servis publiquement par mynumgames.com (l'endpoint
  `/db/numgames/files/` est dev-only, 404 en prod) et l'hôte Supabase n'est pas
  joignable depuis l'environnement de build. Pour les rendre jouables hors-ligne
  il faudrait récupérer les `.nwa` via un compte connecté et les déposer sous
  `mirror/db/numgames/files/<key>` (le mode démo du player les lit alors sans
  compte).
- **Classement / contest**, `/api/support` : endpoints Worker.
- **Source du Worker Cloudflare** : côté serveur, jamais livrée au navigateur —
  seul son comportement est observable (et la logique thème/install, elle, est
  côté client, donc présente ici).

## Structure

```
mirror/
├── serve.py                 serveur statique (MIME corrects, suit les symlinks)
├── index.html  fr/  about/ apps/ calculators/ games/ themes/ …   pages EN + FR
├── support.js               runtime x-dc (React/Babel -> /vendor)
├── vendor/react  vendor/babel     React 18.3.1 + @babel/standalone 7.29.0 (local)
├── website/installer/       nwa-link.js, firmware.js, dfu.js, calculator.js, …
├── website/home-themes/     install.js (+ img/ aperçus des 28 thèmes)
├── firmware/home/dist  ->   ../../../themes/dist   (28 manifests + 336 .bin)
├── play/                    aperçu & émulateur de jeu
├── solve-assets/            NumSolve (app.mjs, numsolve.wasm, *.json)
└── fonts/ icons/ shots/ img/ visuals/ sources/
```

Vérifié : **0 requête 404 locale** sur l'accueil (FR/EN), jeux, thèmes, pages
calculatrice, à-propos, NumSolve, et l'install de thème (dash/volt/neon montés
en mode dev, manifests + binaires servis sans compte). Les seules requêtes qui
échouent visent Supabase et `/api/*` — le backend live.
