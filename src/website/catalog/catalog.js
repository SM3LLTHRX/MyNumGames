import { CALCULATORS, modelById, modelName } from './calculators.js';
import { GAMES, CALCS, NUMPLAY_GUIDES, NUMPLAY_ONLY } from '../other-calcs/content.js';
import { GAMES_FR } from '../site/content/games.fr.mjs';

const STATUS = { device: 'ok', emulator: 'emu', untested: 'untested', unsupported: 'no' };
const categories = { numrush: 'Runner', numsnake: 'Classic', nummerge: 'Puzzle', nummines: 'Puzzle', numbreak: 'Arcade' };
const photo = model => `/website/other-calcs/img/shots/${model}/`;
const TI_USB_GAMES = new Set(['numrush', 'numsnake', 'nummerge', 'nummines', 'numbreak']);

// Adapt the two existing sources, never merge games based on a similar title.
// Existing untested downloads stay available with their original warning. An
// available file is NOT evidence of validated model compatibility.
export function catalogGames(numworks, manifest = { builds: [] }, otherGames = GAMES) {
  const out = Array.from(numworks, g => ({ ...g, fr: GAMES_FR[g.id] ? { tag: GAMES_FR[g.id].genre, desc: GAMES_FR[g.id].desc } : null, versions: Object.entries(g.c).map(([model, st]) => ({
    id: `${g.id}-${model}`, model, version: g.v, format: 'nwa', status: st,
    availability: st === 'no' ? 'unavailable' : g.modelBuilds?.[model] ? 'available' : 'legacy',
    confirmed: st === 'ok' || st === 'emu', transport: 'numworks',
    ...(g.modelBuilds?.[model] || {}),
    evidence: g.modelBuilds?.[model] ? 'ARM/EADK emulation; physical testing pending' : 'legacy catalog declaration; no new validation performed',
  })) }));
  for (const g of otherGames) {
    const versions = (manifest.builds || []).filter(b => b.game === g.id && modelById(b.model) &&
      CALCS.some(c => c.id === b.model) && STATUS[b.status] && b.status !== 'unsupported' &&
      new RegExp(`^${b.model}/[A-Za-z0-9_-]+\\.(g1a|g3a|b83)$`).test(b.file) &&
      /^[a-f0-9]{64}$/.test(b.sha256) && Number.isSafeInteger(b.bytes) && b.bytes > 0).map(b => ({
        id: `${g.id}-${b.model}`, model: b.model, version: manifest.version || null,
        format: b.file.split('.').pop(), file: `/other-calcs/dist/${b.file}`,
        sha256: b.sha256, bytes: b.bytes, status: STATUS[b.status],
        availability: 'available', confirmed: b.status === 'device' || b.status === 'emulator',
        transport: 'worker', evidence: 'other-calcs/dist/manifest.json',
      }));
    if (!versions.length) continue;
    const tiBundle = versions.find(v => v.model === 'ti83pce' && v.format === 'b83');
    if (tiBundle && TI_USB_GAMES.has(g.id)) {
      tiBundle.tiUsbGame = g.id;
      for (const model of ['ti84pce', 'ti84pcepython']) {
        if (versions.some(v => v.model === model)) continue;
        versions.push({ ...tiBundle, id: `${g.id}-${model}`, model, releaseModel: tiBundle.model,
          status: 'untested', confirmed: false, evidence: 'shared CE bundle; installation and launch unverified on this model' });
      }
    }
    // A reviewed, explicit canonical ID may attach another platform's versions
    // to an existing game. Similar names alone never merge unrelated games.
    const canonicalId = g.gameId || g.id;
    const existing = out.find(x => x.id === canonicalId);
    if (existing) {
      existing.versions.push(...versions);
      existing.c = { ...existing.c, ...Object.fromEntries(versions.map(v => [v.model, v.status])) };
      continue;
    }
    const model = versions[0].model;
    out.push({ id: canonicalId, t: g.name, genre: g.en.tag, desc: g.en.desc, fr: g.fr,
      cat: categories[g.id], by: 'the NumGames team', lic: 'See release licenses',
      shell: '#2C5457', icon: `${photo(model)}${g.id}-1.png`,
      shots: [1, 2].map(n => `${photo(model)}${g.id}-${n}.png`),
      kb: Math.ceil(versions[0].bytes / 1024), v: manifest.version || '', upd: '',
      c: Object.fromEntries(versions.map(v => [v.model, v.status])), versions, external: true });
  }
  // NumPlay's ready-made TI-84 Plus CE, TI-Nspire and Casio files (other-calcs/numplay/import.py). Their game IDs
  // are NumPlay's, the same IDs the NumWorks entries were imported with, so they attach to those entries. A game
  // with no NumWorks entry is listed only if NUMPLAY_ONLY describes it.
  const numplay = (manifest.builds || []).filter(b => b.source === 'numplay' && modelById(b.model) &&
    NUMPLAY_GUIDES[b.kind]?.models.includes(b.model) && b.status === 'untested' &&
    new RegExp(`^numplay/${b.kind}/[A-Za-z0-9_-]+\\.${NUMPLAY_GUIDES[b.kind].ext}$`).test(b.file) &&
    /^[a-f0-9]{64}$/.test(b.sha256) && Number.isSafeInteger(b.bytes) && b.bytes > 0);
  for (const id of [...new Set(numplay.map(b => b.game))]) {
    const versions = numplay.filter(b => b.game === id).map(b => ({
      id: `${id}-${b.model}`, model: b.model, version: manifest.numplay || null,
      format: b.file.split('.').pop(), file: `/other-calcs/dist/${b.file}`,
      sha256: b.sha256, bytes: b.bytes, status: STATUS[b.status],
      availability: 'available', confirmed: false, transport: 'worker', source: 'numplay', guide: b.kind,
      evidence: 'NumPlay release file, unchanged; not tested on a real calculator',
    }));
    const existing = out.find(x => x.id === id);
    if (existing) {
      existing.versions.push(...versions);
      existing.c = { ...existing.c, ...Object.fromEntries(versions.map(v => [v.model, v.status])) };
      continue;
    }
    const g = NUMPLAY_ONLY.find(x => x.id === id);
    if (!g) continue;
    out.push({ id, t: g.name, genre: g.en.tag, desc: g.en.desc, fr: g.fr, cat: g.cat, by: g.by, lic: g.lic,
      shell: g.shell, icon: g.icon, shots: g.shots, upstream: g.upstream,
      kb: Math.ceil(versions[0].bytes / 1024), v: manifest.numplay || '', upd: '',
      c: Object.fromEntries(versions.map(v => [v.model, v.status])), versions, external: true });
  }
  if (new Set(out.map(g => g.id)).size !== out.length) throw new Error('Duplicate game identity');
  return out;
}
export const offeredVersions = g => (g.versions || []).filter(v => v.status !== 'no' && v.availability !== 'unavailable');
export function filterGames(games, { brand = '', model = '', q = '', lang = 'en', confirmedOnly = false } = {}) {
  const normalize = s => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const forSearch = s => normalize(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const query = forSearch(q);
  return games.filter(g => {
    const vs = offeredVersions(g).filter(v => !confirmedOnly || v.confirmed);
    if (confirmedOnly && !vs.length) return false;
    if (brand && !vs.some(v => modelById(v.model)?.brand === brand)) return false;
    if (model && !vs.some(v => v.model === model)) return false;
    return !query || forSearch([g.t, g.genre, g.desc, g.cat, ...(g.aliases || []), lang === 'fr' ? `${g.fr?.tag || ''} ${g.fr?.desc || ''}` : '',
      ...vs.map(v => modelName(v.model))].join(' ')).includes(query);
  });
}
export function pickVersion(g, model) {
  const versions = offeredVersions(g);
  return versions.find(v => v.model === model) || (model ? null : versions[0]) || null;
}
export { CALCULATORS };
