// Worker that plays a game's real .nwa: cpu.wasm + calculator.mjs (written from tools/nwa-browser/SPEC.md).
// Same messages as ../runtime.mjs, so the player page treats both alike:
//   in:  { game, nwa: ArrayBuffer, files: {name: Uint8Array}, slow: MIPS to pretend (0 = off) }, { keys: BigInt mask }
//   out: { frame: ImageBitmap }, { file: {name, data} }, { stats: {speed, mips, cpu} }, { ended }, { error }
//        (speed = calculator time / real time, cpu = share of the calculator's processor speed the game gets)
// Calculator time runs in step with the wall clock (pacing.mjs). On a computer too slow to emulate the calculator's
// processor at full speed, the processor is slowed down, not the clock: fewer images, same game speed.
import { linkNwa } from '/website/installer/nwa-link.js';
import { Calculator, link, W, H } from './calculator.mjs';
import { Pacer } from './pacing.mjs';
import * as glyphs from './glyphs.mjs';

const lcd = new OffscreenCanvas(W, H);
const ctx = lcd.getContext('2d');
const pixels = ctx.createImageData(W, H);
const rgba = new Uint32Array(pixels.data.buffer);
const colors = Uint32Array.from({ length: 65536 }, (_, c) => {
  const r = c >> 11, g = (c >> 5) & 63, b = c & 31;
  return (0xff000000 | (((b << 3) | (b >> 2)) << 16) | (((g << 2) | (g >> 4)) << 8) | ((r << 3) | (r >> 2))) >>> 0;
});
const SAVE_EVERY_MS = 1000; // how often the file system is compared for changed records

let calc = null;
let keys = 0n;

function paint() {
  const s = calc.screen;
  for (let i = 0; i < s.length; i++) rgba[i] = colors[s[i]];
  ctx.putImageData(pixels, 0, 0);
  const frame = lcd.transferToImageBitmap();
  postMessage({ frame }, [frame]);
  calc.dirty = false;
}

// Records already handed to the page, by name -> bytes, so only changed ones are sent.
const known = new Map();
function syncFiles() {
  for (const [name, data] of calc.records()) {
    const before = known.get(name);
    if (before && before.length === data.length && before.every((b, i) => b === data[i])) continue;
    known.set(name, data);
    postMessage({ file: { name, data } });
  }
}

const tick = new MessageChannel();  // setTimeout(0) waits 4 ms or more after a few rounds; a port message does not
const wait = (ms) => new Promise((resolve) => {
  if (ms > 1) setTimeout(resolve, ms);
  else { tick.port1.onmessage = resolve; tick.port2.postMessage(0); }
});

async function run({ nwa, files, slow }) {
  const response = await fetch(new URL('./cpu.wasm', import.meta.url));
  if (!response.ok) throw Error('cpu.wasm unavailable');
  const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), {});
  const records = Object.entries(files || {});
  for (const [name, data] of records) known.set(name, data);
  calc = new Calculator(instance.exports, link(linkNwa, new Uint8Array(nwa)), {
    mode: 'live', glyphs, records, seed: crypto.getRandomValues(new Uint32Array(1))[0],
  });
  calc.setKeys(keys);
  const pacer = new Pacer(calc, () => instance.exports.cpu_steps(), () => performance.now(), slow);
  let lastPaint = 0, lastSave = performance.now();
  let statWall = performance.now(), statMs = 0, statSteps = 0;
  while (!calc.exited) {
    const idle = pacer.slice();
    const now = performance.now();
    if (calc.dirty && now - lastPaint >= 15) { paint(); lastPaint = now; }
    if (now - lastSave >= SAVE_EVERY_MS) { syncFiles(); lastSave = now; }
    if (now - statWall >= 1000) {
      const steps = instance.exports.cpu_steps();
      postMessage({ stats: { speed: (calc.nowMs - statMs) / (now - statWall), mips: (steps - statSteps) / 1000 / (now - statWall), cpu: pacer.share } });
      statWall = now; statMs = calc.nowMs; statSteps = steps;
    }
    await wait(idle - (performance.now() - now));
  }
  if (calc.dirty) paint();
  syncFiles();
  if (calc.fault) throw Error(calc.fault);
  postMessage({ ended: true });
}

onmessage = ({ data }) => {
  if (data.keys !== undefined) {
    keys = BigInt(data.keys);
    calc?.setKeys(keys);
  }
  if (data.nwa) run(data).catch((e) => postMessage({ error: String(e?.message || e) }));
};
