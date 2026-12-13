// What the "Other calculators" page says, in English and French (French uses "tu", like the rest of the site).
// Facts come from other-calcs/dist/README.md (install steps, keys) and other-calcs/README.md (the games).
// File names, sizes and test status are NOT here: they come from other-calcs/dist/manifest.json at run time.

export const IMG = 'img/';

// The three calculators. `id` is the folder name in other-calcs/ and the `model` in the manifest.
export const CALCS = [
  {
    id: 'graph90e', ext: 'g3a', family: 'casio', color: true, screen: [396, 224],
    img: 'graph90e.png', imgSize: [199, 414], name: 'Casio Graph 90+E', short: 'Graph 90+E',
    en: { aka: 'also sold as fx-CG50', screenLabel: 'Colour screen', look: 'Look for "GRAPH 90+E" above the screen, top right.' },
    fr: { aka: 'vendue aussi sous le nom fx-CG50', screenLabel: 'Écran couleur', look: 'Cherche « GRAPH 90+E » au-dessus de l’écran, en haut à droite.' },
  },
  {
    id: 'graph35e2', ext: 'g1a', family: 'casio', color: false, screen: [128, 64],
    img: 'graph35e2.png', imgSize: [220, 447], name: 'Casio Graph 35+E II', short: 'Graph 35+E II',
    en: { aka: 'blue and white frame', screenLabel: 'Black and white screen', look: 'Look for "GRAPH 35+E II" above the screen, top right.' },
    fr: { aka: 'contour bleu et blanc', screenLabel: 'Écran noir et blanc', look: 'Cherche « GRAPH 35+E II » au-dessus de l’écran, en haut à droite.' },
  },
  {
    id: 'ti83pce', ext: 'b83', family: 'ti', color: true, screen: [320, 240],
    img: 'ti83pce.png', imgSize: [149, 338], name: 'TI-83 Premium CE', short: 'TI-83 Premium CE',
    en: { aka: 'also works on the TI-84 Plus CE', screenLabel: 'Colour screen', look: 'Look for "TI-83 Premium CE" at the top, above the screen.' },
    fr: { aka: 'marche aussi sur la TI-84 Plus CE', screenLabel: 'Écran couleur', look: 'Cherche « TI-83 Premium CE » tout en haut, au-dessus de l’écran.' },
  },
];

export const GAMES = [
  {
    id: 'numrush', name: 'NumRush',
    en: { tag: 'One-button runner, 8 levels', desc: 'Hold to jump, tap to swap floor and ceiling. Portals turn you into a ship or a ball. 8 levels with secret coins, and a practice mode with checkpoints.' },
    fr: { tag: 'Course à un bouton, 8 niveaux', desc: 'Maintiens pour sauter, appuie pour passer du sol au plafond. Les portails te changent en vaisseau ou en balle. 8 niveaux avec des pièces secrètes, et un mode entraînement avec points de contrôle.' },
  },
  {
    id: 'numsnake', name: 'NumSnake',
    en: { tag: 'The snake game, 3 speeds', desc: 'Eat, grow, don’t bite your tail. Pick the speed on the title screen and grab the bonus stars for extra points.' },
    fr: { tag: 'Le jeu du serpent, 3 vitesses', desc: 'Mange, grandis, ne te mords pas la queue. Choisis la vitesse sur l’écran titre et attrape les étoiles bonus pour gagner des points en plus.' },
  },
  {
    id: 'nummerge', name: 'NumMerge',
    en: { tag: 'Slide and merge up to 2048', desc: 'Slide every tile with the arrows and merge matching numbers. Quit with EXIT and your game is kept: Continue brings it back.' },
    fr: { tag: 'Fais glisser et fusionne jusqu’à 2048', desc: 'Fais glisser toutes les tuiles avec les flèches et fusionne les nombres identiques. Quitte avec EXIT : ta partie est gardée, « Continue » la reprend.' },
  },
  {
    id: 'nummines', name: 'NumMines',
    en: { tag: 'Minesweeper, 3 board sizes', desc: 'Boards of 9×9, 16×16 or 30×16. Your first cell is never a mine, and your best times are saved.' },
    fr: { tag: 'Démineur, 3 tailles de grille', desc: 'Des grilles de 9×9, 16×16 ou 30×16. Ta première case n’est jamais une mine, et tes meilleurs temps sont enregistrés.' },
  },
  {
    id: 'numbreak', name: 'NumBreak',
    en: { tag: 'Brick breaker, 10 levels', desc: 'Bounce the ball and clear every brick. Three kinds of bricks plus steel, and power-ups: wider paddle, slower ball, one more ball.' },
    fr: { tag: 'Casse-briques, 10 niveaux', desc: 'Fais rebondir la balle et casse toutes les briques. Trois sortes de briques plus l’acier, et des bonus : raquette plus large, balle plus lente, une balle de plus.' },
  },
];

