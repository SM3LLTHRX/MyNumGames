import { modelById } from '../catalog/calculators.js';
import { SupportError, supportClient } from './api.js';
import { supportContext } from './content.js';
import { supportCopy } from './i18n.js';
import { normalizeInstallError, supportDiagnosticChecks } from '../installer/support-diagnostics.js';
import { prepareScreenshot } from './screenshot.js';
import { SupportView } from './view.js';

const defaultState = () => ({
  screen: 'chat', conversation: null, conversations: [], messages: [], diagnostics: [], report: null,
  draft: null, archived: false, historyCursor: null, messagesCursor: null,
  updates: null, memory: null, attachments: [], error: '', status: '', partial: '', composer: '', actions: [], retry: null, operation: null, renaming: false,
});

export class SupportWidget {
  constructor({ host, getToken, getAccount, getContext, getGames, authenticate, helpUrl, privacyUrl, usb, attachmentsEnabled = false, fallbackReport = null }) {
    Object.assign(this, { host, getAccount, getContext, getGames, authenticate, helpUrl, privacyUrl, usb, attachmentsEnabled, fallbackReport });
    this.request = supportClient(async () => {
      const owner = this.accountId;
      const token = await getToken();
      if (!owner || owner !== this.user || owner !== this.accountId || !this.signedIn) throw new SupportError(401, 'signed_out');
      return token;
    });
    this.state = defaultState();
    this.context = supportContext();
    this.lang = 'en';
    this.view = new SupportView(this);
    this.refresh = setInterval(() => this.poll(), 40_000);
  }

  get canDiagnose() {
    const model = modelById(this.context.model);
    return Boolean(model) || this.context.page !== 'other-calculators';
  }

  get copy() { return supportCopy(this.lang); }
  get visible() { return this.view.dialog.open || this.view.workspace.parentElement === this.center; }
  get user() { return this.getAccount()?.user?.id || null; }
  get signedIn() { return Boolean(this.user && this.getAccount()?.backend === 'supabase' && this.getAccount()?.onboarded); }

  sync({ lang, center, hidden }) {
    const changed = lang !== this.lang;
    this.lang = lang;
    this.view.launcher.hidden = hidden;
    if (this.accountId !== this.user || this.activeSession !== this.signedIn) {
      const sameAccount = !this.accountId || this.accountId === this.user;
      this.stop({ quiet: true });
      this.releaseScreenshots(this.state);
      this.accountId = this.user;
      this.activeSession = this.signedIn;
      const composer = sameAccount ? this.state.composer : '';
      this.state = { ...defaultState(), composer };
      this.session = {};
      if (!sameAccount) this.context = supportContext(this.getContext());
      this.view.render();
      if (this.visible && this.signedIn) this.loadHistory();
    }
    if (center !== this.center) {
      this.center = center;
      if (center) {
        this.view.dialog.close();
        this.context = supportContext(this.getContext());
        center.append(this.view.workspace);
        if (this.signedIn) this.loadHistory({ show: true });
      } else {
        this.view.dialog.append(this.view.workspace);
      }
      this.view.render();
    } else if (changed) this.view.render();
  }

  open(context = this.getContext(), screen = 'chat') {
    if (!this.center) {
      this.view.opener = this.host.ownerDocument.activeElement;
      if (!this.view.dialog.open) this.view.dialog.showModal();
    }
    if (this.state.operation) { this.view.render(); return; }
    const previous = this.context;
    this.context = supportContext(context);
    if (screen !== 'chat' || previous.game !== this.context.game || previous.app !== this.context.app || previous.errorCode !== this.context.errorCode) this.resetThread();
    this.state.screen = 'chat';
    this.state.error = '';
    if (screen === 'report') this.showReport();
    this.view.render();
    if (this.signedIn) this.loadHistory();
  }

  signIn(mode) {
    this.view.close();
    const context = this.context;
    const report = this.state.screen === 'report';
    // Email confirmation may reload the site. Only retain allowlisted page context.
    try { sessionStorage.setItem('ng_pip_return', JSON.stringify({ ...context, report, time: Date.now() })); } catch {}
    this.authenticate(mode, () => {
      try { sessionStorage.removeItem('ng_pip_return'); } catch {}
      this.open(context, report ? 'report' : 'chat');
    });
  }

  resumeAuth() {
    if (!this.signedIn || this.visible) return;
    try {
      const item = JSON.parse(sessionStorage.getItem('ng_pip_return'));
      sessionStorage.removeItem('ng_pip_return');
      if (item && Date.now() - item.time < 3_600_000) this.open(supportContext(item), item.report ? 'report' : 'chat');
    } catch {}
  }

