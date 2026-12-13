import { supportMarkdown, safeSupportLink } from './content.js';
import { fieldOf, MODELS } from '../forms/schema.js';

const REPORT_APPS = [{ value: 'video', label: 'NumVideo' }, { value: 'maker', label: 'NumMaker' }, { value: 'study', label: 'NumStudy AI' }, { value: 'themes', label: 'NumWorks Home' }];
const ACTIONS = new Set(['run_diagnostic', 'bug_report_preview', 'human_escalation', 'resolution_feedback', 'game_card', 'compatibility_card', 'known_issue', 'incident_notice', 'installation_guide']);
const HISTORY_LABELS = { resolved: 'resolved', closed: 'resolved', archived: 'archived', escalated: 'escalate', human_assigned: 'staff', human: 'staff' };
const KIND_LABELS = {
  fr: { install: 'Échec de l’installation', crash: 'Plantage ou écran bloqué', graphics: 'Problème d’affichage',
    controls: 'Commandes', save: 'Progression perdue', other: 'Autre' },
};
const CHECK_NAMES = {
  en: { casio_directory: 'Browser folder picker', ti_transfer: 'TI desktop transfer', webusb: 'Browser USB support', usb_permission: 'Browser USB permission', install_error: 'Installation error' },
  fr: { casio_directory: 'Sélecteur de dossier', ti_transfer: 'Transfert TI sur ordinateur', webusb: 'Prise en charge USB', usb_permission: 'Autorisation USB', install_error: 'Erreur d’installation' },
};

export class SupportView {
  constructor(widget) {
    this.widget = widget;
    this.doc = widget.host.ownerDocument;
    this.launcher = this.button('', () => widget.open(), 'pip-launch');
    this.launcher.setAttribute('aria-haspopup', 'dialog');
    this.launcher.setAttribute('data-no-tr', '');
    this.dialog = this.el('dialog', 'pip-support');
    this.dialog.setAttribute('aria-labelledby', 'pip-workspace-title');
    this.dialog.addEventListener('click', e => { if (e.target === this.dialog) this.close(); });
    this.dialog.addEventListener('cancel', e => { e.preventDefault(); this.close(); });
    this.workspace = this.el('section', 'pip-workspace');
    this.workspace.setAttribute('aria-labelledby', 'pip-workspace-title');
    this.workspace.setAttribute('data-no-tr', '');
    this.bar = this.el('header', 'pip-bar');
    this.body = this.el('div', 'pip-body');
    this.body.tabIndex = 0;
    this.foot = this.el('div', 'pip-bottom');
    this.form = this.el('form', 'pip-composer');
    this.form.addEventListener('submit', e => { e.preventDefault(); widget.send(); });
    this.composer = this.el('textarea');
    this.composer.id = 'pip-user-message';
    this.composer.maxLength = 4000;
    this.composer.rows = 2;
    this.composer.required = true;
    this.composer.addEventListener('input', () => { widget.state.composer = this.composer.value; });
    this.form.append(this.composer);
    this.error = this.el('p', 'pip-status');
    this.error.role = 'alert';
    this.status = this.el('p', 'pip-status');
    this.status.role = 'status';
    this.foot.append(this.form, this.error, this.status);
    this.workspace.append(this.bar, this.body, this.foot);
    this.dialog.append(this.workspace);
    widget.host.append(this.launcher, this.dialog);
    this.render();
  }

  get w() { return this.widget; }
  get t() { return this.widget.copy; }
  get s() { return this.widget.state; }

  el(tag, className, text) {
    const el = this.doc.createElement(tag);
    if (className) el.className = className;
    if (text != null) el.textContent = text;
    return el;
  }

  button(label, click, className = 'pip-btn', id = null) {
    const el = this.el('button', className, label);
    el.type = 'button';
    if (id) el.dataset.pipFocus = id;
    el.addEventListener('click', click);
    return el;
  }

  link(text, href, className) {
    const el = this.el('a', className, text);
    el.href = href;
    return el;
  }

