// A short, readable description of the visitor's browser for bug reports: "Chrome 131 on Windows · WebUSB".
// Shown in the form (and editable) before anything is sent. Never longer than the 100 characters the
// database allows.

const PLATFORMS = [
  [/Windows/i, 'Windows'], [/iPhone|iPad|iPod/i, 'iOS'], [/Android/i, 'Android'], [/CrOS/i, 'ChromeOS'],
  [/Mac OS X|Macintosh/i, 'macOS'], [/Linux|X11/i, 'Linux'],
];

export function describeBrowser(nav = globalThis.navigator) {
  if (!nav) return '';
  let name = '';
  let version = '';
  let os = '';

  const data = nav.userAgentData;
  if (data && Array.isArray(data.brands)) {
    const brands = data.brands.filter((b) => !/not.?a.?brand/i.test(b.brand));
    const pick = (re) => brands.find((b) => re.test(b.brand));
    const b = pick(/edge/i) || pick(/opera/i) || pick(/chrome/i) || pick(/chromium/i) || brands[0];
    if (b) { name = b.brand.replace(/^Microsoft /, '').replace(/^Google /, ''); version = String(b.version).split('.')[0]; }
    os = data.platform === 'macOS' ? 'macOS' : data.platform || '';
  }

  const ua = nav.userAgent || '';
  if (!name) {
    const rules = [[/Edg\/(\d+)/, 'Edge'], [/OPR\/(\d+)/, 'Opera'], [/Firefox\/(\d+)/, 'Firefox'], [/(?:Chrome|CriOS)\/(\d+)/, 'Chrome'], [/Version\/(\d+).*Safari/, 'Safari']];
    for (const [re, label] of rules) {
      const m = re.exec(ua);
      if (m) { name = label; version = m[1]; break; }
    }
  }
  if (!os) os = (PLATFORMS.find(([re]) => re.test(ua)) || [])[1] || '';

  if (!name && !os) return '';
  const main = [name && version ? `${name} ${version}` : name, os && `on ${os}`].filter(Boolean).join(' ');
  const usb = 'usb' in nav ? ' · WebUSB' : ' · no WebUSB';
  return (main + usb).slice(0, 100);
}