  resetThread() {
    this.releaseScreenshots(this.state);
    Object.assign(this.state, {
      screen: 'chat', conversation: null, messages: [], diagnostics: [], report: null, draft: null, attachments: [],
      updates: null, memory: null, attachments: [], error: '', status: '', partial: '', composer: '', actions: [], retry: null, renaming: false, renameDraft: '',
      creationId: null, diagnostic: null, messagesCursor: null, olderMessagesLoaded: false,
    });
  }

  newChat() {
    if (this.state.operation) return;
    this.context = supportContext(this.getContext());
    this.resetThread();
    this.view.render();
    this.view.composer.focus();
  }

  errorMessage(error, fallback = 'requestError') {
    if (error?.code === 'invalid_attachment' || error?.message === 'invalid_image' || error?.message === 'image_too_large') return this.copy.badScreenshot;
    if (error?.status === 401 || error?.code === 'signed_out') return this.copy.sessionError;
    if (error?.status === 429 || ['rate_limited', 'limit_exceeded'].includes(error?.code)) return this.copy.tooMany;
    if (error?.status === 503 || ['budget', 'budget_exhausted', 'provider_unavailable'].includes(error?.code)) return this.copy.offline;
    return this.copy[fallback];
  }

  async run(kind, task, { bottom = false } = {}) {
    if (this.state.operation || !this.signedIn) return;
    const state = this.state;
    const operation = { kind, controller: new AbortController() };
    const timer = setTimeout(() => operation.controller.abort(), 40_000);
    state.operation = operation;
    state.error = '';
    this.view.render();
    try {
      await task(operation, state);
    } catch (error) {
      if (this.state === state) state.error = this.errorMessage(error);
    } finally {
      clearTimeout(timer);
      if (this.state === state && state.operation === operation) {
        state.operation = null;
        this.view.render({ bottom });
      }
    }
  }

  async loadHistory({ show = false, more = false, quiet = false } = {}) {
    if (!this.signedIn || this.historyLoading === this.state) return;
    const state = this.state;
    const archived = state.archived;
    this.historyLoading = state;
    if (show) { state.screen = 'history'; state.error = ''; this.view.render(); }
    try {
      const before = more ? state.historyCursor : undefined;
      const result = await this.request('list', { archived, before });
      if (this.state !== state || state.archived !== archived) return;
      const rows = result.conversations || [];
      state.conversations = more ? [...state.conversations, ...rows.filter(item => !state.conversations.some(c => c.id === item.id))] : rows;
      state.historyCursor = result.next_cursor || null;
      this.view.syncLauncher();
      if (state.screen === 'history' && this.visible) this.view.render();
    } catch (error) {
      if (this.state === state && !quiet && state.screen === 'history') {
        state.error = this.errorMessage(error, 'searchError');
        this.view.render();
      }
    } finally {
      if (this.historyLoading === state) this.historyLoading = null;
    }
  }

  releaseScreenshots(state) {
    if (state.screenshotDraft?.url) URL.revokeObjectURL(state.screenshotDraft.url);
    if (state.screenshotView?.url) URL.revokeObjectURL(state.screenshotView.url);
    state.screenshotDraft = null;
    state.screenshotView = null;
  }

  prepareAttachment(file) {
    return this.run('attachment', async (_op,state) => {
      const blob = await prepareScreenshot(file,this.host.ownerDocument);
      if (this.state !== state) return;
      this.releaseScreenshots(state);
      state.screenshotDraft = { blob,url:URL.createObjectURL(blob),progress:0 };
    });
  }

  uploadAttachment() {
    return this.run('attachment', async (op,state) => {
      if (!state.screenshotDraft) return;
      const id = await this.ensureConversation(state,op.controller.signal);
      const draft = state.screenshotDraft;
      const { attachment } = await this.request.uploadScreenshot(id,draft.blob,{
        signal:op.controller.signal,
        progress: part => {
          if (this.state !== state) return;
          draft.progress = part;
          const progress = this.view.body.querySelector('progress[data-pip-upload]');
          if (progress) progress.value = part;
        },
      });
      if (this.state !== state) return;
      state.attachments.push(attachment);
      this.releaseScreenshots(state);
    });
  }

  openAttachment(attachment) {
    return this.run('attachment', async (op,state) => {
      const blob = await this.request('attachment_read',{ id:attachment.id,conversation_id:state.conversation.id },{
        signal:op.controller.signal,binary:true,
      });
      if (this.state !== state || blob.type !== 'image/png') return;
      this.releaseScreenshots(state);
      state.screenshotView = { url:URL.createObjectURL(blob) };
    });
  }

