// SPDX-License-Identifier: GPL-2.0-or-later
import { loadGame } from './catalog.js';
import { launchCompatibility } from './compatibility.js';
import { TiInstaller } from './installer.js';
import { TiProtocol } from './protocol.js';
import { TiTransport } from './transport.js';

export function supportsTiUsb() {
  return TiTransport.supported();
}

export async function installTiGame({ manifest, game, fetchBuild, signal, onChecking, onProgress }) {
  signal.throwIfAborted();
  // Keep the picker in the original click. Loading the bundle and inspecting files come after.
  const transport = await TiTransport.pick();
  const cancel = () => { void transport.close('cancelled'); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    signal.throwIfAborted();
    const protocol = new TiProtocol(transport);
    const identity = await protocol.identify();
    onChecking();
    const variables = await loadGame(manifest, game, fetchBuild, { model: identity.model });
    signal.throwIfAborted();
    const installer = new TiInstaller(protocol);
    const plan = await installer.prepare([variables]);
    signal.throwIfAborted();
    if (plan.some((entry) => entry.action === 'conflict')) return { status: 'conflict' };

    const report = await installer.install({ signal, onProgress });
    if (!report.ok) return { status: signal.aborted ? 'stopped' : 'interrupted' };
    return {
      status: report.results.some((entry) => entry.action === 'transferred') ? 'installed' : 'alreadyInstalled',
      launch: launchCompatibility(identity.os),
    };
  } finally {
    signal.removeEventListener('abort', cancel);
    await transport.close();
  }
}
