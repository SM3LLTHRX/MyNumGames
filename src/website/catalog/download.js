// Reuse the Worker account gate. The caller supplies the existing auth module;
// no session, config, credential or second auth client is created here.
export async function downloadVersion(version, auth, { fetcher = fetch, cryptoApi = crypto, signal } = {}) {
  if (version?.transport !== 'worker' || version.availability !== 'available' ||
      !/^\/other-calcs\/dist\/((graph35e2|graph90e|ti83pce)\/[A-Za-z0-9_-]+\.(g1a|g3a|b83)|numplay\/(ti84ce\/[A-Za-z0-9_-]+\.b83|nspire\/[A-Za-z0-9_-]+\.tns|casio-cg\/[A-Za-z0-9_-]+\.g3a))$/.test(version.file)) {
    throw new Error('No file available for this version.');
  }
  if (!auth.current().onboarded) throw new Error('Log in to download this game.');
  const token = await auth.accessToken();
  if (!auth.demoMode() && !token) throw new Error('Log in to download this game.');
  const res = await fetcher(version.file, { headers: token ? { Authorization: `Bearer ${token}` } : {}, signal });
  if (!res.ok) throw new Error(`Download failed (${res.status}).`);
  const bytes = await res.arrayBuffer();
  const sha = Array.from(new Uint8Array(await cryptoApi.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
  if (sha !== version.sha256 || bytes.byteLength !== version.bytes) throw new Error('The file does not match its release manifest.');
  return bytes;
}