  deleteAttachment(attachment) {
    return this.run('attachment', async (op,state) => {
      await this.request('attachment_delete',{ id:attachment.id,conversation_id:state.conversation.id },{ signal:op.controller.signal });
      if (this.state === state) {
        state.attachments = state.attachments.filter(row => row.id !== attachment.id);
        this.releaseScreenshots(state);
      }
    });
  }

  async showUpdates(patch) {
    await this.run('updates', async (op, state) => {
      state.screen = 'updates';
      const [updates, memory] = await Promise.all([
        this.request(patch ? 'notification_preferences' : 'notifications', patch ?? {}, { signal: op.controller.signal }),
        this.request('memory', {}, { signal: op.controller.signal }),
      ]);
      if (this.state === state) { state.updates = updates; state.memory = memory; }
    });
  }

  async openUpdate(item) {
    if (this.state.operation) return;
    await this.request('notification_read', { id: item.id }).catch(() => {});
    await this.loadThread(item.conversation_id);
  }

  async changeMemory(patch, conversation = false) {
    await this.run('memory', async (op, state) => {
      const memory = await this.request('memory', {
        ...patch, ...(conversation && state.conversation ? { conversation_id: state.conversation.id } : {}),
      }, { signal: op.controller.signal });
      if (this.state === state) {
        if (conversation) state.threadMemory = memory;
        else state.memory = memory;
      }
    });
  }

  async showHistory() {
    if (this.state.operation) return;
    this.state.screen = 'history';
    this.state.error = '';
    this.view.render();
    await this.loadHistory();
  }

  async toggleArchived() {
    if (this.historyLoading === this.state) return;
    this.state.archived = !this.state.archived;
    this.state.conversations = [];
    this.state.historyCursor = null;
    this.view.render();
    await this.loadHistory();
  }

  applyThread(data, state, more = false) {
    if (this.state !== state) return;
    if (state.conversation?.id !== data.conversation?.id) state.threadMemory = null;
    state.conversation = data.conversation;
    if (data.memory_state) state.threadMemory = data.memory_state;
    const rows = data.messages || [];
    state.messages = more ? [...rows.filter(item => !state.messages.some(m => m.id === item.id)), ...state.messages] : rows;
    state.messagesCursor = data.next_cursor || null;
    state.olderMessagesLoaded ||= more;
    state.diagnostics = (data.diagnostics || []).map(run => ({
      ...run, advice: run.advice ?? state.diagnostics.find(old => old.id === run.id)?.advice,
    }));
    const last = rows.at(-1);
    if (!more && last?.sender_type === 'assistant' && !state.retry) state.actions = last.structured_content?.actions || [];
    state.report = data.report || null;
    state.attachments = data.attachments || [];
  }

  async loadThread(id, { more = false, background = false } = {}) {
    const task = async (op, state) => {
      const data = await this.request('detail', {
        conversation_id: id,
        before: more ? state.messagesCursor : undefined,
      }, { signal: op.controller.signal });
      if (this.state !== state) return;
      if (!more && !background) {
        this.resetThread();
        state.screen = 'chat';
      }
      this.applyThread(data, state, more);
      await this.markRead(id, data, state, op.controller.signal);
    };
    if (!background) return this.run('load', task, { bottom: !more });
    if (this.state.operation || this.threadPolling) return;
    const state = this.state;
    const controller = new AbortController();
    this.threadPolling = true;
    try {
      const data = await this.request('detail', { conversation_id: id }, { signal: controller.signal });
      if (this.state !== state || state.operation || state.conversation?.id !== id || state.screen !== 'chat') return;
      const newest = data.messages?.at(-1)?.created_at;
      if (newest === state.messages.at(-1)?.created_at && data.conversation?.status === state.conversation.status && data.report?.status === state.report?.status) return;
      this.applyThread(data, state);
      this.view.render({ bottom: true });
      await this.markRead(id, data, state, controller.signal);
    } catch {
      // A failed background refresh leaves the current transcript available.
    } finally {
      this.threadPolling = false;
    }
  }

  async markRead(id, data, state, signal) {
    const through = data.messages?.findLast(message => message.sender_type === 'staff')?.created_at;
    if (!through || !data.conversation?.unread) return;
    const updated = await this.request('update', { conversation_id: id, read: true, read_through: through }, { signal });
    if (this.state === state && state.conversation?.id === id) {
      state.conversation.unread = updated.conversation.unread;
      this.loadHistory({ quiet: true });
    }
  }

