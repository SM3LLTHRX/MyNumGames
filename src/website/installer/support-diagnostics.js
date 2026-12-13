import { supported as supportsCasioDirectory } from './casio/drive.js';
import { USB_FILTER } from './calculator.js';
// Passive, user-initiated checks. Previously granted USB access does not prove a cable is attached.
const INSTALL_ERRORS = [
  'busy', 'no-storage', 'no-webusb', 'not-writable', 'old-firmware', 'out-of-region',
  'storage-unreachable', 'unaligned', 'unexpected-layout', 'unknown-model', 'bad-file',
  'bad-link', 'factory-firmware', 'no-space', 'verify-failed', 'would-lose-apps',
];
export const SUPPORT_INSTALL_CODES = new Set(INSTALL_ERRORS.map(code => 'INSTALL_' + code.toUpperCase().replaceAll('-', '_')));

export function normalizeInstallError(code) {
  if (typeof code !== 'string') return null;
  const normalized = 'INSTALL_' + code.toUpperCase().replaceAll('-', '_');
  return SUPPORT_INSTALL_CODES.has(normalized) ? normalized : null;
}

export async function supportDiagnosticChecks({ usb, installError, brand, browser = globalThis } = {}) {
  if (brand === 'casio') {
    const available = supportsCasioDirectory(browser);
    return [{ id: 'casio_directory', status: available ? 'passed' : 'failed',
      code: available ? 'CASIO_DIRECTORY_AVAILABLE' : 'CASIO_DIRECTORY_UNAVAILABLE' }];
  }
  if (brand === 'ti') return [{ id: 'ti_transfer', status: 'unknown', code: 'TI_EXTERNAL_TRANSFER_REQUIRED' }];
  const available = typeof usb?.getDevices === 'function';
  const checks = [{
    id: 'webusb', status: available ? 'passed' : 'failed', code: available ? 'WEBUSB_AVAILABLE' : 'WEBUSB_UNAVAILABLE',
  }];
  if (available) {
    let permitted = false;
    try {
      permitted = (await usb.getDevices()).some(device => device.vendorId === USB_FILTER.vendorId && device.productId === USB_FILTER.productId);
    } catch { /* Permissions and disconnected devices can both produce an inconclusive result. */ }
    checks.push({
      id: 'usb_permission', status: permitted ? 'passed' : 'unknown',
      code: permitted ? 'USB_PERMISSION_PRESENT' : 'USB_PERMISSION_UNKNOWN',
    });
  }
  const code = normalizeInstallError(installError);
  if (code) checks.push({ id: 'install_error', status: 'failed', code });
  return checks;
}
