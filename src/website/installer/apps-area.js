// The external apps region, as Epsilon sees it.
// Mirrors shared/ion/src/device/userland/drivers/external_apps.cpp (App, AppIterator).

export const SECTOR = 0x10000;
export const APP_MAGIC = 0xdec0beba;
export const HEADER_SIZE = 32; // 8 words

export const alignUp = (x) => Math.ceil(x / SECTOR) * SECTOR;

export function hasMagic(bytes) {
  return bytes.length >= 4 && new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true) === APP_MAGIC;
}

// Parses an app header (+ as much of the app as `bytes` holds) found at `address`.
export function parseAppHeader(bytes, address) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const w = (i) => dv.getUint32(i * 4, true);
  if (bytes.length < HEADER_SIZE || w(0) !== APP_MAGIC) return null;
  const app = {
    address,
    apiLevel: w(1),
    nameOffset: w(2),
    iconSize: w(3),
    iconOffset: w(4),
    entryOffset: w(5),
    size: w(6),
    validFooter: w(7) === APP_MAGIC,
    name: null,
  };
  if (app.nameOffset < bytes.length) {
    const rest = bytes.subarray(app.nameOffset);
    const end = rest.indexOf(0);
    if (end >= 0) app.name = new TextDecoder().decode(rest.subarray(0, end));
  }
  return app;
}

// Walks the chain like Epsilon's AppIterator. `read(address, length)` returns bytes from flash.
// Reads 2 KiB per app: header + name (the name section follows the header).
export async function readApps(read, region) {
  const { flashStart, flashEnd } = region;
  const apps = [];
  let address = flashStart;
  while (address + HEADER_SIZE <= flashEnd) {
    const head = await read(address, Math.min(2048, flashEnd - address));
    const app = parseAppHeader(head, address);
    if (!app) break;
    if (app.name === null && app.nameOffset < flashEnd - address) {
      const more = await read(address + app.nameOffset, Math.min(256, flashEnd - address - app.nameOffset));
      const end = more.indexOf(0);
      if (end >= 0) app.name = new TextDecoder().decode(more.subarray(0, end));
    }
    apps.push(app);
    if (app.size === 0) break; // Epsilon would loop forever on this slot; treat as the end.
    address = alignUp(address + app.size);
  }
  return apps;
}

export function nextFreeAddress(apps, region) {
  if (apps.length === 0) return region.flashStart;
  const last = apps[apps.length - 1];
  return alignUp(last.address + last.size);
}

export function space(apps, region) {
  const total = region.flashEnd - region.flashStart;
  const free = region.flashEnd - nextFreeAddress(apps, region);
  return { total, used: total - free, free };
}

// Lays out linked apps back to back from `address`, each padded to 64 KiB with 0xFF.
// `link(address)` must return the flat binary for one app linked at that address.
export function layout(address, links) {
  const parts = [];
  let a = address;
  for (const link of links) {
    const bin = link(a);
    parts.push({ address: a, bin });
    a = alignUp(a + bin.length);
  }
  const image = new Uint8Array(a - address).fill(0xff);
  for (const p of parts) image.set(p.bin, p.address - address);
  return { address, image, end: a, parts };
}
