// SPDX-License-Identifier: GPL-2.0-or-later
import { requireTi } from './errors.js';
import { parseBundle } from './format.js';
import { TI_CE_MODELS, isCeModel } from './models.js';
const GAMES = new Set(['numrush', 'numsnake', 'nummerge', 'nummines', 'numbreak']);
export async function loadGame(manifest, game, fetchBuild, { model = 'ti83pce' } = {}) {
  requireTi(GAMES.has(game) && Array.isArray(manifest?.builds), 'invalid-catalog');
  requireTi(isCeModel(model), 'unsupported-model');
  const entries = manifest.builds.filter(b => b.model === TI_CE_MODELS[model].buildModel && b.game === game && b.kind === 'bundle');
  requireTi(entries.length === 1, 'invalid-catalog');
  const build = entries[0], title = `Num${game.slice(3, 4).toUpperCase()}${game.slice(4)}`;
  requireTi(build.kind === 'bundle' && build.file === `ti83pce/${title}.b83` && build.name === `${title}.b83` &&
    Number.isInteger(build.bytes) && build.bytes > 0 && build.bytes <= 1024 * 1024 &&
    /^[a-f0-9]{64}$/.test(build.sha256) && ['untested', 'device', 'emulator'].includes(build.status), 'invalid-catalog');
  // Site callers must supply the existing account-gated fetch, never a new public URL.
  const input = new Uint8Array(await fetchBuild({ ...build }));
  requireTi(input.length === build.bytes, 'size-mismatch');
  const variables = await parseBundle(input, { expectedHash: build.sha256 });
  requireTi(variables.at(-1).name === game.toUpperCase(), 'invalid-catalog');
  return variables;
}
