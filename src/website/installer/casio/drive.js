// The calculator's storage, seen through the browser's File System Access API.
//
// In USB flash mode a Casio Graph 90+E or Graph 35+E II shows up as a USB stick. Browsers don't let WebUSB
// touch a USB stick (mass storage is a protected class), but the page can ask the person to pick the drive's
// folder once (showDirectoryPicker) and then read and write files in it. Chrome and Edge only: Firefox and
// Safari don't have the API. Chrome refuses folders that contain the user profile, the home folder, Program
// Files or Windows (read from Chromium's blocklist), which a calculator's drive root is not.
//
// Everything the installer does goes through the small Drive class below, which takes any folder handle with
// this API (the real one, the browser's private folder for the demo page, or the fake in test/casio/).

import { CasioError } from './catalog.js';

export const supported = (g = globalThis) => typeof g.showDirectoryPicker === 'function';

// Chrome writes through a temporary file next to the target and swaps it in when the write is closed, so a
// cable pulled mid-write leaves "<name>.crswap" and the old file intact. We delete our own leftovers.
export const SWAP_SUFFIX = '.crswap';

const lower = (s) => s.toLowerCase();

// Turns what the API throws into a CasioError with a code the UI can show in words.
export function mapError(e, what) {
  if (e instanceof CasioError) return e;
  const n = e?.name;
  const msg = e?.message ?? String(e);
  if (n === 'NotAllowedError' || n === 'SecurityError') return new CasioError('no-permission', `The browser won't let this page ${what}. Pick the calculator's drive again and allow editing.`, e);
  if (n === 'NoModificationAllowedError' || n === 'InvalidModificationError') return new CasioError('read-only', `The calculator's drive is read-only, so nothing can be ${what === 'remove a file' ? 'removed' : 'written'}.`, e);
  if (n === 'QuotaExceededError' || /no space|disk.{0,10}full|not enough space/i.test(msg)) return new CasioError('disk-full', "The calculator's memory is full. Remove an add-in from it and try again.", e);
  if (n === 'NotFoundError') return new CasioError('not-found', 'The file or folder is gone.', e);
  return new CasioError('io-error', `Could not ${what}: ${msg}`, e);
}

export class Drive {
  // dir: a FileSystemDirectoryHandle
  constructor(dir) {
    this.dir = dir;
  }

  get label() { return this.dir?.name ?? ''; }

  // Names of the files in the root (not folders), as the drive spells them.
  async files() {
    try {
      const out = [];
      for await (const h of this.dir.values()) if (h.kind === 'file') out.push(h.name);
      return out;
    } catch (e) {
      throw await this.#explain(e, 'read the calculator');
    }
  }

  async folderCount() {
    let n = 0;
    for await (const h of this.dir.values()) if (h.kind === 'directory') n++;
    return n;
  }

  // The name as the drive spells it, or null (FAT doesn't tell "Numsnake.G3A" from "NumSnake.g3a").
  async find(name) {
    return (await this.files()).find((n) => lower(n) === lower(name)) ?? null;
  }

  async size(name) {
    const real = await this.find(name);
    if (!real) return null;
    return (await (await this.dir.getFileHandle(real)).getFile()).size;
  }

  async read(name) {
    try {
      const real = (await this.find(name)) ?? name;
      const file = await (await this.dir.getFileHandle(real)).getFile();
      return new Uint8Array(await file.arrayBuffer());
    } catch (e) {
      throw await this.#explain(e, 'read a file');
    }
  }

  // Writes `bytes` as the whole content of `name`: closes the file only when everything was accepted. If
  // anything fails, the temporary data is dropped (abort) and the old file, if any, is still there. A file that
  // did not exist is created empty by the browser before the write starts: if the write fails, that empty
  // file is removed too, so a failed install never leaves a 0-byte add-in on the calculator.
  async write(name, bytes) {
    let w;
    let created = false;
    try {
      const existing = await this.find(name);
      created = existing === null;
      const h = await this.dir.getFileHandle(existing ?? name, { create: true });
      w = await h.createWritable();
      await w.write(bytes);
      await w.close();
    } catch (e) {
      try { await w?.abort(); } catch { /* the stream is already dead */ }
      if (created) { try { await this.dir.removeEntry((await this.find(name)) ?? name); } catch { /* unplugged: nothing more to do */ } }
      throw await this.#explain(e, 'write a file');
    }
  }

