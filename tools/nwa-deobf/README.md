# SmvllNumTool — déobfuscateur de .nwa

Un outil de reverse pour les applications NumWorks `.nwa`, avec une intro animée :
une rose éclot en ASCII, ses pétales s'envolent, puis le titre apparaît en dégoulinant
(couleurs et symboles repris de la rose). Une petite mélodie douce joue à l'ouverture.

```bash
cd tools/nwa-deobf
pip install -r requirements.txt
python3 smvllnumtool.py
```

## Menu

- **[1] Déobfusquer un .nwa** — demande le chemin du fichier, puis déroule une animation
  (pétales qui tournent + étapes) pendant le reverse. Le résultat est écrit dans un
  **sous-dossier au nom de l'app**, à l'intérieur du dossier de sortie.
- **[2] Dossier de sortie** — choisit où atterrissent les résultats (défaut : `./deobf-out`).
  Chaque déobf y crée `./<dossier>/<nom_app>/`.
- **[3] Crédits**

## Ce que ça produit

Pour `jeu.nwa` → `deobf-out/jeu/jeu_deobf/` (+ un `.zip`) :

```
REPORT.md            résumé + comment lire le reste
elf/                 header, sections, symboles, relocations
recovered/           tables reconstruites (C valide), exactes bit pour bit
strings/ dwarf/      chaînes et infos de debug
disasm/ callgraph/   désassemblage ARM/Thumb annoté + graphe d'appels
```

Un `.nwa` est un ELF ARM **relogeable** : le « chiffrement » apparent n'en est pas
(renommage LTO + tables aplaties). `SmvllNumTool` relit les relocations et reconstruit tout.


## Rendu

Le tool détecte si ton terminal supporte les **images** (kitty, iTerm2/WezTerm, ou sixel) :

- **Oui** → l'intro (rose 3D + titre + menu) s'affiche en **vrais pixels avec glow**, identique à la vidéo.
- **Non** → repli automatique en **ASCII** (couleurs rose), car un terminal texte ne peut pas afficher de pixels.

Options : `python3 smvllnumtool.py --no-image` (force l'ASCII) · `--skip-intro` (va direct au menu) · `--no-color`.
Terminaux qui gèrent les images : kitty, WezTerm, iTerm2, foot, contour, mlterm (sixel).

## Options

```
python3 smvllnumtool.py --skip-intro     # va direct au menu
python3 smvllnumtool.py --no-color       # sans couleurs
```

Dépendances : `pyelftools` (requis), `capstone` (désassemblage ; sinon repli objdump).
Audio : `winsound` sur Windows, sinon `afplay`/`aplay`/`paplay`/`ffplay` si présent
(sans quoi l'intro reste silencieuse).

---

Made by **@smvll** on Discord.
