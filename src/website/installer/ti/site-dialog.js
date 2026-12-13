// SPDX-License-Identifier: GPL-2.0-or-later
import { downloadVersion } from '../../catalog/download.js';
import { installTiGame, supportsTiUsb } from './site-install.js';

const copy = {
  en: {
    title: game => `Install ${game}`, connect: 'Connect calculator', cancel: 'Cancel', close: 'Close', done: 'Done',
    choosing: 'Plug in your calculator and select it in the browser’s USB prompt.',
    checking: 'Checking the game and library files…', progress: (done, total) => `Checking and sending files (${done} of ${total})…`,
    progressLabel: 'USB install progress', installed: 'Game and libraries installed on your calculator.',
    alreadyInstalled: 'The game and libraries are already on your calculator.',
    conflict: 'A different copy of the game or one of its libraries is already on the calculator. Use the manual instructions to review the files.',
    interrupted: 'The transfer stopped. Check the cable and available memory, then try again.',
    stopping: 'Stopping USB installation…', stopped: 'Installation stopped. Start again to check which files arrived.',
    access: 'Couldn’t access the calculator. Check the USB data cable and close TI Connect CE before trying again.',
    selection: 'Plug in and turn on your calculator, then select it in the USB prompt to try again.',
    model: 'Choose a TI-83 Premium CE or TI-84 Plus CE family calculator.',
    failure: 'Couldn’t install the game. Try again or use the manual instructions.',
    launch: 'Your calculator’s OS may need extra setup to open the game.',
    help: 'Manual transfer and launch help', source: 'USB installer source and license',
  },
  fr: {
    title: game => `Installer ${game}`, connect: 'Connecter la calculatrice', cancel: 'Annuler', close: 'Fermer', done: 'Terminé',
    choosing: 'Branche ta calculatrice et sélectionne-la dans la fenêtre USB du navigateur.',
    checking: 'Vérification des fichiers du jeu et des bibliothèques…', progress: (done, total) => `Vérification et envoi des fichiers (${done} sur ${total})…`,
    progressLabel: 'Progression de l’installation USB', installed: 'Le jeu et les bibliothèques sont installés sur ta calculatrice.',
    alreadyInstalled: 'Le jeu et les bibliothèques sont déjà sur ta calculatrice.',
    conflict: 'Une autre version du jeu ou d’une de ses bibliothèques est déjà sur la calculatrice. Consulte les instructions de transfert manuel pour vérifier les fichiers.',
    interrupted: 'Le transfert s’est interrompu. Vérifie le câble et la mémoire disponible, puis réessaie.',
    stopping: 'Arrêt de l’installation USB…', stopped: 'Installation arrêtée. Relance l’installation pour vérifier quels fichiers ont été reçus.',
    access: 'Accès à la calculatrice impossible. Vérifie le câble USB de données et ferme TI Connect CE avant de réessayer.',
    selection: 'Branche et allume ta calculatrice, puis sélectionne-la dans la fenêtre USB pour réessayer.',
    model: 'Choisis une calculatrice de la famille TI-83 Premium CE ou TI-84 Plus CE.',
    failure: 'Impossible d’installer le jeu. Réessaie ou suis les instructions de transfert manuel.',
    launch: 'Le système de ta calculatrice peut nécessiter une configuration pour ouvrir le jeu.',
    help: 'Transfert manuel et aide au lancement', source: 'Code source et licence de l’installation USB',
  },
};

const errors = {
  'picker-cancelled': 'selection',
  'unsupported-model': 'model',
  'unsupported-device': 'model',
  'unsupported-interface': 'access',
  'usb-permission': 'access',
  'usb-access': 'access',
  disconnected: 'access',
  timeout: 'access',
};

export function showTiInstall({ title, manifest, version, getAuth, guide, lang, theme, autoStart }) {
  if (!supportsTiUsb() || !version?.tiUsbGame || document.querySelector('.ti-usb-dialog[open]')) return;
  const T = lang === 'FR' ? copy.fr : copy.en;
  const dialog = document.createElement('dialog');
  dialog.className = 'ti-usb-dialog';
  dialog.dataset.theme = theme;
  dialog.setAttribute('aria-labelledby', 'ti-usb-title');
  dialog.innerHTML = `
    <h2 id="ti-usb-title"></h2>
    <p role="status"></p>
    <progress max="1" value="0" hidden></progress>
    <p class="ti-launch" hidden></p>
    <div class="ti-actions">
      <button type="button" class="ti-connect"></button>
      <button type="button" class="ti-close"></button>
      <a class="ti-help" hidden></a>
      <a class="ti-source" href="/website/installer/ti/README.md" target="_blank" rel="noopener" hidden></a>
    </div>`;
  const select = selector => dialog.querySelector(selector);
  const titleEl = select('h2'), status = select('[role="status"]'), progress = select('progress');
  const launch = select('.ti-launch'), connect = select('.ti-connect'), close = select('.ti-close');
  const help = select('.ti-help'), source = select('.ti-source');
  titleEl.textContent = T.title(title);
  status.textContent = T.choosing;
  progress.setAttribute('aria-label', T.progressLabel);
  connect.textContent = T.connect;
  connect.hidden = autoStart;
  close.textContent = T.close;
  help.href = guide;
  help.textContent = T.help;
  source.textContent = T.source;
  let controller;

  const onPageHide = () => controller?.abort();
  window.addEventListener('pagehide', onPageHide);
  dialog.addEventListener('close', () => {
    window.removeEventListener('pagehide', onPageHide);
    dialog.remove();
  }, { once: true });

  function stopOrClose() {
    if (!controller) { dialog.close(); return; }
    status.textContent = T.stopping;
    close.disabled = true;
    controller.abort();
  }
  dialog.addEventListener('cancel', event => { event.preventDefault(); stopOrClose(); });
  close.addEventListener('click', stopOrClose);

  async function start() {
    if (controller) return;
    controller = new AbortController();
    const { signal } = controller;
    close.textContent = T.cancel;
    if (document.activeElement === connect) close.focus();
    connect.hidden = true;
    let done = false;
    try {
      const result = await installTiGame({
        manifest, game: version.tiUsbGame, signal,
        async fetchBuild(build) {
          if (version.file !== `/other-calcs/dist/${build.file}` || version.sha256 !== build.sha256 || version.bytes !== build.bytes) {
            throw new Error('The selected version does not match the CE release.');
          }
          return downloadVersion(version, await getAuth(), { signal });
        },
        onChecking() { if (!signal.aborted) status.textContent = T.checking; },
        onProgress({ completed, total }) {
          if (signal.aborted) return;
          progress.hidden = false;
          progress.max = total;
          progress.value = completed;
          const text = T.progress(completed, total);
          if (status.textContent !== text) status.textContent = text;
        },
      });
      status.textContent = T[result.status];
      done = result.status === 'installed' || result.status === 'alreadyInstalled';
      if (done && result.launch !== 'native') {
        launch.textContent = T.launch;
        launch.hidden = false;
      }
    } catch (error) {
      status.textContent = T[signal.aborted ? 'stopped' : errors[error.code] || 'failure'];
    } finally {
      controller = null;
      progress.hidden = true;
      help.hidden = false;
      source.hidden = false;
      close.textContent = done ? T.done : T.close;
      if (close.disabled) { close.disabled = false; close.focus(); }
    }
  }

  connect.addEventListener('click', start);
  document.body.append(dialog);
  dialog.showModal();
  if (autoStart) void start();
}