// Keys differ by brand. Each action lists the key(s) that do it (shown as "A or B").
export const KEYS = {
  casio: { confirm: ['SHIFT', 'EXE'], second: ['ALPHA'], pause: ['OPTN'], back: ['DEL'], quit: ['EXIT'] },
  ti: { confirm: ['2nde', 'entrer'], second: ['alpha'], pause: ['mode'], back: ['suppr'], quit: ['annul'] },
};

// Install steps. `{ext}` and `{file}` are filled in by the page.
export const STEPS = {
  casio: {
    en: [
      { t: 'Plug it in', d: 'Connect the calculator to your computer with its USB cable.' },
      { t: 'Choose USB Flash', d: 'On the calculator, press F1 (USB Flash) when it asks. It shows up on your computer like a USB stick.' },
      { t: 'Copy the game', d: 'Drag the .{ext} file onto the calculator’s drive, at the top level, not inside a folder.' },
      { t: 'Eject and play', d: 'Eject the drive on the computer, unplug the cable, then press MENU. The game is in the main menu.' },
    ],
    fr: [
      { t: 'Branche-la', d: 'Relie la calculatrice à l’ordinateur avec son câble USB.' },
      { t: 'Choisis Clé USB', d: 'Sur la calculatrice, appuie sur F1 (Clé USB) quand elle le demande. Elle apparaît sur l’ordinateur comme une clé USB.' },
      { t: 'Copie le jeu', d: 'Glisse le fichier .{ext} sur le lecteur de la calculatrice, à la racine, pas dans un dossier.' },
      { t: 'Éjecte et joue', d: 'Éjecte le lecteur sur l’ordinateur, débranche le câble, puis appuie sur MENU. Le jeu est dans le menu principal.' },
    ],
  },
  ti: {
    en: [
      { t: 'Get TI Connect CE', d: 'It’s TI’s free app for the computer (education.ti.com). Install it once.' },
      { t: 'Plug it in', d: 'Connect the calculator with its USB cable and open TI Connect CE.' },
      { t: 'Send the game', d: 'Drag the .{ext} file onto the calculator in TI Connect CE. It sends the game and the libraries it needs in one go.' },
      { t: 'Run it', d: 'Which way depends on your calculator’s OS version, see the box below.' },
    ],
    fr: [
      { t: 'Installe TI Connect CE', d: 'C’est l’appli gratuite de TI pour l’ordinateur (education.ti.com). À installer une seule fois.' },
      { t: 'Branche-la', d: 'Relie la calculatrice avec son câble USB et ouvre TI Connect CE.' },
      { t: 'Envoie le jeu', d: 'Glisse le fichier .{ext} sur la calculatrice dans TI Connect CE. Il envoie le jeu et les bibliothèques dont il a besoin d’un coup.' },
      { t: 'Lance-le', d: 'La méthode dépend de la version d’OS de ta calculatrice, voir l’encadré ci-dessous.' },
    ],
  },
};

export const TI_OS = {
  en: {
    title: 'Which OS do you have?',
    check: 'Press 2nde then +, then choose About: it shows the OS version.',
    old: { t: 'OS 5.4 or older', d: 'Press 2nde 0 (catalog), choose Asm(, then prgm and the game, then entrer.' },
    news: { t: 'OS 5.5 or newer', d: 'TI blocks these programs. They run after installing arTIfiCE, usually with the Cesium shell, which then lists your games.', link: 'Get arTIfiCE' },
  },
  fr: {
    title: 'Quel OS as-tu ?',
    check: 'Appuie sur 2nde puis +, puis choisis À propos : la version de l’OS s’affiche.',
    old: { t: 'OS 5.4 ou plus ancien', d: 'Appuie sur 2nde 0 (catalogue), choisis Asm(, puis prgm et le jeu, puis entrer.' },
    news: { t: 'OS 5.5 ou plus récent', d: 'TI bloque ces programmes. Ils marchent après avoir installé arTIfiCE, en général avec le shell Cesium, qui affiche alors tes jeux.', link: 'Obtenir arTIfiCE' },
  },
};

