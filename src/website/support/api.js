const ROOT = '/api/support';

export class SupportError extends Error {
  constructor(status, code) {
    super(typeof code === 'string' ? code : 'support_error');
    this.status = status;
    this.code = typeof code === 'string' ? code : 'support_error';
  }
}

export async function supportCapabilities(fetcher = globalThis.fetch) {
  try {
    const res = await fetcher(ROOT, { cache: 'no-store', credentials: 'same-origin' });
    if (!res.ok) return { enabled: false };
    const data = await res.json();
    const enabled = data.enabled === true && data.schema_version === 1;
    return { enabled, limited: enabled && data.rollout === 'limited', attachments: enabled && data.attachments === true };
  } catch {
    return { enabled: false };
  }
}

// During a limited beta, only accounts the Worker lets in get Pip; everyone else keeps the classic form.
export async function supportAccess(getToken, fetcher = globalThis.fetch) {
  try {
    const token = await getToken();
    if (!token) return false;
    const res = await fetcher(ROOT + '/access', { method: 'POST', cache: 'no-store', credentials: 'same-origin',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: '{}' });
    return res.ok && (await res.json()).allowed === true;
  } catch {
    return false;
  }
}

export async function supportEnabled(fetcher = globalThis.fetch) {
  return (await supportCapabilities(fetcher)).enabled;
}

export async function readSupportEvents(body, receive) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let complete = false;
  try {
    while (!complete) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let separator;
      while ((separator = /\r?\n\r?\n/.exec(buffer))) {
        const lines = buffer.slice(0, separator.index).split(/\r?\n/);
        buffer = buffer.slice(separator.index + separator[0].length);
        const data = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
        if (!data) continue;
        const named = lines.find(line => line.startsWith('event:'))?.slice(6).trim();
        const event = JSON.parse(data);
        const type = named || event.type;
        receive({ ...event, type });
        if (type === 'message_completed') { complete = true; break; }
        if (type === 'message_failed') throw new SupportError(0, event.error);
      }
      if (buffer.length > 64_000 && !complete) throw new SupportError(502, 'invalid_stream');
    }
  } finally {
    reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  if (!complete) throw new SupportError(502, 'interrupted');
}

export function supportClient(getToken, fetcher = globalThis.fetch) {
  const request = async function request(action, body, { signal, receive, binary } = {}) {
    const token = await getToken();
    if (!token) throw new SupportError(401, 'signed_out');
    const res = await fetcher(ROOT + '/' + action, {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', accept: receive ? 'text/event-stream' : 'application/json' },
      signal,
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new SupportError(res.status, data.error);
    }
    if (binary) return res.blob();
    if (receive && res.headers.get('content-type')?.includes('text/event-stream')) return readSupportEvents(res.body, receive);
    return res.status === 204 ? null : res.json();
  };
  request.uploadScreenshot = async (conversationId, screenshot, { signal, progress }) => {
    const token = await getToken();
    if (!token) throw new SupportError(401,'signed_out');
    if (signal.aborted) throw signal.reason;
    return new Promise((resolve,reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST',ROOT + '/attachment_upload');
      xhr.setRequestHeader('authorization','Bearer ' + token);
      xhr.setRequestHeader('content-type','image/png');
      xhr.setRequestHeader('x-numgames-conversation-id',conversationId);
      xhr.responseType = 'json';
      const cancel = () => xhr.abort();
      signal.addEventListener('abort',cancel,{ once:true });
      xhr.upload.onprogress = event => { if (event.lengthComputable) progress(event.loaded / event.total); };
      xhr.onloadend = () => {
        signal.removeEventListener('abort',cancel);
        if (xhr.status === 201) resolve(xhr.response);
        else reject(new SupportError(xhr.status,xhr.response?.error ?? 'unavailable'));
      };
      xhr.send(screenshot);
    });
  };
  return request;
}