  syncLauncher() {
    const mark = this.el('span', 'pip-mark');
    mark.setAttribute('aria-hidden', 'true');
    const count = this.s.conversations.filter(c => c.unread).length;
    this.launcher.replaceChildren(mark, this.t.ask);
    if (count) {
      this.launcher.append(this.el('span', 'pip-unread', String(count)));
      this.launcher.setAttribute('aria-label', this.t.ask + ' · ' + this.t.replyUnread + ' ' + count);
    } else this.launcher.removeAttribute('aria-label');
  }

  close() {
    if (!this.dialog.open) return;
    this.dialog.close();
    if (this.opener?.isConnected) this.opener.focus();
    this.opener = null;
  }

  render({ bottom = false } = {}) {
    this.syncLauncher();
    const { t, s, w } = this;
    const focus = this.doc.activeElement;
    const key = this.workspace.contains(focus) ? focus?.dataset?.pipFocus : null;
    const y = this.body.scrollTop;
    this.body.classList.toggle('pip-transcript', w.signedIn && s.screen === 'chat');
    const title = this.el('h2', 'pip-bar-title', t.title);
    title.id = 'pip-workspace-title';
    this.bar.replaceChildren(title);
    if (w.signedIn) {
      if (s.screen !== 'updates') this.bar.append(this.button(t.updates, () => w.showUpdates(), 'pip-btn', 'updates'));
      if (s.screen !== 'history') {
        this.bar.append(this.button(t.history, () => w.showHistory(), 'pip-btn', 'history'));
      }
      const fresh = this.button(t.newChat, () => w.newChat(), 'pip-btn', 'new');
      fresh.disabled = Boolean(s.operation);
      this.bar.append(fresh);
    }
    if (this.workspace.parentElement === this.dialog) {
      const close = this.button('×', () => this.close(), 'pip-btn pip-close', 'close');
      close.setAttribute('aria-label', t.close);
      this.bar.append(close);
    }
    this.body.replaceChildren();
    this.partialLabel = null;
    if (!w.signedIn) this.guest();
    else if (s.screen === 'history') this.history();
    else if (s.screen === 'updates') this.updates();
    else if (s.screen === 'report') this.reportForm();
    else this.chat();
    const writable = w.signedIn && s.screen === 'chat' && !s.conversation?.archived_at && s.conversation?.status !== 'resolved';
    this.foot.hidden = !w.signedIn;
    this.form.hidden = !writable;
    this.composer.disabled = Boolean(s.operation);
    this.composer.setAttribute('aria-label', t.message);
    this.composer.placeholder = t.message;
    if (this.composer.value !== s.composer) this.composer.value = s.composer;
    if (this.form.lastElementChild !== this.composer) this.form.lastElementChild.remove();
    const send = s.operation?.kind === 'send' ? this.button(t.stop, () => w.stop(), 'pip-btn', 'stop')
      : this.button(t.send, () => {}, 'pip-btn pip-primary', 'send');
    if (s.operation?.kind !== 'send') { send.type = 'submit'; send.disabled = Boolean(s.operation); }
    this.form.append(send);
    this.error.textContent = s.error;
    this.status.textContent = s.status;
    // When Pip itself fails (offline, rate limited, server error), the classic bug form still works.
    if (w.fallbackReport && (s.error || s.status === t.offline)) {
      this.error.append(' ', this.button(t.classicReport, () => w.fallbackReport(w.context), 'pip-btn', 'classic-report'));
    }
    this.body.scrollTop = bottom ? this.body.scrollHeight : y;
    if (key) {
      const next = [...this.workspace.querySelectorAll('[data-pip-focus]')].find(el => el.dataset.pipFocus === key);
      if (next && next !== focus && !next.disabled && !next.closest('[hidden]')) next.focus({ preventScroll: true });
    }
  }

