// Installs, updates and removes apps without touching the ones before them.
// See README.md for the rules this follows.

import { readApps, nextFreeAddress, space, parseAppHeader, hasMagic, alignUp, HEADER_SIZE } from './apps-area.js';
import { CalculatorError } from './calculator.js';
import { planAppStorage, requireWritableSectors } from './storage-plan.js';

export { CalculatorError };

async function sha256Hex(bytes) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('');
}

const equal = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// WebUSB's "device is gone" (cable pulled, calculator left its USB screen).
const isDisconnect = (e) => e?.name === 'NotFoundError' || /disconnected/i.test(e?.message ?? '');

export class Installer {
  // calculator: { info, readFlash, eraseSector, writeFlash } (calculator.js or a fake)
  // linker: { linkNwa, nwaInfo } from nwa-link.js
  constructor(calculator, linker) {
    this.calc = calculator;
    this.linker = linker;
    this.apps = null;
  }

  get region() { return this.calc.info.apps; }

  async refresh() {
    this.apps = await readApps((a, n) => this.calc.readFlash(a, n), this.region);
    return this.apps;
  }

  // Everything the UI shows: model, version, installed apps, space (bytes, multiples of 64 KiB).
  async status() {
    const apps = await this.refresh();
    return {
      model: this.calc.info.model,
      epsilon: this.calc.info.epsilon,
      // false: this Epsilon build ignores external apps, so install() refuses (calculator.js, ignoresExternalApps).
      externalApps: this.calc.info.externalApps !== false,
      apps: apps.map((a, index) => ({ index, name: a.name, address: a.address, size: a.size, footprint: alignUp(a.size) })),
      space: space(apps, this.region),
    };
  }

