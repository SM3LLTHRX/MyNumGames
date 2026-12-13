// Turns the log file of a calculator into verified results. This is the trust boundary of the leaderboards:
// nothing in the file is believed except what replaying the inputs produces.
//
// An engine (engine/) is the server-side copy of one version of the game's gameplay:
//   { format, ver, challengeSeed(code) -> uint32, replay({ seed, tokens, ticks, ... }) ->
//     { score, floor, diedAtTick, ... } }
// `diedAtTick` is the 1-based tick on which the climber died, or 0 if the climb was still going after `ticks`.

import { canonicalLog, canonicalTokens, decodeTokens, isRecorderForm, parseLogFile, totalTicks } from './numrise-format.js';
import { sha256Hex } from './signing.js';

export const MAX_TICKS = 60 * 60 * 30; // a 30 minute climb: longer is not a NumRise climb

// A result that looks like a program played it is not rejected (a person might really play that way), it
// waits for a human to look: status 'review' in numgames.scores. The limits are guesses to tune on real data.
export function humanFlags(tokens, ticks) {
  const reasons = [];
  const taps = tokens.filter((t) => t.run <= 2).length;
  if (tokens.length >= 100 && taps / tokens.length > 0.6) reasons.push('inhuman_taps');
  if (ticks >= 1800 && tokens.length >= 120) {
    const runs = tokens.map((t) => t.run);
    const mean = runs.reduce((a, b) => a + b, 0) / runs.length;
    const sd = Math.sqrt(runs.reduce((a, b) => a + (b - mean) ** 2, 0) / runs.length);
    if (mean > 0 && sd / mean < 0.15) reasons.push('uniform_input');
  }
  return reasons;
}

// engines: { [format]: { [ver]: engine } }. Returns one entry per used slot:
//   { slot, ok: true, claimed, submit: {...fields to sign}, log: Uint8Array, reasons: [] }
//   { slot, ok: false, reason }
export async function verifyLogFile(fileBytes, { engines, format = 'numrise', model = null }) {
  const file = parseLogFile(fileBytes);
  if (!file) return [{ slot: -1, ok: false, reason: 'unreadable_file' }];
  const out = [];
  for (const slot of file.slots) {
    if (!slot.used) continue;
    const claimed = { score: slot.score, floor: slot.floor, ticks: slot.ticks, ver: slot.ver, code: slot.cseed };
    const bad = (reason) => out.push({ slot: slot.index, ok: false, reason, claimed });
    if (!slot.crcOk) { bad('damaged'); continue; }
    const engine = engines?.[format]?.[slot.ver];
    if (!engine) { bad('unknown_version'); continue; }
    const tokens = decodeTokens(slot.data);
    if (!tokens || !tokens.length) { bad('bad_log'); continue; }
    if (totalTicks(tokens) !== slot.ticks || slot.ticks < 1 || slot.ticks > MAX_TICKS) { bad('bad_length'); continue; }
    if (slot.cseed !== 0 && slot.seed !== engine.challengeSeed(slot.cseed)) { bad('wrong_tower'); continue; }

    let r;
    try {
      r = engine.replay({ seed: slot.seed, tokens, ticks: slot.ticks });
    } catch {
      bad('replay_failed');
      continue;
    }
    if (r.diedAtTick !== slot.ticks) { bad('not_finished'); continue; }
    if (r.score !== slot.score || r.floor !== slot.floor) { bad('mismatch'); continue; }
    if (r.score < 1) { bad('no_score'); continue; }

    // The identity and the review heuristics both use the recorder's form of the inputs, never the file's bytes:
    // cutting runs in two changes neither the game nor, now, what the log is known by or how human it looks.
    const log = canonicalLog(slot, tokens);
    const reasons = humanFlags(canonicalTokens(tokens), slot.ticks);
    // The game cannot write its log any other way, so a file in another form was made or edited outside the game.
    // It still replays, so it is not refused: it waits for a human like the other doubts.
    if (!isRecorderForm(slot.data, tokens)) reasons.push('edited_log');
    out.push({
      slot: slot.index, ok: true, claimed, reasons, log,
      submit: {
        slug: format, code: slot.cseed, seed: slot.seed, ver: slot.ver, ticks: slot.ticks, score: r.score,
        floor: r.floor, logHash: await sha256Hex(log), flag: reasons.length ? 'review' : 'ok', model,
      },
    });
  }
  return out;
}
