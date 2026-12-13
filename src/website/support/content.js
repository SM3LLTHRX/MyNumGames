import { modelById } from '../catalog/calculators.js';

const SOURCES = new Set(['home', 'games', 'game', 'apps', 'app', 'install', 'calc', 'calculators', 'account', 'help', 'other-calculators', 'contest', 'doctor']);
const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
const INSTALL_CODES = new Set(['no-webusb', 'cancelled', 'busy', 'unknown-model', 'old-firmware', 'factory-firmware', 'unexpected-layout',
  'no-storage', 'storage-unreachable', 'out-of-region', 'not-writable', 'unaligned', 'bad-link', 'bad-file', 'verify-failed', 'no-space', 'would-lose-apps', 'error']);

export function supportContext({ page, game, app, model, errorCode } = {}) {
  return {
    page: SOURCES.has(page) ? page : 'home',
    ...(SLUG.test(game || '') ? { game } : {}),
    ...(SLUG.test(app || '') ? { app } : {}),
    ...(modelById(model) ? { model } : {}),
    ...(INSTALL_CODES.has(errorCode) ? { errorCode } : {})
  };
}

export function safeSupportLink(value, origin) {
  if (typeof value !== 'string' || !/^(?:\/(?![\/\\])|https:\/\/)/i.test(value) || /[\\\s\u0000-\u001f]/.test(value)) return null;
  try {
    const url = new URL(value, origin);
    if (url.origin !== origin || url.username || url.password) return null;
    const path = url.pathname.replace(/^\/fr(?=\/|$)/, '');
    if (path === '/' || path === '') {
      if ([...url.searchParams.keys()].some(key => !['game', 'view', 'lang', 'calc'].includes(key))) return null;
      if (url.searchParams.has('game') && !SLUG.test(url.searchParams.get('game'))) return null;
      if (url.searchParams.has('view') && !SOURCES.has(url.searchParams.get('view'))) return null;
      if (url.searchParams.has('lang') && !['fr', 'en'].includes(url.searchParams.get('lang'))) return null;
      if (url.searchParams.has('calc') && !modelById(url.searchParams.get('calc'))) return null;
    } else if (!/^\/(?:(?:games|jeux)(?:\/[a-z0-9-]+)?|apps(?:\/[a-z0-9-]+)?|guides(?:\/[a-z0-9-]+)?|(?:calculators|calculatrices)(?:\/[a-z0-9-]+)?|legal\/[a-z0-9-]+|install|how-to-[a-z-]+|installer-[a-z-]+|about|a-propos|themes|numworks-exam-mode-and-games|mode-examen-numworks|other-calculators)\/?$/.test(path) || url.search) return null;
    return url.pathname + url.search + url.hash;
  } catch {
    return null;
  }
}

// Render the small Markdown subset used for support responses. All supplied text is placed in text nodes.
export function supportMarkdown(doc, text) {
  const fragment = doc.createDocumentFragment();
  const inline = (value, parent) => {
    const tokens = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|\[([^\]\n]+)\]\(([^\s()]+)\)/g;
    let index = 0;
    for (const token of value.matchAll(tokens)) {
      parent.append(value.slice(index, token.index));
      const href = token[4] && safeSupportLink(token[4], doc.location.origin);
      if (token[4] && !href) {
        parent.append(token[3]);
      } else {
        const el = doc.createElement(token[1] ? 'code' : token[2] ? 'strong' : 'a');
        el.textContent = token[1] || token[2] || token[3];
        if (href) el.href = href;
        parent.append(el);
      }
      index = token.index + token[0].length;
    }
    parent.append(value.slice(index));
  };

  let code = null;
  let list = null;
  let paragraph = null;
  for (const line of String(text ?? '').split(/\r?\n/)) {
    if (line.trimStart().startsWith('```')) {
      if (code) { code = null; continue; }
      paragraph = null;
      list = null;
      const pre = doc.createElement('pre');
      code = doc.createElement('code');
      pre.append(code);
      fragment.append(pre);
      continue;
    }
    if (code) { code.append(code.textContent ? '\n' + line : line); continue; }
    const item = line.trim().match(/^(?:(\d+)\.|[-*])\s+(.+)$/);
    if (item) {
      paragraph = null;
      const tag = item[1] ? 'OL' : 'UL';
      if (!list || list.tagName !== tag) {
        list = doc.createElement(tag.toLowerCase());
        if (item[1]) list.start = Number(item[1]);
        fragment.append(list);
      }
      const li = doc.createElement('li');
      inline(item[2], li);
      list.append(li);
      continue;
    }
    list = null;
    if (!line.trim()) { paragraph = null; continue; }
    if (!paragraph) {
      paragraph = doc.createElement('p');
      fragment.append(paragraph);
    } else paragraph.append('\n');
    inline(line.replace(/^#{1,6}\s+/, ''), paragraph);
  }
  return fragment;
}
