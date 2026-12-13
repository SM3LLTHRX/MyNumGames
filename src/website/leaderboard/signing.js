// How a verified score is signed. The score service (worker/) signs; the database (013_leaderboards.sql,
// numgames.submit_verified_score) checks. The message is built the same way on both sides, byte for byte:
//   ng1|<user uuid>|<game slug>|<code>|<seed>|<game version>|<ticks>|<score>|<floor>|<sha256 of the log>|<flag>|<model>
// Web Crypto only, so it runs in a Worker, in the browser and in Node alike.

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export function scoreMessage(f) {
  return ['ng1', f.user, f.slug, f.code, f.seed, f.ver, f.ticks, f.score, f.floor, f.logHash, f.flag, f.model || ''].join('|');
}

export async function sha256Hex(bytes) {
  return hex(await crypto.subtle.digest('SHA-256', bytes));
}

export async function signScore(secret, fields) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(scoreMessage(fields))));
}