  // An item is a .nwa ({ nwa, externalData }) or a built app ({ link(layout) -> bytes }, e.g. a pack from
  // website/pack/pack.js), linked for wherever it ends up.
  #linkAt(item) {
    const r = this.region;
    return (address) => {
      const layout = {
        flashStart: address,
        flashLength: r.flashEnd - address,
        ramStart: r.ramStart,
        ramLength: r.ramEnd - r.ramStart,
        trampolineStart: r.trampoline,
      };
      const bin = item.link ? item.link(layout) : this.linker.linkNwa(item.nwa, { ...layout, externalData: item.externalData });
      const header = parseAppHeader(bin, address);
      // Epsilon steps to the next app with the header's size: it must cover the whole binary.
      if (!header || alignUp(header.size) !== alignUp(bin.length)) {
        throw new CalculatorError('bad-link', 'The linked app has an inconsistent header; not installing it.');
      }
      return bin;
    };
  }

  // Bytes this app would take (64 KiB blocks) and whether it fits after the last app.
  async measure(nwa, externalData) {
    if (!this.apps) await this.refresh();
    const at = nextFreeAddress(this.apps, this.region);
    // Measured at the region start, where the whole region is available to the linker.
    const needed = alignUp(this.#linkAt({ nwa, externalData })(this.region.flashStart).length);
    const free = this.region.flashEnd - at;
    return { needed, free, fits: needed <= free };
  }

  // The same for a built app (a pack: { name, link }), which installItem() puts in place of the installed app with
  // the same name: that app's blocks count as free.
  async measureItem(item) {
    if (!this.apps) await this.refresh();
    const name = item.name;
    const same = this.apps.findIndex((a) => a.name === name);
    const at = nextFreeAddress(this.apps, this.region);
    // Measured at the region start, where the whole region is available to the linker.
    const needed = alignUp(this.#linkAt(item)(this.region.flashStart).length);
    // Replacing an app frees its blocks (the apps after it move down and are relinked).
    const replaced = same >= 0 ? alignUp(this.apps[same].size) : 0;
    const free = this.region.flashEnd - at + replaced;
    return { needed, free, fits: needed <= free, replaces: same >= 0 ? name : null };
  }

  // Adds a game, or updates it in place if an app with the same name is already installed.
  // opts.sha256: expected hash of `nwa` (from log_download). opts.sources / opts.allowLoss: see #rewrite.
  async install(nwa, opts = {}) {
    // Writing would "work" (it reads back and takes space) but the game would never show on the calculator.
    // remove() and reorder() stay allowed, so games installed before this check can be cleared.
    if (this.calc.info.externalApps === false) {
      throw new CalculatorError('factory-firmware', 'Your calculator still runs the software it left the factory with, and that version does not show games. Update it for free at numworks.com/update, then install the game again.');
    }
    if (opts.sha256 && (await sha256Hex(nwa)) !== opts.sha256.toLowerCase()) {
      throw new CalculatorError('bad-file', 'The downloaded game file is corrupted. Please try again.');
    }
    const apps = await this.refresh();
    const name = this.linker.nwaInfo(nwa).name;
    const existing = apps.findIndex((a) => a.name === name);
    const item = { nwa, externalData: opts.externalData, name };
    return existing >= 0
      ? this.#rewrite(existing, 1, [item], opts)
      : this.#rewrite(apps.length, 0, [item], opts);
  }

  // Adds a built app (a pack: { name, link }), or replaces the installed app with the same name.
  async installItem(item, opts = {}) {
    if (this.calc.info.externalApps === false) {
      throw new CalculatorError('factory-firmware', 'Your calculator still runs the software it left the factory with, and that version does not show games. Update it for free at numworks.com/update, then install the game again.');
    }
    if (!item?.link || !item.name) throw new TypeError('installItem needs { name, link }');
    const apps = await this.refresh();
    const existing = apps.findIndex((a) => a.name === item.name);
    return existing >= 0
      ? this.#rewrite(existing, 1, [item], opts)
      : this.#rewrite(apps.length, 0, [item], opts);
  }

  async remove(index, opts = {}) {
    const apps = await this.refresh();
    if (index < 0 || index >= apps.length) throw new RangeError('No app at that position');
    return this.#rewrite(index, 1, [], opts);
  }

  // Puts the apps in a new order (`order` lists the current indexes). The calculator's home screen
  // shows apps in this order. Apps before the first change stay where they are; every app from there
  // on is relinked, so each needs a source (opts.sources), or it is dropped when opts.allowLoss.
  async reorder(order, opts = {}) {
    const apps = await this.refresh();
    if (order.length !== apps.length || [...order].sort((a, b) => a - b).some((v, i) => v !== i)) {
      throw new RangeError('order must list every installed app exactly once');
    }
    let from = 0;
    while (from < order.length && order[from] === from) from++;
    if (from === order.length) return { apps, lost: [], space: space(apps, this.region) };
    const items = [];
    const lost = [];
    for (const i of order.slice(from)) {
      const src = opts.sources?.(apps[i]);
      if (src) items.push({ ...src, name: apps[i].name }); else lost.push(apps[i].name);
    }
    if (lost.length && !opts.allowLoss) {
      const e = new CalculatorError('would-lose-apps', `These apps would be removed: ${lost.join(', ')}.`);
      e.lost = lost;
      throw e;
    }
    const r = await this.#rewrite(from, apps.length - from, items, { ...opts, sources: null });
    return { ...r, lost };
  }

  // Apps that a remove/update of `index` would have to relink, and which of those can't be
  // (no source). The UI shows this before asking for confirmation.
  impact(index, sources) {
    const tail = this.apps.slice(index + 1);
    return {
      relinked: tail.filter((a) => sources?.(a)).map((a) => a.name),
      lost: tail.filter((a) => !sources?.(a)).map((a) => a.name),
    };
  }

  // Replaces apps[from .. from+removeCount) with `items` and rewrites every app after them.
  // opts.sources(app) -> { nwa, externalData } | { link } | null: how to relink an app that has to move.
  // Apps without a source are dropped only if opts.allowLoss is true.
  async #rewrite(from, removeCount, items, opts) {
    const progress = opts.onProgress || (() => {});
    const apps = this.apps;
    const region = this.region;
    const address = from < apps.length ? apps[from].address : nextFreeAddress(apps, region);

    const tail = apps.slice(from + removeCount);
    const moved = [];
    const lost = [];
    for (const app of tail) {
      const src = opts.sources?.(app);
      if (src) moved.push({ ...src, name: app.name }); else lost.push(app.name);
    }
    if (lost.length && !opts.allowLoss) {
      const e = new CalculatorError('would-lose-apps', `These apps would be removed: ${lost.join(', ')}.`);
      e.lost = lost;
      throw e;
    }

    progress({ phase: 'link' });
    const all = [...items, ...moved];
    let plan;
    try {
      plan = planAppStorage({ region, existing: apps.slice(0, from), items: all, linker: this.linker,
        flashMap: this.calc.info.flashMap });
    } catch (e) {
      if (e.code === 'no-space' && !Number.isFinite(e.needed)) throw this.#noSpace(address, all, e);
      throw e;
    }

    // Bytes to write: up to the end of the last app (no need to write the 0xFF padding).
    const last = plan.parts.at(-1);
    const image = new Uint8Array(last ? last.address - address + last.bin.length : 0).fill(0xff);
    for (const part of plan.parts) image.set(part.bin, part.address - address);
    const sectors = plan.sectors;
    let eraseSentinel = false;
    if (plan.end + HEADER_SIZE <= region.flashEnd) {
      const sentinel = await this.calc.readFlash(plan.end, 4);
      if (sentinel.length !== 4) throw new CalculatorError('verify-failed', 'Incomplete read of the end of the application chain.');
      eraseSentinel = hasMagic(sentinel);
      if (eraseSentinel) requireWritableSectors(this.calc.info.flashMap, [plan.end]);
    }
    for (let i = 0; i < sectors.length; i++) {
      progress({ phase: 'erase', done: i, total: sectors.length });
      await this.calc.eraseSector(sectors[i]);
    }

    if (image.length) {
      // Everything except the first magic word, so a half-written app is never reachable.
      const body = image.slice();
      body.fill(0xff, 0, 4);
      await this.calc.writeFlash(address, body, (done, total) => progress({ phase: 'write', done, total }));
      if (!equal(await this.calc.readFlash(address, body.length), body)) {
        throw new CalculatorError('verify-failed', 'The calculator did not store the application body correctly.');
      }
    }

    // A stale app left from an older, longer layout must not become the next link of the chain.
    if (eraseSentinel) {
      await this.calc.eraseSector(plan.end);
    }

    if (image.length) {
      await this.calc.writeFlash(address, image.subarray(0, 4));
      progress({ phase: 'verify' });
      const back = await this.calc.readFlash(address, image.length);
      if (!equal(back, image)) {
        throw new CalculatorError('verify-failed', 'The calculator did not store the game correctly. Please try again.');
      }
    }

    // Stay in USB mode: no DFU "leave" here. Leaving makes Epsilon drop off the bus and show its
    // third-party-apps popup, so the install looked like it failed at the end, and every next install
    // needed the cable unplugged and plugged back in. The person unplugs when they are done; the
    // apps are on the home screen then. (calc.finish() still exists for an explicit "eject".)
    progress({ phase: 'done' });
    const expected = [...apps.slice(0, from), ...plan.parts.map((p) => p.app)];
    try {
      const after = await this.refresh();
      return { apps: after, lost, space: space(after, region) };
    } catch (e) {
      // The write was read back and matched, so if the cable came out just now the install worked.
      if (!isDisconnect(e)) throw e;
      this.apps = expected;
      return { apps: expected, lost, space: space(expected, region), disconnected: true };
    }
  }

  #noSpace(address, items, cause) {
    let needed = 0;
    for (const it of items) {
      try { needed += alignUp(this.#linkAt(it)(this.region.flashStart).length); } catch { needed = NaN; break; }
    }
    const free = this.region.flashEnd - address;
    const e = new CalculatorError('no-space', 'Not enough space on the calculator for this game.');
    Object.assign(e, { needed, free, cause });
    return e;
  }
}