export const ARTIFICE_URL = 'https://yvantt.github.io/arTIfiCE/';

export const UI = {
  en: {
    title: 'Num Games for Casio and TI calculators',
    description: 'Free games for the Casio Graph 90+E, Casio Graph 35+E II and TI-83 Premium CE: NumRush, NumSnake, NumMerge, NumMines and NumBreak. Download the file and copy it to your calculator.',
    skip: 'Skip to the games', or: 'or',
    navGames: 'Games', navCalc: 'My calculator', navOther: 'Other calculators', navHelp: 'Help',
    searchLabel: 'Search games', login: 'Log in',
    langLabel: 'Language', themeToDark: 'Switch to dark theme', themeToLight: 'Switch to light theme',
    chip: 'Also for Casio and TI',
    h1a: 'Not a NumWorks?', h1b: 'Play anyway.',
    lead: 'Five free games for the Casio Graph 90+E, Casio Graph 35+E II and TI-83 Premium CE. Pick your calculator, download, copy it over.',
    points: ['Free', 'One file per game', 'Scores saved on the calculator'],
    pickStep: '1', pickTitle: 'Which calculator do you have?',
    pickHint: 'Tap the one that looks like yours.',
    choose: 'This is mine', chosen: 'Your calculator',
    notSure: 'Not sure which one you have?',
    notSureBody: 'The name is printed above the screen. If it says NumWorks, you want the NumWorks games.',
    toNumworks: 'See the NumWorks games',
    gamesStep: '2', gamesTitle: 'Pick a game',
    gamesTitleFor: (c) => `Games for your ${c}`,
    gamesLead: 'The same five games on all three calculators, each one drawn for its own screen and keys.',
    gamesLeadFor: (c, ext) => `Each file is a .${ext} you copy to your ${c}.`,
    change: 'Change calculator',
    pickFirst: 'Pick your calculator first',
    download: 'Download',
    downloadAll: (n) => `Download all ${n}`,
    downloadAllNote: 'Your browser may ask to allow several downloads.',
    acctNote: 'Downloads need a free Num Games account.',
    acctNoteSignup: 'Create one',
    acctNoteLogin: 'Log in',
    gateTitle: 'Create a free account to download',
    gateBody: 'The games are free, but you need a Num Games account to download them. It takes about a minute.',
    gateSignup: 'Create an account',
    gateLogin: 'I already have an account',
    gateSurveyTitle: 'Finish your account to download',
    gateSurveyBody: 'Confirm your email and finish creating your account to download games.',
    gateSurvey: 'Finish my account',
    gateExpiredTitle: 'Log in again to download',
    gateExpiredBody: 'Your session ended. Log in again and you can carry on.',
    gateCancel: 'Not now',
    downloading: 'Downloading…',
    downloadError: 'Couldn’t download that file. Check your connection and try again.',
    nextShot: 'Next screenshot',
    shotAlt: (g, c, n) => `${g} on the ${c}, screenshot ${n}`,
    sizeKB: (k) => `${k} KB`,
    status: {
      device: 'Tested on a real calculator',
      emulator: 'Tested in an emulator',
      untested: 'Simulator-tested',
    },
    betaTitle: 'Early version',
    betaBody: 'These games run perfectly in our simulator but haven’t been tried on real calculators yet. If one doesn’t work, tell us which game and which calculator.',
    betaLink: 'Tell us on the Help page',
    installStep: '3', installTitle: 'Put it on your calculator',
    installTitleFor: (c) => `Put it on your ${c}`,
    installPick: 'Pick your calculator above and the steps for it show up here.',
    needs: 'You need',
    needsCasio: 'A computer, the calculator’s USB cable, and your game file.',
    needsTi: 'A computer, the calculator’s USB cable, TI Connect CE and your game file.',
    mobile: 'A calculator plugs into a computer, not a phone. Open this page on your computer to install.',
    copyLink: 'Copy the link', copied: 'Link copied',
    keysTitle: 'Keys', keysLead: (c) => `On your ${c}:`,
    keyRows: [['confirm', 'Confirm, jump, launch'], ['second', 'Second action (flag a mine, practice mode)'], ['pause', 'Pause'], ['back', 'Back, in menus'], ['quit', 'Quit (saves first)']],
    saveNote: 'Your best scores are saved on the calculator. NumMerge also keeps a game in progress when you quit.',
    faqTitle: 'Questions',
    faq: [
      ['Will it erase anything on my calculator?', 'No. Installing only adds the game (and, on the TI, the libraries it needs). Your other programs and data are left alone. To remove a game, delete its file from the calculator’s memory.'],
      ['Are these the NumWorks games?', 'No. They are written from scratch for these calculators’ screens and keys, so the games are different from the NumWorks ones.'],
      ['Where are my scores kept?', 'On the calculator itself, next to the game.'],
      ['Something doesn’t work. What now?', 'Tell us the game and the calculator on the Help page. These are early versions, so your report helps.'],
    ],
    footNumworks: 'Got a NumWorks instead?', footNumworksLink: 'NumWorks games',
    loadError: 'Couldn’t load the file list. You can still get the games from the download folder.',
    loadErrorLink: 'Open the download folder',
    licences: 'Licences',
    footContact: 'Questions, partnerships, press:',
  },
  fr: {
    title: 'Num Games pour calculatrices Casio et TI',
    description: 'Jeux gratuits pour Casio Graph 90+E, Casio Graph 35+E II et TI-83 Premium CE : NumRush, NumSnake, NumMerge, NumMines et NumBreak. Télécharge le fichier et copie-le sur ta calculatrice.',
    skip: 'Aller aux jeux', or: 'ou',
    navGames: 'Jeux', navCalc: 'Ma calculatrice', navOther: 'Autres calculatrices', navHelp: 'Aide',
    searchLabel: 'Rechercher des jeux', login: 'Se connecter',
    langLabel: 'Langue', themeToDark: 'Passer au thème sombre', themeToLight: 'Passer au thème clair',
    chip: 'Aussi pour Casio et TI',
    h1a: 'Pas une NumWorks ?', h1b: 'Joue quand même.',
    lead: 'Cinq jeux gratuits pour la Casio Graph 90+E, la Casio Graph 35+E II et la TI-83 Premium CE. Choisis ta calculatrice, télécharge, copie.',
    points: ['Gratuit', 'Un fichier par jeu', 'Scores enregistrés sur la calculatrice'],
    pickStep: '1', pickTitle: 'Quelle calculatrice as-tu ?',
    pickHint: 'Touche celle qui ressemble à la tienne.',
    choose: 'C’est la mienne', chosen: 'Ta calculatrice',
    notSure: 'Tu ne sais pas laquelle tu as ?',
    notSureBody: 'Le nom est écrit au-dessus de l’écran. Si c’est écrit NumWorks, ce sont les jeux NumWorks qu’il te faut.',
    toNumworks: 'Voir les jeux NumWorks',
    gamesStep: '2', gamesTitle: 'Choisis un jeu',
    gamesTitleFor: (c) => `Les jeux pour ta ${c}`,
    gamesLead: 'Les mêmes cinq jeux sur les trois calculatrices, chacun dessiné pour son écran et ses touches.',
    gamesLeadFor: (c, ext) => `Chaque fichier est un .${ext} à copier sur ta ${c}.`,
    change: 'Changer de calculatrice',
    pickFirst: 'Choisis d’abord ta calculatrice',
    download: 'Télécharger',
    downloadAll: (n) => `Tout télécharger (${n})`,
    downloadAllNote: 'Ton navigateur peut demander d’autoriser plusieurs téléchargements.',
    acctNote: 'Pour télécharger, il faut un compte Num Games gratuit.',
    acctNoteSignup: 'Crée-en un',
    acctNoteLogin: 'Connecte-toi',
    gateTitle: 'Crée un compte gratuit pour télécharger',
    gateBody: 'Les jeux sont gratuits, mais il faut un compte Num Games pour les télécharger. Ça prend environ une minute.',
    gateSignup: 'Créer un compte',
    gateLogin: 'J’ai déjà un compte',
    gateSurveyTitle: 'Termine ton compte pour télécharger',
    gateSurveyBody: 'Confirme ton e-mail et termine la création de ton compte pour télécharger des jeux.',
    gateSurvey: 'Terminer mon compte',
    gateExpiredTitle: 'Reconnecte-toi pour télécharger',
    gateExpiredBody: 'Ta session est terminée. Reconnecte-toi et tu pourras continuer.',
    gateCancel: 'Pas maintenant',
    downloading: 'Téléchargement…',
    downloadError: 'Impossible de télécharger ce fichier. Vérifie ta connexion et réessaie.',
    nextShot: 'Capture suivante',
    shotAlt: (g, c, n) => `${g} sur la ${c}, capture ${n}`,
    sizeKB: (k) => `${k} Ko`,
    status: {
      device: 'Testé sur une vraie calculatrice',
      emulator: 'Testé sur émulateur',
      untested: 'Testé sur simulateur',
    },
    betaTitle: 'Version de départ',
    betaBody: 'Ces jeux tournent parfaitement dans notre simulateur mais n’ont pas encore été essayés sur de vraies calculatrices. Si l’un ne marche pas, dis-nous quel jeu et quelle calculatrice.',
    betaLink: 'Dis-le-nous sur la page Aide',
    installStep: '3', installTitle: 'Mets-le sur ta calculatrice',
    installTitleFor: (c) => `Mets-le sur ta ${c}`,
    installPick: 'Choisis ta calculatrice plus haut et les étapes pour elle s’affichent ici.',
    needs: 'Il te faut',
    needsCasio: 'Un ordinateur, le câble USB de la calculatrice et ton fichier de jeu.',
    needsTi: 'Un ordinateur, le câble USB de la calculatrice, TI Connect CE et ton fichier de jeu.',
    mobile: 'Une calculatrice se branche à un ordinateur, pas à un téléphone. Ouvre cette page sur ton ordinateur pour installer.',
    copyLink: 'Copier le lien', copied: 'Lien copié',
    keysTitle: 'Touches', keysLead: (c) => `Sur ta ${c} :`,
    keyRows: [['confirm', 'Valider, sauter, lancer'], ['second', 'Seconde action (poser un drapeau, mode entraînement)'], ['pause', 'Pause'], ['back', 'Retour, dans les menus'], ['quit', 'Quitter (sauvegarde d’abord)']],
    saveNote: 'Tes meilleurs scores sont enregistrés sur la calculatrice. NumMerge garde aussi une partie en cours quand tu quittes.',
    faqTitle: 'Questions',
    faq: [
      ['Est-ce que ça efface quelque chose sur ma calculatrice ?', 'Non. L’installation ajoute seulement le jeu (et, sur la TI, les bibliothèques dont il a besoin). Tes autres programmes et données ne bougent pas. Pour retirer un jeu, supprime son fichier dans la mémoire de la calculatrice.'],
      ['Ce sont les jeux NumWorks ?', 'Non. Ils sont écrits de zéro pour les écrans et les touches de ces calculatrices : ce ne sont pas les mêmes jeux que sur NumWorks.'],
      ['Où sont gardés mes scores ?', 'Sur la calculatrice elle-même, à côté du jeu.'],
      ['Quelque chose ne marche pas. Que faire ?', 'Dis-nous le jeu et la calculatrice sur la page Aide. Ce sont des versions de départ : ton signalement nous aide.'],
    ],
    footNumworks: 'Tu as une NumWorks ?', footNumworksLink: 'Les jeux NumWorks',
    loadError: 'Impossible de charger la liste des fichiers. Tu peux quand même récupérer les jeux dans le dossier de téléchargement.',
    loadErrorLink: 'Ouvrir le dossier de téléchargement',
    licences: 'Licences',
    footContact: 'Questions, partenariats, presse :',
  },
};