  guest() {
    const { t, w } = this;
    const content = this.el('div', 'pip-stack');
    const actions = this.el('div', 'pip-actions');
    actions.append(this.button(t.signin, () => w.signIn('login'), 'pip-btn pip-primary', 'login'),
      this.button(t.signup, () => w.signIn('signup'), 'pip-btn', 'signup'));
    const guides = this.el('div', 'pip-actions');
    guides.append(this.link(t.installGuide, w.helpUrl() + '#help-install'), this.link(t.compatGuide, w.helpUrl() + '#help-compat'), this.link(t.guides, w.helpUrl()));
    content.append(this.el('h3', 'pip-title', t.welcome), this.el('p', '', t.intro), this.el('p', '', t.signinIntro), actions, guides);
    this.body.append(content);
  }

  updates() {
    const { s, t, w } = this;
    this.body.append(this.el('h3', 'pip-title', t.updates));
    if (!s.updates) return;
    if (!s.updates.notifications.length) this.body.append(this.el('p', 'pip-meta', t.noUpdates));
    for (const item of s.updates.notifications) {
      const button = this.button(t.updateTypes[item.kind] ?? t.updates, () => w.openUpdate(item), 'pip-btn', 'notification-' + item.id);
      if (!item.read_at) button.classList.add('pip-primary');
      const row = this.el('div', 'pip-item');
      row.append(button, this.el('span', 'pip-meta', new Date(item.created_at).toLocaleDateString()));
      this.body.append(row);
    }
    const panel = this.el('fieldset', 'pip-item');
    panel.append(this.el('legend', '', t.notifyPrefs));
    const toggle = (label, checked, change) => {
      const row = this.el('label');
      const input = this.el('input');
      input.type = 'checkbox';
      input.checked = Boolean(checked);
      input.disabled = Boolean(s.operation);
      input.addEventListener('change', () => change(input.checked));
      row.append(input, ' ' + label);
      return row;
    };
    for (const [key, label] of [['replies',t.replyPref], ['reports',t.reportPref], ['issues',t.issuePref]]) {
      panel.append(toggle(label, s.updates.preferences[key], checked => w.showUpdates({ [key]: checked })));
    }
    this.body.append(panel, toggle(t.relatedMemory, s.memory?.include_related, checked => w.changeMemory({ include_related: checked })));
  }

  history() {
    const { s, t, w } = this;
    const heading = this.el('h3', 'pip-title', s.archived ? t.archived : t.history);
    const actions = this.el('div', 'pip-actions');
    actions.append(this.button(s.archived ? t.history : t.archived, () => w.toggleArchived(), 'pip-btn', 'archive-filter'),
      this.button(t.refresh, () => w.loadHistory(), 'pip-btn', 'refresh'));
    this.body.append(heading, actions);
    if (!s.conversations.length) this.body.append(this.el('p', 'pip-meta', w.historyLoading === s ? t.loading : t.empty));
    for (const conversation of s.conversations) {
      const item = this.button(conversation.title || t.newChat, () => w.loadThread(conversation.id), 'pip-btn pip-history-item', conversation.id);
      const key = HISTORY_LABELS[conversation.status] || (conversation.archived_at ? 'archived' : 'active');
      item.append(this.el('span', 'pip-meta pip-row-meta', [t[key], conversation.unread ? t.replyUnread : '', this.formatTime(conversation.updated_at)].filter(Boolean).join(' · ')));
      this.body.append(item);
    }
    if (s.historyCursor) this.body.append(this.button(t.loadMore, () => w.loadHistory({ more: true }), 'pip-btn', 'more-history'));
  }

  formatTime(value) {
    const date = new Date(value);
    if (!value || Number.isNaN(date.getTime())) return '';
    return date.toLocaleDateString(this.w.lang, { month: 'short', day: 'numeric' });
  }