  poll() {
    if (this.host.ownerDocument.hidden || !this.signedIn) return;
    this.loadHistory({ quiet: true });
    const state = this.state;
    if (this.visible && state.screen === 'chat' && state.conversation && !state.olderMessagesLoaded && !state.renaming) this.loadThread(state.conversation.id, { background: true });
  }

  async ensureConversation(state, signal) {
    if (state.conversation) return state.conversation.id;
    state.creationId ||= crypto.randomUUID();
    const data = await this.request('create', {
      id: state.creationId,
      language: this.lang,
      game_slug: this.context.game,
    }, { signal });
    if (this.state !== state) throw new DOMException('Account changed', 'AbortError');
    state.conversation = data.conversation;
    return state.conversation.id;
  }

  async send(text = this.state.composer, retry = null) {
    text = text.trim();
    if (!text || text.length > 4000) return;
    await this.run('send', async (op, state) => {
      state.composer = '';
      state.partial = '';
      state.actions = [];
      state.retry = null;
      state.status = '';
      const requestId = retry?.nextId || crypto.randomUUID();
      state.currentText = retry ? null : text;
      let result;
      try {
        const id = await this.ensureConversation(state, op.controller.signal);
        op.conversationId = id;
        op.requestId = requestId;
        this.view.render({ bottom: true });
        result = await this.request('message', {
          conversation_id: id, request_id: requestId, text,
          ...(retry?.previousId ? { retry_request_id: retry.previousId } : {}),
          game_slug: state.conversation.game_slug || this.context.game,
          model_id: this.context.model,
          install_code: normalizeInstallError(this.context.errorCode) ?? undefined,
          app_slug: ['video', 'maker', 'study', 'themes'].includes(this.context.app) ? this.context.app : undefined,
          page: ({ other_calculators: 'other_calculators', 'other-calculators': 'other_calculators', game: 'game', games: 'games', calc: 'calculators', calculators: 'calculators',
            app: 'app', apps: 'app', install: 'install', help: 'help', account: 'account' })[this.context.page] || 'home',
        }, {
          signal: op.controller.signal,
          receive: event => {
            if (this.state !== state || op.controller.signal.aborted) return;
            if (event.type === 'text_delta' && typeof event.text === 'string') {
              state.partial += event.text;
              this.view.partial();
            }
            if (event.type === 'message_started') op.started = true;
            if (event.type === 'message_failed') op.confirmedFailed = op.started || event.error === 'generation_failed';
            if (event.type === 'structured_action' && event.action) state.actions.push(event.action);
            if (event.type === 'message_completed') {
              if (event.message?.id && !state.messages.some(message => message.id === event.message.id)) state.messages.push(event.message);
              if (event.message?.structured_content?.actions) state.actions = event.message.structured_content.actions;
              if (event.fallback) state.status = this.copy.offline;
              op.completed = event.status;
            }
          },
        });
        if (result?.actions) state.actions = result.actions;
        if (op.completed === 'cancelled') {
          state.retry = { text, previousId: requestId };
          state.status = this.copy.stopped;
        }
      } catch (error) {
        if (this.state !== state) return;
        // If transport failed while the server may still be working, first reuse the same id.
        const confirmed = op.confirmedFailed || op.cancelled === true;
        state.retry = { text, ...(confirmed ? { previousId: requestId } : {
          nextId: requestId, previousId: retry?.previousId,
        }) };
        state.currentText = null;
        state.composer = text;
        state.partial = '';
        if (!op.stopRequested) throw error;
      } finally {
        if (op.conversationId && this.state === state && !op.quiet) {
          const data = await this.request('detail', { conversation_id: op.conversationId }).catch(() => null);
          if (data && this.state === state) this.applyThread(data, state);
        }
        state.currentText = null;
        if (op.stopRequested && !op.quiet) state.status = this.copy.stopped;
        if (!state.retry) state.partial = '';
      }
    }, { bottom: true });
    this.loadHistory({ quiet: true });
  }

  stop({ quiet = false } = {}) {
    const op = this.state.operation;
    if (!op) return;
    op.quiet = quiet;
    op.stopRequested = !quiet;
    if (!quiet && op.conversationId && op.requestId) {
      const state = this.state;
      this.request('cancel', { conversation_id: op.conversationId, request_id: op.requestId })
        .then(data => {
          op.cancelled = data?.status === 'cancelled';
          if (op.cancelled && state === this.state && state.retry?.nextId === op.requestId) {
            const { text } = state.retry;
            state.retry = { text, previousId: op.requestId };
          }
        }).catch(() => {});
    }
    op.controller.abort();
  }