// NumPlay's games for other calculators (other-calcs/numplay/): NumPlay's own release files, by Mason Chen, not tested
// on a real calculator by us. One guide per NumPlay platform; `kind` in the manifest names it. Facts come from NumPlay's
// docs/calculators/*.md and the README.txt in each of its release zips (v1.24.19). Keys are NumPlay's, not our games'.
export const NUMPLAY_GUIDES = {
  ti84ce: {
    ext: 'b83', models: ['ti84pce', 'ti84pcepython', 'ti83pce'], family: 'ti',
    en: {
      name: 'TI-84 Plus CE and TI-83 Premium CE',
      steps: [
        { t: 'Get TI Connect CE', d: 'It’s TI’s free app for the computer (education.ti.com). Install it once.' },
        { t: 'Plug it in', d: 'Connect the calculator with its USB cable and open TI Connect CE.' },
        { t: 'Send the game', d: 'Drag the .b83 file onto the calculator in TI Connect CE. It sends the game, its pictures and the CE libraries it needs in one go.' },
        { t: 'Run it', d: 'On OS 5.4 or older: press prgm, pick the game and press enter twice. On OS 5.5 and newer TI blocks these programs: start them from arTIfiCE.' },
      ],
      notes: ['Balatro and Five Nights at Freddy’s need most of the RAM free. If one doesn’t start, archive your other programs.'],
      keys: [['Move', 'arrows'], ['OK', '2nd'], ['EXE', 'enter'], ['Back', 'clear'], ['Save and quit', 'mode'], ['Delete', 'del'], ['Shift', 'y=']],
      link: { t: 'Get arTIfiCE', url: 'https://yvantt.github.io/arTIfiCE/' },
    },
    fr: {
      name: 'TI-83 Premium CE et TI-84 Plus CE',
      steps: [
        { t: 'Installe TI Connect CE', d: 'C’est l’appli gratuite de TI pour l’ordinateur (education.ti.com). À installer une seule fois.' },
        { t: 'Branche-la', d: 'Relie la calculatrice avec son câble USB et ouvre TI Connect CE.' },
        { t: 'Envoie le jeu', d: 'Glisse le fichier .b83 sur la calculatrice dans TI Connect CE. Il envoie le jeu, ses images et les bibliothèques CE dont il a besoin d’un coup.' },
        { t: 'Lance-le', d: 'Avec l’OS 5.4 ou plus ancien : appuie sur prgm, choisis le jeu et appuie deux fois sur entrer. Avec l’OS 5.5 ou plus récent, TI bloque ces programmes : lance-les depuis arTIfiCE.' },
      ],
      notes: ['Balatro et Five Nights at Freddy’s ont besoin de presque toute la RAM. Si l’un d’eux ne démarre pas, archive tes autres programmes.'],
      keys: [['Bouger', 'flèches'], ['OK', '2nde'], ['EXE', 'entrer'], ['Retour', 'annul'], ['Sauver et quitter', 'mode'], ['Effacer', 'suppr'], ['Shift', 'f(x)']],
      link: { t: 'Obtenir arTIfiCE', url: 'https://yvantt.github.io/arTIfiCE/' },
    },
  },
  nspire: {
    ext: 'tns', models: ['tinspirecx', 'tinspirecxcas', 'tinspirecx2', 'tinspirecx2cas'], family: 'ti',
    en: {
      name: 'TI-Nspire CX and CX II',
      steps: [
        { t: 'Install Ndless', d: 'The games are Ndless programs. Ndless works only on some OS versions: check yours on ndless.me before you start, and don’t update the OS past the one Ndless supports.' },
        { t: 'Plug it in', d: 'Connect the calculator to the computer and open TI-Nspire Link or the TI-Nspire computer software.' },
        { t: 'Copy the game', d: 'Drag the .tns file into My Documents on the calculator.' },
        { t: 'Play', d: 'Open the game from My Documents. Games save by themselves, and when you leave with home.' },
      ],
      notes: [],
      keys: [['Move', 'arrows (touchpad)'], ['OK', 'enter'], ['EXE', 'return'], ['Back', 'esc'], ['Save and quit', 'home'], ['Delete', 'del'], ['Alpha', 'ctrl']],
      link: { t: 'Get Ndless', url: 'https://ndless.me/' },
    },
    fr: {
      name: 'TI-Nspire CX et CX II',
      steps: [
        { t: 'Installe Ndless', d: 'Les jeux sont des programmes Ndless. Ndless ne marche qu’avec certaines versions de l’OS : vérifie la tienne sur ndless.me avant de commencer, et ne mets pas l’OS à jour au-delà de celle que Ndless prend en charge.' },
        { t: 'Branche-la', d: 'Relie la calculatrice à l’ordinateur et ouvre TI-Nspire Link ou le logiciel TI-Nspire pour ordinateur.' },
        { t: 'Copie le jeu', d: 'Glisse le fichier .tns dans Mes documents sur la calculatrice.' },
        { t: 'Joue', d: 'Ouvre le jeu depuis Mes documents. Les jeux sauvegardent tout seuls, et quand tu quittes avec home.' },
      ],
      notes: [],
      keys: [['Bouger', 'flèches (pavé tactile)'], ['OK', 'enter'], ['EXE', 'return'], ['Retour', 'esc'], ['Sauver et quitter', 'home'], ['Effacer', 'del'], ['Alpha', 'ctrl']],
      link: { t: 'Obtenir Ndless', url: 'https://ndless.me/' },
    },
  },
  'casio-cg': {
    ext: 'g3a', models: ['graph90e', 'fxcg50', 'fxcg10', 'fxcg20'], family: 'casio',
    en: {
      name: 'Casio Graph 90+E, fx-CG50, fx-CG10 and fx-CG20',
      steps: [
        { t: 'Plug it in', d: 'Connect the calculator to your computer with its USB cable.' },
        { t: 'Choose USB Flash', d: 'On the calculator, press F1 (USB Flash) when it asks. It shows up on your computer like a USB stick.' },
        { t: 'Copy the game', d: 'Drag the .g3a file onto the calculator’s drive, at the top level, not inside a folder.' },
        { t: 'Eject and play', d: 'Eject the drive on the computer, unplug the cable, then press MENU. The game is in the main menu.' },
      ],
      notes: ['When a game says EXE, press F1.'],
      keys: [['Move', 'arrows'], ['OK', 'EXE'], ['Back', 'EXIT'], ['Save and quit', 'MENU']],
    },
    fr: {
      name: 'Casio Graph 90+E, fx-CG50, fx-CG10 et fx-CG20',
      steps: [
        { t: 'Branche-la', d: 'Relie la calculatrice à l’ordinateur avec son câble USB.' },
        { t: 'Choisis Clé USB', d: 'Sur la calculatrice, appuie sur F1 (Clé USB) quand elle le demande. Elle apparaît sur l’ordinateur comme une clé USB.' },
        { t: 'Copie le jeu', d: 'Glisse le fichier .g3a sur le lecteur de la calculatrice, à la racine, pas dans un dossier.' },
        { t: 'Éjecte et joue', d: 'Éjecte le lecteur sur l’ordinateur, débranche le câble, puis appuie sur MENU. Le jeu est dans le menu principal.' },
      ],
      notes: ['Quand un jeu dit EXE, appuie sur F1.'],
      keys: [['Bouger', 'flèches'], ['OK', 'EXE'], ['Retour', 'EXIT'], ['Sauver et quitter', 'MENU']],
    },
  },
};

// NumPlay games that have no NumWorks entry here, listed from their other-calculator files alone.
// FNAF World needs 6 MB apps on a NumWorks (a modified firmware), so only its TI-Nspire file is offered.
export const NUMPLAY_ONLY = [
  {
    id: 'fnafworld', name: 'FNAF World', cat: 'Adventure', by: 'Mason Chen (NumPlay)', lic: 'GPL-3.0', shell: '#2A6AC8',
    icon: 'icons/fnafworld.png', shots: ['shots/fnafworld-1.png'], upstream: '53489704b0365e05d29da2d496b07917c4bdda85',
    en: { tag: 'Role-playing game', desc: 'Explore the overworld with a party of eight, fight turn-based battles, recruit challengers and collect chips, bytes and armor.' },
    fr: { tag: 'Jeu de rôle', desc: 'Explore le monde avec une équipe de huit, livre des combats au tour par tour, recrute des challengers et collecte puces, bytes et armures.' },
  },
];