  threadHeader() {
    const { w, s, t } = this;
    const row = this.el('div', 'pip-stack');
    const actions = this.el('div', 'pip-actions');
    if (s.renaming) {
      const form = this.el('form', 'pip-composer');
      const input = this.el('input');
      input.dataset.pipFocus = 'rename-input';
      input.value = s.renameDraft;
      input.addEventListener('input', () => { s.renameDraft = input.value; });
      input.required = true;
      input.maxLength = 100;
      input.setAttribute('aria-label', t.chatTitle);
      const save = this.button(t.save, () => {}, 'pip-btn pip-primary', 'save-title');
      save.type = 'submit';
      save.disabled = Boolean(s.operation);
      form.addEventListener('submit', event => { event.preventDefault(); if (input.value.trim()) w.update({ title: input.value.trim() }); });
      form.append(input, save);
      row.append(form);
      actions.append(this.button(t.cancel, () => { s.renaming = false; this.render(); }, 'pip-btn', 'cancel-title'));
    } else {
      row.append(this.el('h3', 'pip-title', s.conversation.title || t.conversation));
      actions.append(this.button(t.rename, () => {
        s.renaming = true;
        s.renameDraft = s.conversation.title || '';
        this.render();
        this.body.querySelector('[data-pip-focus="rename-input"]')?.focus();
      }, 'pip-btn', 'rename'));
    }
    const archived = Boolean(s.conversation.archived_at || s.conversation.status === 'archived');
    actions.append(this.button(archived ? t.restore : t.archive, () => w.update({ archived: !archived }), 'pip-btn', 'archive'));
    if (!['escalated', 'human_assigned'].includes(s.conversation.status)) actions.append(this.button(t.delete, () => w.remove(), 'pip-btn', 'delete'));
    if (!archived && s.conversation.status === 'resolved') actions.append(this.button(t.reopen, () => w.conversationAction('feedback', { resolved: false }), 'pip-btn', 'reopen'));
    if (s.threadMemory?.memory_paused) actions.append(this.button(t.resumeMemory, () => w.changeMemory({ resume: true }, true), 'pip-btn', 'resume-memory'));
    else actions.append(this.button(t.clearMemory, () => w.changeMemory({ clear: true }, true), 'pip-btn', 'clear-memory'));
    for (const button of actions.children) button.disabled = Boolean(s.operation);
    row.append(actions);
    if (s.threadMemory?.memory_paused) row.append(this.el('p', 'pip-meta', t.memoryCleared));
    if (s.conversation.status === 'escalated') row.append(this.el('p', 'pip-notice', t.escalated));
    else if (s.conversation.status === 'human_assigned' || s.conversation.status === 'human' || s.conversation.assigned_staff_id) row.append(this.el('p', 'pip-notice', t.takenOver));
    else if (s.conversation.status === 'resolved') row.append(this.el('p', 'pip-notice', t.resolved));
    return row;
  }

  chat() {
    const { s, t, w } = this;
    if (s.conversation) {
      this.body.append(this.threadHeader());
      if (s.messagesCursor) this.body.append(this.button(t.loadMore, () => w.loadThread(s.conversation.id, { more: true }), 'pip-btn', 'more-messages'));
    }
    if (!s.messages.length && !s.currentText) this.welcome();
    for (const row of s.messages) this.body.append(this.bubble(row));
    if (s.currentText) this.body.append(this.bubble({ sender_type: 'user', content: s.currentText }));
    if (s.partial || s.operation?.kind === 'send') {
      const partial = this.bubble({ sender_type: 'assistant', content: s.partial || t.pending }, { partial: true });
      this.body.append(partial);
    }
    for (const run of s.diagnostics) this.body.append(this.diagnostic(run));
    if (s.report) this.body.append(this.reportCard(s.report));
    if (w.attachmentsEnabled) this.screenshots();
    if (!s.conversation?.archived_at && s.conversation?.status !== 'resolved' && !s.operation) s.actions.forEach(action => this.action(action));
    const actions = this.el('div', 'pip-actions');
    if (!s.conversation?.archived_at && s.conversation?.status !== 'resolved' && !s.operation) {
      if (s.retry) actions.append(this.button(t.retry, () => w.send(s.retry.text, s.retry), 'pip-btn pip-primary', 'retry'));
      if (w.canDiagnose && !s.actions.some(action => action.type === 'run_diagnostic') && !s.diagnostics.length) actions.append(this.diagnosticButton());
      if (!s.report && !s.actions.some(action => action.type === 'bug_report_preview')) actions.append(this.button(t.fallback, () => w.showReport(), 'pip-btn', 'manual-report'));
      if (!s.actions.some(action => action.type === 'human_escalation') && !['escalated', 'human_assigned', 'human'].includes(s.conversation?.status)) actions.append(this.escalateButton());
    }
    this.body.append(actions);
  }

