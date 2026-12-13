// Pure planning for linked applications. USB reads, writes and session ownership belong to callers.
import { alignUp, HEADER_SIZE, parseAppHeader, SECTOR } from './apps-area.js';
import { CalculatorError } from './calculator.js';

const END_32 = 0x100000000;
const u32 = (n) => Number.isInteger(n) && n >= 0 && n < END_32;
const boundary = (n) => Number.isInteger(n) && n >= 0 && n <= END_32;
const sector = (n) => boundary(n) && n % SECTOR === 0;
const error = (code, message) => new CalculatorError(code, message);

export function requireWritableSectors(flashMap, sectors) {
  if (flashMap === undefined) return; // caller supplies its own address guard (e.g. the host test adapter)
  if (!Array.isArray(flashMap) || flashMap.some((segment) => !segment)) {
    throw error('unexpected-layout', 'The DFU memory map is missing or invalid.');
  }
  let end = 0;
  for (const segment of [...flashMap].sort((a, b) => a.start - b.start)) {
    if (!u32(segment.start) || !boundary(segment.end) || segment.start < end || segment.end <= segment.start ||
        !Number.isInteger(segment.sectorSize) || segment.sectorSize <= 0 ||
        (segment.end - segment.start) % segment.sectorSize !== 0) {
      throw error('unexpected-layout', 'The DFU memory map has inconsistent sectors.');
    }
    end = segment.end;
  }
  for (const address of sectors) {
    const segment = flashMap.find((s) => address >= s.start && address + SECTOR <= s.end);
    if (!segment?.writable || !segment.erasable || segment.sectorSize !== SECTOR || (address - segment.start) % SECTOR !== 0) {
      throw error('not-writable', 'The calculator does not allow writing the entire sector.');
    }
  }
}

export function planAppStorage({ region, existing = [], items, linker, flashMap, duplicates = 'reject',
  discoveryEnd = region?.flashEnd, reserved = [] }) {
  const { flashStart, flashEnd, ramStart, ramEnd, trampoline } = region ?? {};
  if (!sector(flashStart) || !sector(flashEnd) || flashStart >= flashEnd || !sector(discoveryEnd) ||
      discoveryEnd <= flashStart || discoveryEnd > flashEnd || !u32(ramStart) || !boundary(ramEnd) ||
      ramStart >= ramEnd || !u32(trampoline) || !reserved.every(({ start, end }) => u32(start) && boundary(end) && end > start)) {
    throw error('unexpected-layout', 'The memory regions are inconsistent.');
  }
  const names = new Set();
  let address = flashStart;
  for (const app of existing) {
    if (app.address !== address || app.address >= discoveryEnd || !Number.isInteger(app.size) || app.size < HEADER_SIZE ||
        app.validFooter === false || address + app.size > flashEnd) {
      throw error('unexpected-layout', 'The existing application chain is inconsistent.');
    }
    names.add(app.name);
    address = alignUp(address + app.size);
  }
  const start = address;
  const free = flashEnd - start;
  const noSpace = (needed, cause) => Object.assign(error('no-space', 'The selected applications do not fit.'), { needed, free, cause });
  const parts = [], skipped = [], sectors = [];
  for (const item of items) {
    const name = item.link ? item.name : item.appName ?? linker.nwaInfo(item.nwa).name;
    if (names.has(name)) {
      if (duplicates !== 'skip') throw error('duplicate-app', 'Two applications have the same calculator name.');
      skipped.push(name);
      continue;
    }
    if (address >= discoveryEnd) {
      if (discoveryEnd < flashEnd) throw error('discovery-limit', 'The next application would start outside the discovery area.');
      throw noSpace(address - start + SECTOR);
    }
    let bin;
    const target = { flashStart: address, flashLength: flashEnd - address, ramStart, ramLength: ramEnd - ramStart,
      trampolineStart: trampoline, externalData: item.externalData, appName: item.appName };
    try { bin = item.link ? item.link(target) : linker.linkNwa(item.nwa, target); }
    catch (e) {
      if (e.memory === 'flash') throw noSpace(address - start + alignUp(e.needed), e);
      if (e.memory === 'ram') throw Object.assign(error('ram-overflow', e.message), { needed: e.needed, free: e.available });
      if (/FLASH overflow/.test(e.message)) throw noSpace(NaN, e);
      throw e;
    }
    const app = bin instanceof Uint8Array && parseAppHeader(bin, address);
    if (!app || !app.validFooter || app.name !== name || app.size < HEADER_SIZE || app.size > bin.length ||
        alignUp(app.size) !== alignUp(bin.length) || app.nameOffset < HEADER_SIZE || app.nameOffset >= app.size ||
        app.entryOffset >= app.size || (app.iconSize && app.iconOffset + app.iconSize > app.size)) {
      throw error('bad-link', 'The linked application has an inconsistent header.');
    }
    const footprint = alignUp(bin.length);
    const end = address + footprint;
    if (end > flashEnd) throw noSpace(end - start);
    if (reserved.some((r) => address < r.end && r.start < end)) throw error('out-of-range', 'The plan would overlap a reserved memory region.');
    for (let at = address; at < end; at += SECTOR) sectors.push(at);
    parts.push({ address, end, bin, app, footprint, rawBytes: item.nwa?.length ?? null, linkedBytes: bin.length });
    names.add(name);
    address = end;
  }
  requireWritableSectors(flashMap, sectors);
  return { start, end: address, parts, sectors, skipped, used: address - start, free: flashEnd - address,
    capacity: free, discoveryEnd, overflowBytes: Math.max(0, address - discoveryEnd) };
}
