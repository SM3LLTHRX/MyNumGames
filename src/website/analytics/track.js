// Optional telemetry is paused. Keep the entry points used by both installers.
export function start() {
  try {
    sessionStorage.removeItem('ng_sid');
    sessionStorage.removeItem('ng_attr');
  } catch { /* browser storage unavailable */ }
  try { localStorage.removeItem('ng_demo_events'); } catch { /* browser storage unavailable */ }
}

export function track() {}
export function flush() {}