  welcome() {
    const { t, w } = this;
    const wrapper = this.el('div', 'pip-stack');
    wrapper.append(this.el('h3', 'pip-title', t.welcome), this.el('p', '', t.intro));
    const { game, model, errorCode, page } = w.context;
    const label = [w.getGames().find(g => g.id === game)?.title, MODELS.find(item => item.value === model)?.label, errorCode].filter(Boolean);
    if (label.length) {
      const context = this.el('p', 'pip-meta', label.join(' · '));
      context.setAttribute('aria-label', t.contextLabel + ' · ' + label.join(' · '));
      wrapper.append(context);
    }
    const actions = this.el('div', 'pip-actions');
    const suggestions = errorCode ? [t.failed, t.connect]
      : game ? [t.gameHelp, t.gameCompat, t.connect]
      : ['apps', 'app'].includes(page) ? [t.appInstall, t.connect] : [t.install, t.connect, t.failed];
    for (const label of suggestions) {
      const key = 'suggestion-' + suggestions.indexOf(label);
      actions.append(this.button(label, () => {
        w.state.composer = label;
        this.composer.value = label;
        this.composer.focus();
      }, 'pip-btn', key));
    }
    const privacy = this.el('p', 'pip-meta', t.privacy + ' ');
    privacy.append(this.link(t.privacyLink, w.privacyUrl()));
    wrapper.append(actions, privacy);
    this.body.append(wrapper);
  }

  bubble(row, { partial = false } = {}) {
    const { t } = this;
    const role = row.sender_type === 'user' ? 'user' : row.sender_type === 'staff' ? 'staff' : 'assistant';
    const item = this.el('article', 'pip-item pip-chat-item');
    item.dataset.sender = role;
    const header = this.el('header', 'pip-msg-head');
    header.append(this.el('strong', '', { user: t.you, staff: t.staff, assistant: t.pip }[role]));
    const text = String(row.content || '');
    if (!partial && text) {
      const copy = this.button(t.copy, async () => {
        try { await navigator.clipboard.writeText(text); copy.textContent = t.copied; }
        catch { this.status.textContent = t.requestError; }
      }, 'pip-btn pip-text-btn', row.id ? 'copy-' + row.id : null);
      header.append(copy);
    }
    const content = this.el('div', role === 'user' || partial ? 'pip-msg-plain' : 'pip-markdown');
    if (role === 'user' || partial) content.textContent = text;
    else content.append(supportMarkdown(this.doc, text));
    item.append(header, content);
    if (partial) this.partialLabel = content;
    if (row.status === 'failed' || row.status === 'cancelled') item.append(this.el('p', 'pip-meta', row.status === 'cancelled' ? t.stopped : t.requestError));
    return item;
  }

  partial() {
    if (!this.partialLabel) return;
    const end = this.body.scrollHeight - this.body.scrollTop - this.body.clientHeight < 48;
    this.partialLabel.textContent = this.s.partial;
    if (end) this.body.scrollTop = this.body.scrollHeight;
  }

  diagnosticButton() {
    const item = this.button(this.s.checking ? this.t.diagnosisRunning : this.t.diagnose, () => this.w.diagnose(), 'pip-btn', 'diagnostic');
    item.disabled = Boolean(this.s.checking || this.s.operation);
    return item;
  }

  escalateButton() {
    const item = this.button(this.t.escalate, () => this.w.conversationAction('escalate'), 'pip-btn', 'escalate');
    item.disabled = Boolean(this.s.operation);
    return item;
  }

