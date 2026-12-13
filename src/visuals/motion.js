const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const finePointer = matchMedia('(hover: hover) and (pointer: fine)');
const scenes = new Set();
const buttons = new WeakSet();
let paused = false;
let pendingDiscovery = false;
const visibility = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    entry.target.dataset.ngVisible = String(entry.isIntersecting);
    entry.target.classList.toggle('ng-motion-paused', !entry.isIntersecting || document.hidden);
    if (entry.isIntersecting) entry.target.classList.add('ng-entered');
  }
});
function discover() {
  for (const scene of scenes) if (!scene.isConnected) { visibility.unobserve(scene); scenes.delete(scene); }
  for (const scene of document.querySelectorAll('[data-ng-scene]')) {
    if (scenes.has(scene)) continue;
    scenes.add(scene);
    visibility.observe(scene);
    scene.addEventListener('pointermove', (event) => {
      if (reduced.matches || !finePointer.matches || paused) return;
      const rect = scene.getBoundingClientRect();
      scene.style.setProperty('--ng-x', `${((event.clientX - rect.left) / rect.width - .5) * 10}px`);
      scene.style.setProperty('--ng-y', `${((event.clientY - rect.top) / rect.height - .5) * 8}px`);
    });
    scene.addEventListener('pointerleave', () => {
      scene.style.removeProperty('--ng-x');
      scene.style.removeProperty('--ng-y');
    });
  }
  for (const button of document.querySelectorAll('[data-ng-motion-toggle]')) {
    if (buttons.has(button)) continue;
    buttons.add(button);
    button.setAttribute('aria-pressed', String(paused));
    if (paused) button.textContent = 'Resume animations';
  }
}
new MutationObserver((records) => {
  if (!reduced.matches && !paused && !document.hidden) {
    for (const record of records) {
      if (record.type !== 'attributes' || !record.target.closest('.ng-game-screen')) continue;
      record.target.animate([{ opacity: .55 }, { opacity: 1 }], { duration: 180, easing: 'steps(4,end)' });
    }
  }
  if (pendingDiscovery) return;
  pendingDiscovery = true;
  requestAnimationFrame(() => { pendingDiscovery = false; discover(); });
}).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
document.addEventListener('click', (event) => {
  if (!event.target.closest('[data-ng-motion-toggle]')) return;
  paused = !paused;
  document.documentElement.dataset.ngMotion = paused ? 'paused' : 'playing';
  for (const button of document.querySelectorAll('[data-ng-motion-toggle]')) {
    button.setAttribute('aria-pressed', String(paused));
    button.textContent = paused ? 'Resume animations' : 'Pause animations';
  }
});
document.addEventListener('visibilitychange', () => {
  for (const scene of scenes) scene.classList.toggle('ng-motion-paused', document.hidden || scene.dataset.ngVisible === 'false');
});
discover();
