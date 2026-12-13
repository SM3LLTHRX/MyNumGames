# mynumgames.com — source client extraite + logique de l'installeur

Miroir du **code source client** de mynumgames.com (page Thèmes et toute la chaîne
d'installation), récupéré en suivant le graphe d'imports ES-module du site, puis
« beautifié ». Tout est du JS servi publiquement au navigateur. But : comprendre et
reproduire **toute la logique de l'installeur de thèmes + jeux** (y compris le
linking des `.nwa` et les conditions/garde-fous).

> `website/config.local.js` contient l'URL Supabase et la **clé anon publique** de
> *mynumgames* (destinée au navigateur, protégée par RLS côté serveur). C'est leur
> config publique, pas un secret — ne pas la réutiliser dans un vrai déploiement.

---

## 1. Comment la page boote

`/_page/themes.raw.html` est la page `/fr/themes/`. Le gros du HTML est un composant
rendu côté serveur ; l'app cliente est injectée dans un bloc
`<script type="text/x-dc" data-props="…">` (extrait en `/_page/themes-app.js`, ~334 Ko
beautifiés, et ses props en `/_page/themes-app.props.json`). C'est un mini-framework
maison (« dc ») : une grosse classe applicative avec des vues (`home`, `themes`,
`hometheme`, `game`, …), un routeur (`/themes/?theme=<id>`), de l'i18n, les comptes,
le leaderboard, le support, et le **montage de l'installeur de thème**.

Modules chargés dynamiquement par l'app (`import('/website/...')`), selon la vue :

