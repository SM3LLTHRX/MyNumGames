// SPDX-License-Identifier: GPL-2.0-or-later
export const ARTIFICE_URL = 'https://yvantt.github.io/arTIfiCE/';
export function launchCompatibility(version) {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:\.\d+)?$/.exec(version || '');
  if (!m || +m[1] !== 5) return 'unknown';
  const minor = +m[2], patch = +m[3];
  if (minor <= 4) return 'native';
  if (minor < 8 || (minor === 8 && patch <= 4)) return 'artifice-v2';
  if (minor === 8 && patch === 5) return 'artifice-v3';
  return 'unknown';
}
