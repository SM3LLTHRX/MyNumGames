// The server-side copies of the games' gameplay, by format and game version (GAME_VER in the game's runlog.h).
// A version stays here for as long as a calculator may still hold logs made by it: v2 is the first one.
// Each engine is checked against the game's own simulator by test/engine.test.mjs.
import { engine as numriseV2 } from './numrise-v2.js';

export const ENGINES = {
  numrise: { 2: numriseV2 },
};
