// Keeps what someone typed so closing the dialog by accident, or a failed send, loses nothing.
// Stored only in their own browser (localStorage), cleared after a successful send.
// Every access is wrapped: private windows and blocked storage must not break the form.

const KEY = (formId) => `ng_form_draft_${formId}`;

export function saveDraft(formId, values, store = globalThis.localStorage) {
  try {
    const keep = {};
    for (const [k, v] of Object.entries(values)) if (k !== 'website' && String(v).trim() !== '') keep[k] = v;
    if (Object.keys(keep).length) store.setItem(KEY(formId), JSON.stringify(keep));
    else store.removeItem(KEY(formId));
  } catch { /* storage unavailable */ }
}

export function loadDraft(formId, store = globalThis.localStorage) {
  try {
    const d = JSON.parse(store.getItem(KEY(formId)) || 'null');
    return d && typeof d === 'object' ? d : null;
  } catch { return null; }
}

export function clearDraft(formId, store = globalThis.localStorage) {
  try { store.removeItem(KEY(formId)); } catch { /* storage unavailable */ }
}
