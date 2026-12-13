// SPDX-License-Identifier: GPL-2.0-or-later
import { TiError, requireTi, equalBytes, sha256 } from './errors.js';
import { isCeModel } from './models.js';
const key = v => `${v.type}:${v.name}`;
export function mergeVariables(groups) {
  const merged = new Map();
  for (const variable of groups.flat()) {
    requireTi(['game', 'library'].includes(variable.role), 'invalid-variable');
    const id = key(variable), previous = merged.get(id);
    requireTi(!previous || (previous.role === variable.role && previous.archived === variable.archived &&
      previous.version === variable.version && equalBytes(previous.data, variable.data)), 'dependency-conflict');
    merged.set(id, { ...variable, data: variable.data.slice() });
  }
  return [...merged.values()].sort((a, b) => Number(a.role === 'game') - Number(b.role === 'game'));
}
export class TiInstaller {
  #variables = []; #plan = null;
  constructor(protocol) { this.protocol = protocol; this.busy = false; }
  async exclusive(operation) {
    requireTi(!this.busy, 'busy'); this.busy = true;
    try { return await operation(); } finally { this.busy = false; }
  }
  async inspect(variables) {
    requireTi(isCeModel(this.protocol.identity?.model), 'not-identified');
    const entries = await this.protocol.list(), result = [];
    for (const variable of variables) {
      const matches = entries.filter(e => e.name === variable.name && e.type === variable.type);
      requireTi(matches.length <= 1 && !matches.some(e => e.folder), 'ambiguous-variable');
      let action = 'install', fingerprint = null;
      if (matches.length) {
        // Only selected programs/libraries are read, never saves or unrelated content.
        const current = await this.protocol.readVariable(variable);
        fingerprint = await sha256(current);
        action = equalBytes(current, variable.data) ? 'skip' : 'conflict';
      }
      result.push({ id: key(variable), name: variable.name, role: variable.role, bytes: variable.data.length, action, fingerprint });
    }
    return result;
  }
  async prepare(groups) {
    return this.exclusive(async () => {
      this.#plan = null; this.#variables = mergeVariables(groups);
      const result = await this.inspect(this.#variables);
      this.#plan = result.map(v => ({ ...v }));
      return result;
    });
  }
  async install({ replacements = [], signal, onProgress = () => {} } = {}) {
    return this.exclusive(async () => {
      requireTi(this.#plan, 'no-plan');
      const original = this.#plan; this.#plan = null;
      requireTi(Array.isArray(replacements) && replacements.every(id => original.some(v => v.id === id && v.action === 'conflict')), 'invalid-replacement');
      if (signal?.aborted) throw new TiError('cancelled');
      const cancel = () => { void this.protocol.transport.close('cancelled'); };
      signal?.addEventListener('abort', cancel, { once: true });
      try {
        // A fresh inspection catches changed bytes, even if a conflict is still a conflict.
        const current = await this.inspect(this.#variables);
        requireTi(current.every((v, i) => v.action === original[i].action && v.fingerprint === original[i].fingerprint), 'plan-changed');
        requireTi(current.every(v => v.action !== 'conflict' || replacements.includes(v.id)), 'replacement-required');
        const results = [];
        for (let i = 0; i < this.#variables.length; i++) {
          const variable = this.#variables[i], entry = current[i];
          if (signal?.aborted) return { ok: false, code: 'cancelled', launchVerified: false,
            results: [...results, ...current.slice(i).map(v => ({ ...v, action: 'not-attempted' }))] };
          if (entry.action === 'skip') results.push({ ...entry, evidence: 'readback-matched' });
          else {
            onProgress({ completed: i, total: current.length, name: variable.name });
            try {
              await this.protocol.sendVariable(variable);
              const bytes = await this.protocol.readVariable(variable);
              requireTi(equalBytes(bytes, variable.data), 'readback-mismatch');
              results.push({ ...entry, action: 'transferred', evidence: 'readback-matched' });
            } catch (error) {
              results.push({ ...entry, action: 'uncertain', code: error.code || 'transfer-failed' });
              for (let j = i + 1; j < current.length; j++) results.push({ ...current[j], action: 'not-attempted' });
              // Do not reconnect/retry or remove completed files automatically.
              void this.protocol.transport.close();
              return { ok: false, results, launchVerified: false };
            }
          }
          onProgress({ completed: i + 1, total: current.length, name: variable.name });
        }
        return { ok: true, results, launchVerified: false };
      } finally { signal?.removeEventListener('abort', cancel); }
    });
  }
}