  // Removes `name` if it exists; true if something was removed.
  async remove(name) {
    try {
      const real = await this.find(name);
      if (!real) return false;
      await this.dir.removeEntry(real);
      return true;
    } catch (e) {
      throw await this.#explain(e, 'remove a file');
    }
  }

  // Is the drive still there? (Unplugged, or the calculator left USB flash mode: the folder can't be read.)
  async alive() {
    try {
      // eslint-disable-next-line no-unused-vars
      for await (const _ of this.dir.values()) break;
      return true;
    } catch {
      return false;
    }
  }

  async permission(request = false) {
    const opts = { mode: 'readwrite' };
    if (typeof this.dir.queryPermission !== 'function') return 'granted';
    let p = await this.dir.queryPermission(opts);
    if (p !== 'granted' && request) p = await this.dir.requestPermission(opts);
    return p;
  }

  // Leftover temporary files of ours (an interrupted write): "<name>.crswap" for the given file names.
  async removeSwaps(names) {
    let n = 0;
    for (const name of names) if (await this.remove(name + SWAP_SUFFIX)) n++;
    return n;
  }

  async #explain(e, what) {
    const err = mapError(e, what);
    if ((err.code === 'not-found' || err.code === 'io-error') && !(await this.alive())) {
      return new CasioError('disconnected', 'The calculator was unplugged, or it left USB flash mode. Reconnect it and choose USB flash again.', e);
    }
    return err;
  }
}

// ---------------------------------------------------------------- choosing and remembering the drive

// Opens the browser's folder picker. Must be called from a click. Resolves to a Drive, or null if the person
// closed the picker.
export async function pickDrive(g = globalThis) {
  if (!supported(g)) throw new CasioError('unsupported', 'This browser cannot write to the calculator. Use Chrome or Edge on a computer.');
  try {
    const dir = await g.showDirectoryPicker({ id: 'numgames-casio', mode: 'readwrite' });
    return new Drive(dir);
  } catch (e) {
    if (e?.name === 'AbortError') return null;
    throw mapError(e, 'open that folder');
  }
}

const DB = 'numgames-installer';
const STORE = 'handles';
const KEY = 'casio-drive';

function openDb(idb) {
  return new Promise((resolve, reject) => {
    const req = idb.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const request = (r) => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });

// Keeps the picked folder so the next visit doesn't ask again (the browser still asks to allow editing).
export async function rememberDrive(drive, idb = globalThis.indexedDB) {
  if (!idb) return false;
  try {
    const db = await openDb(idb);
    await request(db.transaction(STORE, 'readwrite').objectStore(STORE).put(drive.dir, KEY));
    return true;
  } catch {
    return false; // private window, blocked storage: the person just picks the drive again
  }
}

export async function forgetDrive(idb = globalThis.indexedDB) {
  if (!idb) return;
  try {
    const db = await openDb(idb);
    await request(db.transaction(STORE, 'readwrite').objectStore(STORE).delete(KEY));
  } catch { /* nothing to forget */ }
}

// The remembered drive if the browser still allows it (or, with ask: true, after a click, if the person allows
// it now) and it is still plugged in. null otherwise.
export async function recallDrive({ ask = false, idb = globalThis.indexedDB } = {}) {
  if (!idb) return null;
  try {
    const db = await openDb(idb);
    const dir = await request(db.transaction(STORE, 'readonly').objectStore(STORE).get(KEY));
    if (!dir) return null;
    const drive = new Drive(dir);
    if ((await drive.permission(ask)) !== 'granted') return null;
    return (await drive.alive()) ? drive : null;
  } catch {
    return null;
  }
}

// Calls onChange(true | false) when the drive appears or disappears. Returns a function that stops it.
export function watchDrive(drive, onChange, { every = 2000, timers = globalThis } = {}) {
  let last = null;
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const now = await drive.alive();
      if (now !== last) { last = now; onChange(now); }
    } finally { busy = false; }
  };
  const id = timers.setInterval(tick, every);
  tick();
  return () => timers.clearInterval(id);
}
