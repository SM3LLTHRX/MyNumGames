// SPDX-License-Identifier: GPL-2.0-or-later
export class TiError extends Error {
  constructor(code, message = code) { super(message); this.name = 'TiError'; this.code = code; }
}
export function requireTi(condition, code = 'invalid-packet') {
  if (!condition) throw new TiError(code);
}
export const equalBytes = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
export async function sha256(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), x => x.toString(16).padStart(2, '0')).join('');
}