  async update(patch) {
    await this.run('update', async (op, state) => {
      const data = await this.request('update', { conversation_id: state.conversation.id, ...patch }, { signal: op.controller.signal });
      if (this.state !== state) return;
      state.conversation = data?.conversation || { ...state.conversation, ...patch };
      state.renaming = false;
      if (patch.archived !== undefined) {
        this.resetThread();
        state.screen = 'history';
      }
    });
    this.loadHistory({ quiet: true });
  }

  async remove() {
    if (!this.host.ownerDocument.defaultView.confirm(this.copy.deleteConfirm)) return;
    await this.run('delete', async (op, state) => {
      await this.request('delete', { conversation_id: state.conversation.id }, { signal: op.controller.signal });
      if (this.state !== state) return;
      this.resetThread();
      state.screen = 'history';
    });
    this.loadHistory({ quiet: true });
  }

  showReport() {
    const s = this.state;
    s.screen = 'report';
    s.error = '';
    const original = s.messages.find(m => m.sender_type === 'user')?.content || s.composer;
    const game = s.conversation?.game_slug || this.context.game || '';
    const app = ['maker', 'video', 'study', 'themes'].includes(this.context.app) ? this.context.app : '';
    const reportType = game ? 'game' : ({ install: 'installation', account: 'account', app: 'application' }[this.context.page] || 'website');
    s.draft ||= {
      report_type: reportType, title: s.conversation?.title?.slice(0, 120) || '',
      description: String(original || '').slice(0, 2000), game_slug: game, app_slug: app,
      model_id: this.context.model || '', kind: this.context.page === 'install' ? 'install' : '', steps: '', expected: '',
    };
    this.view.render();
  }

  async submitReport() {
    await this.run('report', async (op, state) => {
      const id = await this.ensureConversation(state, op.controller.signal);
      const { game_slug, model_id, app_slug, kind, ...draft } = state.draft;
      if (draft.report_type === 'game') Object.assign(draft, { game_slug, model_id, kind });
      if (draft.report_type === 'application' || draft.report_type === 'installation') draft.app_slug = app_slug;
      if (draft.report_type === 'installation') draft.model_id = model_id;
      const fields = Object.fromEntries(Object.entries(draft).map(([key, value]) => [key, value.trim()]).filter(([, value]) => value));
      const data = await this.request('report', { conversation_id: id, confirmed: true, ...fields }, { signal: op.controller.signal });
      if (this.state !== state) return;
      state.report = data.report;
      state.screen = 'chat';
      state.draft = null;
      state.status = this.copy.submitted;
      const detail = await this.request('detail', { conversation_id: id }).catch(() => null);
      if (detail) this.applyThread(detail, state);
    });
  }

  async conversationAction(action, payload = {}) {
    await this.run(action, async (op, state) => {
      const id = await this.ensureConversation(state, op.controller.signal);
      const { diagnostic_id } = payload;
      const data = await this.request(action, { conversation_id: id, ...payload }, { signal: op.controller.signal });
      if (this.state !== state) return;
      if (data?.message?.id) state.messages.push(data.message);
      if (data?.conversation) state.conversation = data.conversation;
      if (data?.diagnostic) state.diagnostics.unshift({ ...data.diagnostic, advice: data.advice });
      if (diagnostic_id) state.diagnostic = null;
      if (action === 'escalate') { state.status = this.copy.escalated; state.screen = 'chat'; }
      const detail = await this.request('detail', { conversation_id: id }).catch(() => null);
      if (detail) this.applyThread(detail, state);
      if (action === 'feedback') state.actions = payload.resolved ? [] : [{ type: 'bug_report_preview' }];
    }, { bottom: true });
    this.loadHistory({ quiet: true });
  }

  async diagnose() {
    if (!this.canDiagnose) return;
    if (!this.signedIn || this.state.operation || this.state.checking) return;
    const state = this.state;
    state.checking = true;
    this.view.render();
    try {
      const checks = state.diagnostic?.checks || await supportDiagnosticChecks({ usb: this.usb(), installError: this.context.errorCode, brand: modelById(this.context.model)?.brand });
      if (this.state !== state) return;
      state.diagnostic ||= { diagnostic_id: crypto.randomUUID(), checks };
      await this.conversationAction('diagnostic', { ...state.diagnostic, model_id: this.context.model });
    } catch {
      if (this.state === state) state.error = this.copy.noResult;
    } finally {
      state.checking = false;
      if (this.state === state) this.view.render({ bottom: true });
    }
  }

  dispose() {
    clearInterval(this.refresh);
    this.stop({ quiet: true });
    this.releaseScreenshots(this.state);
    this.view.launcher.remove();
    this.view.dialog.remove();
    this.view.workspace.remove();
  }
}
