// The list of games the installer can put on a Casio calculator, from other-calcs/dist/manifest.json
// ("builds", written by other-calcs/tools/release.py). One entry per game and model.
//
// An entry: { game, title, model, name, file, bytes, sha256, status }
//   game      slug ("numsnake")
//   title     what players see ("NumSnake")
//   model     graph90e | graph35e2
//   name      the file on the calculator ("NumSnake.g3a"): 8 letters at most, the calculator's own limit
//   file      the path in dist/ ("graph90e/NumSnake.g3a"), where fetchBuild gets it
//   bytes, sha256   of that file: nothing is written unless the downloaded bytes match both
//   status    device | emulator | untested | unsupported, the site's test statuses (CLAUDE.md)

import { MODELS } from './format.js';

export class CasioError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'CasioError';
    this.code = code;
    this.details = details;
  }
}

const NAME = /^[A-Za-z0-9]{1,8}\.(g3a|g1a)$/;
const SHA = /^[0-9a-f]{64}$/;
const STATUSES = ['device', 'emulator', 'untested', 'unsupported'];

function checkEntry(e, at) {
  const bad = (why) => new CasioError('bad-catalog', `Catalog entry ${at} (${e?.game ?? '?'}): ${why}`);
  if (!e || typeof e !== 'object') throw bad('not an object');
  if (!/^[a-z][a-z0-9]*$/.test(e.game ?? '')) throw bad('game must be a lower case slug');
  if (!e.title) throw bad('missing title');
  const m = MODELS[e.model];
  if (!m) throw bad(`unknown model ${e.model}`);
  if (!NAME.test(e.name ?? '')) throw bad(`name ${e.name} must be 8 letters or digits at most, plus .g3a or .g1a`);
  if (!e.name.toLowerCase().endsWith('.' + m.ext)) throw bad(`name ${e.name} does not end in .${m.ext}`);
  if (!e.file || /(^|\/)\.\.(\/|$)/.test(e.file) || e.file.startsWith('/')) throw bad('file must be a relative path inside dist');
  if (!Number.isInteger(e.bytes) || e.bytes <= 0) throw bad('missing size');
  if (!SHA.test(e.sha256 ?? '')) throw bad('sha256 must be 64 lower case hex digits');
  if (!STATUSES.includes(e.status)) throw bad(`status must be one of ${STATUSES.join(', ')}`);
}

export class Catalog {
  constructor(builds) {
    this.builds = builds;
  }

  // manifest: the parsed manifest.json. Takes the Casio add-ins and ignores the rest (TI bundles, ...).
  static fromManifest(manifest) {
    const all = Array.isArray(manifest?.builds) ? manifest.builds : null;
    if (!all) throw new CasioError('bad-catalog', 'The manifest has no "builds" list.');
    const builds = all.filter((b) => b?.kind === 'addin' && MODELS[b?.model]);
    builds.forEach(checkEntry);
    const seen = new Set();
    for (const b of builds) {
      const key = `${b.model}/${b.game}`;
      const name = `${b.model}/${b.name.toLowerCase()}`; // FAT is not case sensitive: two names that differ by case are one file
      if (seen.has(key) || seen.has(name)) throw new CasioError('bad-catalog', `Duplicate catalog entry ${key} (${b.name}).`);
      seen.add(key).add(name);
    }
    return new Catalog(builds.map((b) => ({ ...b })));
  }

  forModel(model) { return this.builds.filter((b) => b.model === model); }
  find(game, model) { return this.builds.find((b) => b.game === game && b.model === model) ?? null; }
  games() { return [...new Set(this.builds.map((b) => b.game))]; }
  models() { return [...new Set(this.builds.map((b) => b.model))]; }
}