  action(action) {
    if (!action || !ACTIONS.has(action.type)) return;
    const { s, t, w } = this;
    const item = this.el('div', 'pip-item pip-actions');
    if (action.type === 'run_diagnostic' && w.canDiagnose) item.append(this.diagnosticButton());
    if (action.type === 'human_escalation') item.append(this.escalateButton());
    if (action.type === 'bug_report_preview' && !s.report) item.append(this.button(t.draft, () => w.showReport(), 'pip-btn', 'report-preview'));
    if (action.type === 'resolution_feedback') {
      item.append(this.el('strong', '', t.verify),
        this.button(t.yes, () => w.conversationAction('feedback', { resolved: true }), 'pip-btn', 'feedback-yes'),
        this.button(t.no, () => w.conversationAction('feedback', { resolved: false }), 'pip-btn', 'feedback-no'));
    }
    if (action.type === 'installation_guide') {
      const href = safeSupportLink(action.url, this.doc.location.origin);
      if (href) item.append(this.link(t.installGuide, href));
    }
    if (['game_card', 'compatibility_card', 'known_issue', 'incident_notice'].includes(action.type)) {
      if (typeof action.title === 'string') item.append(this.el('strong', '', action.title));
      if (typeof action.description === 'string') item.append(this.el('p', '', action.description));
      const href = safeSupportLink(action.url, this.doc.location.origin);
      if (href && action.title) item.append(this.link(action.title, href));
    }
    if (item.childElementCount) this.body.append(item);
  }

  screenshots() {
    const { s,t,w } = this;
    const panel = this.el('section','pip-item pip-screenshots');
    if (!s.conversation?.archived_at && s.attachments.length < 4) {
      const choice = this.el('input');
      choice.type = 'file';
      choice.accept = 'image/png,image/jpeg,image/webp';
      choice.disabled = Boolean(s.operation);
      choice.addEventListener('change', () => { if (choice.files[0]) w.prepareAttachment(choice.files[0]); });
      const label = this.el('label','pip-stack',t.screenshot);
      label.append(choice,this.el('small','pip-meta',t.screenshotInfo));
      panel.append(label);
    }
    const preview = s.screenshotDraft ?? s.screenshotView;
    if (preview) {
      const img = this.el('img','pip-screenshot-preview');
      img.src = preview.url;
      img.alt = t.screenshotPreview;
      panel.append(img);
      const close = this.button(t.close, () => { w.releaseScreenshots(s); this.render(); }, 'pip-btn','close-screenshot');
      close.disabled = Boolean(s.operation);
      panel.append(close);
    }
    if (s.screenshotDraft) {
      const send = this.button(t.uploadScreenshot, () => w.uploadAttachment(), 'pip-btn pip-primary','upload-screenshot');
      send.disabled = Boolean(s.operation);
      panel.append(send);
      if (s.operation?.kind === 'attachment') {
        const progress = this.el('progress');
        progress.dataset.pipUpload = '';
        progress.max = 1;
        progress.value = s.screenshotDraft.progress;
        progress.setAttribute('aria-label',t.uploadScreenshot);
        panel.append(progress);
      }
    }
    for (const [index, item] of s.attachments.entries()) {
      const controls = this.el('div','pip-actions');
      const view = this.button(t.viewScreenshot + ' ' + (index+1), () => w.openAttachment(item), 'pip-btn','view-screenshot-' + index);
      const remove = this.button(t.deleteScreenshot + ' ' + (index+1), () => w.deleteAttachment(item), 'pip-btn','delete-screenshot-' + index);
      view.disabled = remove.disabled = Boolean(s.operation);
      controls.append(view,remove);
      panel.append(controls);
    }
    if (panel.childElementCount) this.body.append(panel);
  }

  diagnostic(run) {
    const { w, t } = this;
    const item = this.el('section', 'pip-item');
    const checks = run.checks || run.sanitized_results?.checks || [];
    item.append(this.el('strong', '', t.diagnostic));
    for (const check of checks) {
      const name = CHECK_NAMES[w.lang]?.[check.id] || check.id;
      const flag = { passed: t.passedCheck, failed: t.failedCheck }[check.status] || t.skippedCheck;
      item.append(this.el('p', '', name + ' · ' + flag + ' · ' + check.code));
    }
    if (run.advice) item.append(this.el('p', '', run.advice));
    return item;
  }

