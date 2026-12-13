# Binaires des jeux (.nwa)

En mode démo (site servi en local, sans compte), le lecteur de jeux va chercher le
binaire d'un jeu **ici** :

```
src/db/numgames/files/games/<id>/<version>/<id>.nwa
```

(le chemin exact de chaque jeu est la clé `key` dans `src/play/nwa/games.json`.)

Ces `.nwa` vivent dans un bucket privé (Supabase `numgames-builds`) : ils ne sont pas
versionnés dans le dépôt. **Sans eux, le site se parcourt entièrement — toutes les pages,
images, thèmes — mais lancer un jeu affiche « indisponible ».** Dépose un `.nwa` au bon
chemin et il se lance immédiatement, hors-ligne.

## Les récupérer

Depuis ta machine (pas depuis le conteneur cloud, où l'hôte Supabase est bloqué) :

```bash
# option simple : email + mot de passe Num Games (token récupéré automatiquement)
MNM_EMAIL="toi@exemple.com" MNM_PASSWORD="motdepasse" python3 tools/fetch-games.py

# ne prendre que certains jeux
MNM_EMAIL=… MNM_PASSWORD=… python3 tools/fetch-games.py --only g2048,snake,tetris

# juste lister le catalogue
python3 tools/fetch-games.py --list
```

Le script vérifie taille + SHA-256 de chaque fichier et les écrit au bon endroit.
