export const PROFILES = [
  { name: 'YouTube', url: 'https://www.youtube.com/@mynumgames' },
  { name: 'TikTok', url: 'https://www.tiktok.com/@numgames2' },
  { name: 'Instagram', url: 'https://www.instagram.com/mynumgames/' },
];

const COPY = {
  en: {
    title: 'Follow NumGames',
    updates: 'See new calculator games and gameplay clips.',
    download: 'Download started.',
  },
  fr: {
    title: 'Suis NumGames',
    updates: 'Découvre les nouveaux jeux pour calculatrice et des vidéos de gameplay.',
    download: 'Téléchargement lancé.',
  },
};

export function socialLinks(locale, placement) {
  const copy = locale === 'fr' ? COPY.fr : COPY.en;
  const links = PROFILES.map(({ name, url }) =>
    `<a href="${url}" target="_blank" rel="noopener noreferrer">${name}<span aria-hidden="true">↗</span></a>`
  ).join('');
  const message = placement === 'home' ? `<p class="ng-social-message">${copy.updates}</p>` : '';
  const status = placement === 'download' ? `<p class="ng-social-status" role="status">${copy.download}</p>` : '';
  return `<div class="ng-social ng-social--${placement}" data-no-tr>
    ${status}<div><p class="ng-social-title">${copy.title}</p>${message}</div>
    <div class="ng-social-links" role="group" aria-label="${copy.title}">${links}</div>
  </div>`;
}