  reportCard(report) {
    const item = this.el('section', 'pip-item');
    item.append(this.el('strong', '', this.t.submitted), this.el('span', 'pip-meta', '#' + (report.id || report.report_id)));
    const status = { open: this.t.active, new: this.t.active, planned: this.t.reportPlanned, acknowledged: this.t.acknowledged, investigating: this.t.investigating, done: this.t.resolved, closed: this.t.resolved, resolved: this.t.resolved, rejected: this.t.rejected }[report.status] || report.status;
    if (report.title) item.append(this.el('p', '', report.title));
    if (status) item.append(this.el('span', 'pip-meta', status));
    if (report.related_issues?.length) {
      const list = this.el('ul');
      for (const issue of report.related_issues) list.append(this.el('li', '', issue.title));
      item.append(this.el('strong', '', this.t.relatedIssues), list);
    }
    return item;
  }

  reportForm() {
    const { t, s, w } = this;
    const form = this.el('form', 'pip-stack pip-report');
    form.append(this.el('h3', 'pip-title', t.draft), this.el('p', 'pip-meta', t.reportGuide));
    const options = (values, value, required = false) => {
      const select = this.el('select');
      select.append(new Option(t.choose, ''));
      for (const item of values) select.append(new Option(item.label, item.value));
      select.required = required;
      select.value = value;
      return select;
    };
    const games = w.getGames().map(g => ({ value: g.id, label: g.title }));
    const kinds = fieldOf('bug', 'kind').options.map(k => ({ ...k, label: KIND_LABELS[w.lang]?.[k.value] || k.label }));
    const text = (tag, key, maxLength, rows) => {
      const el = this.el(tag);
      el.value = s.draft[key] || '';
      el.maxLength = maxLength;
      if (rows) el.rows = rows;
      if (key === 'description') { el.minLength = 10; el.required = true; }
      return el;
    };
    const type = s.draft.report_type;
    const areas = Object.entries(t.reportAreas).map(([value, label]) => ({ value, label }));
    for (const [key, label, input] of [
      ['report_type', t.reportArea, options(areas, type, true)],
      ...(type === 'game' ? [['game_slug', t.reportGame, options(games, s.draft.game_slug, true)],
        ['model_id', t.calculator, options(MODELS, s.draft.model_id, true)],
        ['kind', t.reportCategory, options(kinds, s.draft.kind)]] : []),
      ...(['application', 'installation'].includes(type) ? [['app_slug', t.reportApp, options(REPORT_APPS, s.draft.app_slug)]] : []),
      ...(type === 'installation' ? [['model_id', t.calculator, options(MODELS, s.draft.model_id)]] : []),
      ['title', t.reportTitle, text('input', 'title', 120)],
      ['description', t.description, text('textarea', 'description', 2000, 4)],
      ['steps', t.reportSteps, text('textarea', 'steps', 1000, 3)],
      ['expected', t.reportExpected, text('textarea', 'expected', 500, 2)],
    ]) {
      const field = this.el('label', '', label);
      input.dataset.pipFocus = 'report-' + key;
      input.addEventListener('input', () => {
        s.draft[key] = input.value;
        if (key === 'report_type') this.render();
      });
      input.disabled = Boolean(s.operation);
      field.append(input);
      form.append(field);
    }
    const actions = this.el('div', 'pip-actions');
    const send = this.button(s.operation ? t.sending : t.submitBug, () => {}, 'pip-btn pip-primary', 'submit-report');
    send.type = 'submit';
    send.disabled = Boolean(s.operation);
    const cancel = this.button(t.cancel, () => { s.screen = 'chat'; s.error = ''; this.render(); }, 'pip-btn', 'cancel-report');
    cancel.disabled = Boolean(s.operation);
    actions.append(send, cancel, this.escalateButton());
    form.append(actions);
    form.addEventListener('submit', e => { e.preventDefault(); w.submitReport(); });
    this.body.append(form);
  }
}