| Domaine | Modules |
|---|---|
| Thèmes (Home) | `home-themes/content.js` (THEMES + textes UI), `home-themes/install.js` (l'installeur), `home-themes/games.json`, `apps.json` |
| Installeur NumWorks | `installer/calculator.js`, `installer/dfu.js`, `installer/firmware.js`, `installer/nwa-link.js`, `installer/apps-area.js`, `installer/storage-plan.js`, `installer/installer.js`, `installer/theme-games.js`, `installer/theme-app-*.js` |
| Autres calculatrices | `installer/ti/*` (TI-83), `installer/casio/*` |
| Comptes / backend | `accounts/auth.js`, `accounts/onboarding*.js`, `accounts/capabilities.js`, `vendor/supabase-js-2.45.4.mjs`, `config.local.js` |
| Catalogue / jeux | `catalog/*`, `play/nwa/games.json`, `site/content/games.fr.mjs` |
| Leaderboard | `leaderboard/*` (+ moteur `engine/numrise-*`) |
| i18n / support / reviews / forms / analytics | `i18n/*`, `support/*`, `reviews/*`, `forms/*`, `analytics/*` |

---

## 2. L'installeur de thème — flux de bout en bout

Fichier pivot : **`website/home-themes/install.js`** → `mountThemeInstall(el, opts)`.
`opts = { theme, lang, dev, requireAccount, token, fetchGame, icons, track }`.

1. **UI** : construit trois sections — choix des jeux (depuis `games.json`), apps/éditeurs
   de thème (`theme-app-catalog.js`), et l'install. Deux modes : `install` (thème neuf)
   et `add` (ajouter des jeux à un thème déjà posé — verrouillé tant que
   `PUBLIC_THEME_APPEND = false`).
2. **Données chargées au montage** :
   - `/website/home-themes/games.json` — la liste des jeux (id, titre, fichiers par modèle).
   - `/themes/dist/<theme>/manifest.json` (ou `/firmware/home/dist/<theme>/` en mode `dev`)
     — le **manifest du thème** : par modèle (`n0110/n0115/n0120`) et par slot (`A`/`B`),
     les éléments à écrire (adresse, longueur, sha256, fichier) + la zone d'apps.
   - `/website/home-themes/apps.json` — les apps de thème disponibles.
3. **Clic « Installer »** → `start()` :
   - garde `busy`, exige un compte (`requireAccount`) sauf mode `dev`,
   - vérifie `navigator.usb` (sinon message « pas de WebUSB »),
   - `connect()`.
4. **`connect()`** :
   - importe `calculator.js` + `firmware.js`, se connecte (`Calculator.reconnect()`
     puis `Calculator.request()` → WebUSB), lit `info` (modèle, version epsilon, slots).
   - `fw.planFirmware(info, manifest)` → calcule `ok` + `reasons` + `warnings` (voir §4).
   - si pas `ok` → affiche la raison et s'arrête.
   - sinon : `fetchPart` (télécharge les parties du thème via le Worker-gate avec le
     token du compte), `linker = import('nwa-link.js')`, `gameFiles(model)` (télécharge +
     **vérifie taille & sha256** de chaque jeu), puis
     `installer.prepare(manifest, fetchPart, { games, linker })` → `summary`.
5. **Confirmation** : cases à cocher (`agree`, et `version-ok` si version non testée) →
   `install()` → `installer.installPrepared(summary, { onProgress })` → écrit en flash
   via DFU, barre de progression, puis `done`. Analytics : `theme_install_click/ok/fail`.

---

## 3. Le linking des `.nwa` — `installer/nwa-link.js`

Réimplémentation navigateur de **`nwlink nwa-bin`** (pas de GNU ld). Prend un `.nwa`
(objet ELF ARM **relocatable**) et produit le binaire plat à une adresse flash donnée,
**octet-pour-octet identique** à la sortie de nwlink 1.0.0.

- `nwaInfo(nwa)` → `{ name, apiLevel, needsExternalData }` (lit `.rodata.eadk_app_name`
  et `.rodata.eadk_api_level`).
- `linkNwa(nwa, { flashStart, flashLength, ramStart, ramLength, trampolineStart,
  externalData?, appName?, launcherHook? })` → `Uint8Array` (binaire lié).
- `linkNwaDetailed(...)` → en plus `{ entry, appEnd, externalDataStart, flashUsed, ramUsed }`.

**Layout du script de lien reproduit** (en-tête `.eadk_app_info` de 32 octets) :
```
FLASH : .eadk_app_info (8 mots) | .rodata.eadk_app_name | .rodata.eadk_app_icon
        | .text(.*) | .rodata(.*) [_eadk_app_end] | .ARM.exidx | image .data
RAM   : .data | .bss | heap jusqu'à la fin de la RAM
```
Mots d'en-tête : `0xDEC0BEBA`, api level, offset du nom, taille icône, offset icône,
offset d'entrée (`_start`, bit Thumb enlevé), offset de fin d'app, `0xDEC0BEBA`.
Un **RUNTIME** est lié en premier (`_start` : copie `.data`, efface `.bss`, saute à
`main` ; stubs `eadk_*` en SVC vers le firmware ; `eadk_display_draw_string` via la
table trampoline userland ; stubs syscall newlib). `--allow-multiple-definition` →
ses définitions gagnent sur celles de l'app.

Le module contient un **parseur ELF complet** (`parseElf`, `findSection`, `prepare`
= résolution des relocations R_ARM_*, `resolve/kept/owner`), symétrique du
déobfuscateur `nwa-deobfuscator/` de ce repo.

---

## 4. Toutes les conditions / garde-fous

### `firmware.js` → `planFirmware(info, manifest)`
Avertissements :
- `untested-version` — version epsilon jamais testée avec ce thème (install possible mais case en plus).

Raisons de refus (`reasons`, bloquent si non vide) :
- `unsupported-model` — pas de build Home pour ce modèle.
- `unknown-slot` — la calto n'a pas dit depuis quel slot elle tourne.
- `bad-version` — version epsilon inattendue (`validVersion`).
- `wrong-slot` — le build n'a pas d'image pour le slot **libre** de cette calto.
- `bad-manifest` — un élément à écrire sort de la zone userland du slot, n'est pas
  aligné sur 64 Kio, chevauche un autre, ou empiète sur la zone d'apps ; ou pas
  d'unique image `userland` ; ou zone d'apps invalide.
- `not-official` — la carte flash USB n'offre pas chaque secteur en **effaçable +
  inscriptible** de 64 Kio ⇒ ce n'est pas le logiciel officiel qui tourne, ou il ne
  laisse pas écrire le slot libre (→ bouton Reset, attendre l'officiel, rebrancher).

### Slots et zones (`firmware.js`, `calculator.js`, `apps-area.js`)
- Deux slots : A `0x90000000`, B `0x90400000`, taille `0x400000` (4 Mio).
- `KERNEL_SIZE = 0x10000` : les premiers 64 Kio de chaque slot (kernel) ne sont **jamais**
  écrits. Zone inscriptible = `[base + 64 Kio, fin du slot)`.
- On n'écrit **que** le slot **inactif** (l'officiel reste dans l'autre). `#guard()`
  refuse toute écriture hors de cette plage (`out-of-range`).
- Le kernel du slot courant ne démarre qu'un userland dont l'en-tête porte **sa propre
  version** → l'image est tamponnée avec la version lue sur la calto (`stampVersion`).
- `SECTOR = 0x10000` (64 Kio), `APP_MAGIC = 0xDEC0BEBA`, en-tête d'app = 32 octets.
- **Les jeux entrent avec le thème** : une fois le thème lancé, le kernel officiel ne
  laisse plus écrire que la zone d'apps de l'officiel. Donc les jeux sont liés pour la
  zone d'apps du thème (lue dans l'en-tête userland de l'image) et écrits *avant* que
  le thème démarre, via `#gamesView()` (qui revérifie que l'image décrit bien la même
  zone que son manifest, sinon `bad-image`).

### `dfu.js` — protocole
- WebUSB DfuSe (USB DFU 1.1 + extensions ST : set address `0x21`, erase `0x41`).
- NumWorks : VID `0x0483`, PID `0xA291` (`USB_FILTER`).
- Bloc de transfert `BLOCK = 2048` (adresse = `(wValue - 2) * 2048 + pointer`).
- `parseMemoryMap`, `eraseSector`, `download`, `upload`, machine d'états DFU.

### `calculator.js` — détection
- Modèle par `bcdDevice` : `0x0110→n0110`, `0x0115→n0115`, `0x0120→n0120`.
- `SlotInfo` en RAM (`0x20000000`, n0120 `0x24000000`), magies : SlotInfo `0xEFEEDBBA`,
  kernel `0xDEC00DF0`, userland `0xDEC0EDFE`. Lit la version epsilon + le slot courant.

### `install.js` — conditions UI
- `requireAccount` obligatoire hors mode `dev` ; téléchargements jeux **vérifiés**
  (taille + sha256) sinon `bad-file`/`bad-download`.
- `fileFor(game)` choisit le fichier selon le modèle (fallback n0115/n0110/n0120).
- Estimation de place : `alignUp(taille)` par fichier, comparée à la zone d'apps ;
  `storageOver`/`storageFree`, incompatibilités (modèle, variante lite).
- `PUBLIC_THEME_APPEND = false` → le mode « ajouter des jeux » est désactivé publiquement.
- `warnNoGames` si on installe un thème sans aucun jeu choisi.

---

## 5. Données
- `website/home-themes/content.js` — `THEMES` (les ~29 thèmes : id, noms FR/EN, descriptions) + `UI` (tous les textes de l'installeur, FR/EN).
- `website/home-themes/games.json` — jeux installables avec le thème (fichiers par modèle, sha256, taille).
- `play/nwa/games.json` — catalogue complet des jeux `.nwa` (chemins, sha256, octets).
- `/themes/dist/<theme>/manifest.json` — **non inclus** (généré par thème côté serveur, derrière le gate du compte). Le format est décrit par `planFirmware`.

## 6. Autres calculatrices
- `installer/ti/*` — installeur TI-83 Premium CE (protocole, transport, format, catalogue).
- `installer/casio/*` — installeur Casio (drive USB, format).
