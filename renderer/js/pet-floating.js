'use strict';

/* ============ 桌面宠物悬浮球（系统级独立窗口） ============
 * 悬浮球 = Agent 的悬浮入口：页面仅渲染与输入，能力全在
 * Assistant.send(text, target) —— 与主智能助理完全同一套链路。
 */

const PetFloat = {
  mode: 'ball',           // 'ball' | 'chat'
  state: {
    enabled: false,
    config: { avatar: 'frog', customPath: '', position: 'bottom-right' },
    sessionId: 'pet-chat',          // 宠物独立会话（与主智能助手会话隔离，历史落同一张表）
    messages: [],                   // pet-chat 全部消息（内存态，供上下文构建）
    sessions: [],                   // pet-chat 会话记录（含滚动摘要 summary）
    loaded: false                   // 历史是否已加载
  },

  async init() {
    // 设置（头像/位置/开关）
    try {
      const s = await window.api.store.getSettings();
      this.state.enabled = !!s.petEnabled;
      this.state.config = { ...this.state.config, ...(s.petConfig || {}) };
      if (!this.state.config.frogSelected) {
        const cfg = { ...this.state.config, avatar: 'frog', frogSelected: true };
        try { await window.api.store.saveSettings({ petConfig: cfg }); }
        catch (e) { /* 本次仍显示奶蛙 */ }
        this.state.config = cfg;
      }
    } catch (e) { /* 读取失败用默认 */ }
    // 宠物会话：加载历史 + 会话记录（与智能助手同源存储，重新打开窗口可回放）
    await this.initSession();
    // 头像
    await this.loadAvatar();
    this.bindSpriteActions();
    // 模式初始化
    try {
      const st = await window.api.pet.getState();
      if (st && st.mode === 'chat') this.setMode('chat');
    } catch (e) { /* 忽略 */ }
    // 主进程模式切换通知
    if (window.api && window.api.pet && window.api.pet.onModeChanged) {
      window.api.pet.onModeChanged((m) => this.setMode(m));
    }
    // 陪伴式提醒：气泡承载到点提醒 / 时段汇总 / 完成反馈 / 正向鼓励
    this.initReminder();
    // 事件：手动拖动 + 点击/拖动区分（替代 -webkit-app-region:drag，透明窗口卡死修复）
    this.initDrag(document.getElementById('petBall'), {
      click: event => event.shiftKey ? this.setSpriteAction('act-happy', 1800) : this.openChat(),
      dblclick: () => window.api?.pet?.focusMain()
    });
    // 右键悬浮球：随时要一份「现在该做什么」（不受每时段一次的限制）
    const ballEl = document.getElementById('petBall');
    if (ballEl) {
      ballEl.addEventListener('contextmenu', (e) => { e.preventDefault(); this.nowFromBall(); });
      ballEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.openChat(); }
        if (e.key.toLowerCase() === 'l') this.setSpriteAction('act-happy', 1800);
      });
    }
    this.initDrag(document.getElementById('petChatHead'), { click: null, dblclick: null });
    document.getElementById('petChatMin').addEventListener('click', () => this.closeChat());
    const clearBtn = document.getElementById('petChatClear');
    if (clearBtn) clearBtn.addEventListener('click', () => this.clearHistory());
    document.getElementById('petSend').addEventListener('click', () => this.send());
    const input = document.getElementById('petInput');
    input.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this.send(); }
    });
    document.getElementById('petChat').addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !e.isComposing) this.closeChat();
    });
    // 进入聊天态时聚焦输入框
    if (this.mode === 'chat') input.focus();
  },

  /* ---------- 宠物会话（与智能助手一致：assistantSessions + assistantMessages 同源存储） ---------- */
  /** 加载 pet-chat 会话：全部消息 + 会话记录（含摘要）；无会话记录则幂等创建 */
  async initSession() {
    try {
      const msgs = await window.api.store.list('assistantMessages');
      this.state.messages = msgs.filter((m) => m.sessionId === 'pet-chat')
        .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
      const sessions = await window.api.store.list('assistantSessions');
      this.state.sessions = sessions.filter((s) => s.id === 'pet-chat' || s.sessionId === 'pet-chat');
      if (!this.state.sessions.length) {
        const now = new Date().toISOString();
        const s = await window.api.store.create('assistantSessions', { id: 'pet-chat', sessionId: 'pet-chat', title: '宠物对话', summary: { goals: [], decisions: [], pending: [] }, createdAt: now, updatedAt: now });
        this.state.sessions = [s];
      }
    } catch (e) { /* 历史加载失败不阻断（窗口仍可用，上下文从空开始） */ }
    this.state.loaded = true;
  },

  /** 记录消息：与智能助手 recordMessage 同格式（支持 kind/action/draft 等 extra），并同步内存态 */
  async recordMsg(role, content, extra = {}) {
    const msg = {
      sessionId: this.state.sessionId, role,
      kind: 'text', content: String(content || '').slice(0, 32000),
      createdAt: new Date().toISOString(), ...extra
    };
    try {
      const saved = await window.api.store.create('assistantMessages', msg);
      msg.id = saved.id;
    } catch (e) { /* 落库失败仍保留内存态 */ }
    this.state.messages.push(msg);
    // 刷新会话元信息（updatedAt；首条用户消息命名）
    const sess = this.state.sessions[0];
    if (sess) {
      const patch = { updatedAt: msg.createdAt };
      if ((sess.title === '宠物对话' || !sess.title) && role === 'user') patch.title = `宠物对话 · ${String(content).slice(0, 16)}`;
      try { await window.api.store.update('assistantSessions', sess.id, patch); } catch (e) { /* 忽略 */ }
      Object.assign(sess, patch);
    }
    return msg;
  },

  /** 回放单条历史（与智能助手 renderRecorded 一致：草案未保存标注） */
  renderRecorded(m) {
    if (m.role === 'user') { this.appendMsg('user', m.content); return; }
    if (m.kind === 'structured_draft' && !m.confirmed && m.draftStatus !== 'discarded') {
      this.appendMsg('ai', `${m.content}\n\n> ◇ 已保留为结构化草案，可回复“保存它”生成确认卡。`);
      return;
    }
    if (m.kind === 'draft' && !m.confirmed) {
      this.appendMsg('ai', `${m.content}\n\n> ⚠️ 该草案未保存（历史记录）`);
      return;
    }
    this.appendMsg('ai', m.content || '（空）');
  },

  /** 打开聊天态时回放历史（仅一次，之后消息走增量渲染） */
  renderHistory() {
    if (this._historyRendered) return;
    this._historyRendered = true;
    const body = document.getElementById('petChatBody');
    if (!body) return;
    body.innerHTML = '';
    if (!this.state.messages.length) {
      body.innerHTML = Assistant.welcomeMarkup();
      return;
    }
    this.state.messages.forEach((m) => this.renderRecorded(m));
    body.scrollTop = body.scrollHeight;
  },

  /** 清空宠物对话历史（消息 + 摘要重置） */
  async clearHistory() {
    if (!confirm('清空宠物对话的全部历史？此操作不可撤销。')) return;
    try {
      const msgs = await window.api.store.list('assistantMessages');
      for (const m of msgs.filter((x) => x.sessionId === 'pet-chat')) await window.api.store.remove('assistantMessages', m.id);
    } catch (e) { /* 忽略 */ }
    this.state.messages = [];
    this._historyRendered = false;
    const body = document.getElementById('petChatBody');
    if (body) body.innerHTML = Assistant.welcomeMarkup();
    const sess = this.state.sessions[0];
    if (sess) {
      sess.summary = { goals: [], decisions: [], pending: [] };
      try { await window.api.store.update('assistantSessions', sess.id, { summary: sess.summary }); } catch (e) { /* 忽略 */ }
    }
    App.toast('已清空宠物对话历史', 'ok');
  },

  /* 手动拖动：mousedown 记录起点 → 移动超阈值视为拖动（IPC 增量移动窗口）→ 未移动视为点击/双击 */
  initDrag(el, { click, dblclick }) {
    if (!el) return;
    let down = false, moved = false, sx = 0, sy = 0, lastUp = 0, clickTimer = null;
    const MOVE_THRESHOLD = 5;
    el.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      // 交互元素（输入框/按钮/消息卡片）不触发拖动，让用户能选文本/点按钮
      if (e.target.closest && e.target.closest('input, textarea, button, .msg, .persona-lead, select')) return;
      down = true; moved = false;
      sx = e.screenX; sy = e.screenY;
      el.classList.add('dragging');
      e.preventDefault();
    });
    window.addEventListener('mousemove', (e) => {
      if (!down) return;
      const dx = e.screenX - sx, dy = e.screenY - sy;
      if (!moved && (Math.abs(dx) > MOVE_THRESHOLD || Math.abs(dy) > MOVE_THRESHOLD)) moved = true;
      if (moved) {
        if (window.api && window.api.pet) window.api.pet.move(dx, dy);   // 增量移动（主进程 setPosition）
        sx = e.screenX; sy = e.screenY;
      }
    });
    window.addEventListener('mouseup', (event) => {
      if (!down) return;
      down = false;
      el.classList.remove('dragging');
      if (moved || !click) return;      // 拖动过或无需点击处理
      const now = Date.now();
      if (now - lastUp < 320) {         // 双击
        clearTimeout(clickTimer);
        lastUp = 0;
        if (dblclick) dblclick();
      } else {                          // 单击（延迟等双击判断）
        clearTimeout(clickTimer);
        clickTimer = setTimeout(() => click(event), 300);
        lastUp = now;
      }
    });
  },

  /* ---------- 陪伴式提醒气泡 ---------- */
  initReminder() {
    const api = window.api && window.api.reminder;
    if (!api || !api.onMessage) return;
    this.reminderApi = api;
    api.onMessage((msg) => this.showBubble(msg));
    const close = document.getElementById('petBubbleClose');
    const later = document.getElementById('petBubbleLater');
    const open = document.getElementById('petBubbleOpen');
    const now = document.getElementById('petBubbleNow');
    if (close) close.addEventListener('click', () => this.hideBubble());
    if (later) later.addEventListener('click', () => { this.hideBubble(); this.flashAnnounce('这条先记下了，想起时再看～'); });
    if (open) open.addEventListener('click', () => {
      this.hideBubble();
      try { api.openTasks(); } catch (e) { /* 主窗口未就绪 */ }
    });
    if (now) now.addEventListener('click', () => this.onNow());
    this.setNowState('idle');
    // 宠物首次出现 = 该时段首次打开，触发当天的时段汇总（每时段最多一次）
    if (api.interact) api.interact().catch(() => {});
    // 窗口重建时回放 10 分钟内最近一条，避免刚开机就错过提醒
    if (api.recent) api.recent().then((list) => {
      const last = (list || []).filter((m) => !m.silent).pop();
      if (last && Date.now() - new Date(last.at).getTime() < 10 * 60 * 1000) this.showBubble(last);
    }).catch(() => {});
  },

  /** 文本未变不写：避免 live region 被无关刷新重复播报，也避免 body 滚动位置抖动 */
  setText(el, value) {
    if (!el) return false;
    const v = value == null ? '' : String(value);
    if (el.textContent === v) return false;
    el.textContent = v;
    return true;
  },

  /** 唯一播报出口：一句话摘要，不逐行念 */
  announceFor(msg) {
    const el = document.getElementById('petBubbleAnnounce');
    if (!el || !msg) return;
    const lines = msg.lines || [];
    let text = '';
    if (msg.kind === 'feedback' || msg.kind === 'empty') {
      text = msg.title || '';
    } else if (lines.length) {
      text = `现在该做：${lines[0]}。共 ${lines.length} 项，详情见下方。`;
    } else {
      text = msg.title || '';
    }
    if (text && text !== this._lastAnnounce) {
      this._lastAnnounce = text;
      el.textContent = text;
    }
  },

  flashAnnounce(text) {
    const el = document.getElementById('petBubbleAnnounce');
    if (el) el.textContent = text;
  },

  showBubble(msg) {
    if (!msg) return;
    const box = document.getElementById('petBubble');
    if (!box) return;
    // 静默刷新只在气泡仍可见时更新内容，绝不把已收起的气泡重新弹出来
    if (msg.silent && box.classList.contains('hidden')) return;

    // 去重：同类同内容的重复推送 5 分钟内不再重弹（手动按钮不受此限）
    if (!msg.silent && !msg.manual) {
      const sig = `${msg.kind}|${msg.title}|${(msg.lines || []).join('|')}`;
      const nowTs = Date.now();
      if (this._lastSig && this._lastSig.sig === sig && nowTs - this._lastSig.at < 5 * 60 * 1000) {
        this._lastSig.at = nowTs;
        if (!box.classList.contains('hidden')) this.flashAck('刚看过啦');
        return;
      }
      this._lastSig = { sig, at: nowTs };
    }

    const icon = document.getElementById('petBubbleIcon');
    const title = document.getElementById('petBubbleTitle');
    const body = document.getElementById('petBubbleBody');
    const foot = document.getElementById('petBubbleFoot');
    if (icon) icon.textContent = msg.icon || '🌿';
    this.setText(title, msg.title || '');
    if (title) title.title = msg.title || '';

    // 内容层：只有行内容真的变了才重建，保留滚动位置
    const bodySig = (msg.lines || []).join('\u0001');
    if (body && bodySig !== this._bodySig) {
      const keep = msg.silent ? body.scrollTop : 0;
      const frag = document.createDocumentFragment();
      (msg.lines || []).forEach((line) => {
        const p = document.createElement('div');
        p.className = 'pet-bubble-line';
        p.textContent = line;
        frag.appendChild(p);
      });
      body.replaceChildren(frag);
      this._bodySig = bodySig;
      if (msg.silent) body.scrollTop = keep;
    }
    if (foot) {
      this.setText(foot, msg.foot || '');
      foot.hidden = !msg.foot;
    }

    this.bubbleMsg = msg;
    box.classList.remove('hidden');
    box.classList.toggle('quiet', !!msg.silent);
    if (!msg.silent) this.announceFor(msg);
    // 新内容 → 主 CTA 回到可点状态
    if (!msg.silent && (!this._nowBusy || msg.manual)) this.setNowState('idle');

    // 静默刷新只更新内容，不重新弹窗、不重置计时
    if (!msg.silent) {
      const action = { task: 'act-curious', digest: 'act-wave', feedback: 'act-cheer', empty: 'act-happy', advice: 'act-happy' }[msg.kind] || 'act-wave';
      this.setSpriteAction(action, msg.kind === 'feedback' ? 2200 : 1800);
      if (this.mode !== 'chat' && window.api && window.api.pet && window.api.pet.setMode) {
        try { window.api.pet.setMode('bubble'); } catch (e) { /* 忽略 */ }
      }
      clearTimeout(this._bubbleTimer);
      this._bubbleTimer = setTimeout(() => this.hideBubble(), msg.manual ? 20000 : 12000);
    }
  },

  /* ---------- 主 CTA「做什么」：手动要一份「现在该做什么」 ---------- */
  /** idle | loading | cooldown | error → 视觉与可点性同步，用 aria-disabled 保住焦点 */
  setNowState(state, label) {
    const btn = document.getElementById('petBubbleNow');
    const lab = document.getElementById('petBubbleNowLabel');
    if (!btn || !lab) return;
    btn.classList.remove('is-loading', 'is-cooldown', 'is-error');
    if (state === 'loading') {
      btn.classList.add('is-loading');
      btn.setAttribute('aria-disabled', 'true');
      this.setText(lab, '想一想…');
    } else if (state === 'cooldown') {
      btn.classList.add('is-cooldown');
      btn.setAttribute('aria-disabled', 'true');
      this.setText(lab, label || '刚看过');
    } else if (state === 'error') {
      btn.classList.add('is-error');
      btn.removeAttribute('aria-disabled');
      this.setText(lab, '重试');
    } else {
      btn.removeAttribute('aria-disabled');
      this.setText(lab, '做什么');
    }
    if (state !== 'loading' && this._nowStateTimer) {
      clearTimeout(this._nowStateTimer);
      this._nowStateTimer = null;
    }
  },

  /** 临时把按钮标签换成短反馈，1.6s 后回归常态（不改 aria-label，读屏仍念完整语义）
   *  announceText：false = 不占用 live region（避免覆盖刚播报的正文摘要）；字符串 = 用它播报 */
  flashAck(text, announceText) {
    const lab = document.getElementById('petBubbleNowLabel');
    if (!lab) return;
    clearTimeout(this._ackTimer);
    this.setText(lab, text);
    if (announceText !== false) this.flashAnnounce(announceText || text);
    this._ackTimer = setTimeout(() => {
      const btn = document.getElementById('petBubbleNow');
      if (!btn) return;
      if (btn.classList.contains('is-loading') || btn.classList.contains('is-cooldown') || btn.classList.contains('is-error')) return;
      this.setText(lab, '做什么');
    }, 1600);
  },

  async nowFromBall() {
    if (this._nowBusy) return;
    this.showBubble({ kind: 'advice', manual: true, icon: '💡', title: '正在查看待办和日程…', lines: [], foot: '' });
    await this.onNow();
  },

  async onNow() {
    if (this._nowBusy) return;
    const api = this.reminderApi || window.api?.reminder;
    if (!api?.whatNow) { this.flashAck('桌面版可用'); return; }
    const btn = document.getElementById('petBubbleNow');
    if (btn?.classList.contains('is-cooldown')) return;
    this._nowBusy = true;
    this._nowDismissed = false;
    clearTimeout(this._bubbleTimer);
    this.setNowState('loading');
    this.setSpriteAction('act-curious', 14000);
    try {
      const result = await api.whatNow();
      if (this._nowDismissed) return;
      if (result?.ok && result.message) {
        this.showBubble(result.message);
        this.flashAck('看好了', false);
      } else {
        this.setNowState('cooldown', '稍后再问');
        this.flashAnnounce(result?.error || '稍等一下，再试一次。');
        this._nowStateTimer = setTimeout(() => this.setNowState('idle'), 4000);
        this._bubbleTimer = setTimeout(() => this.hideBubble(), 12000);
        this.setSpriteAction('act-wave', 1200);
      }
    } catch {
      if (!this._nowDismissed) {
        this.setNowState('error');
        this.flashAnnounce('暂时没取到建议，可以重试。');
        this._bubbleTimer = setTimeout(() => this.hideBubble(), 12000);
        this.setSpriteAction('act-startle', 1100);
      }
    } finally {
      this._nowBusy = false;
      if (this._nowDismissed) this.setNowState('idle');
    }
  },

  hideBubble() {
    const box = document.getElementById('petBubble');
    if (box) box.classList.add('hidden');
    clearTimeout(this._bubbleTimer);
    if (this._nowBusy) this._nowDismissed = true;
    this.bubbleMsg = null;
    if (this.mode === 'bubble' && window.api && window.api.pet && window.api.pet.setMode) {
      try { window.api.pet.setMode('ball'); } catch (e) { /* 忽略 */ }
    }
  },

  setMode(mode) {
    this.mode = ['bubble', 'chat'].includes(mode) ? mode : 'ball';
    document.body.classList.toggle('pet-mode-bubble', this.mode === 'bubble');
    document.body.classList.toggle('pet-mode-chat', this.mode === 'chat');
    document.getElementById('petBall').classList.toggle('hidden', this.mode === 'chat');
    document.getElementById('petChat').classList.toggle('hidden', this.mode !== 'chat');
    if (this.mode === 'chat') {
      const input = document.getElementById('petInput');
      setTimeout(() => input && input.focus(), 120);
      this.renderHistory(); // 首次进入聊天态回放历史
      const body = document.getElementById('petChatBody');
      if (body) body.scrollTop = body.scrollHeight;
    }
  },

  openChat() {
    this.setMode('chat'); // 本地乐观切换（立即响应）
    if (window.api && window.api.pet && window.api.pet.openChat) {
      window.api.pet.openChat().catch(() => {}); // 主进程 resize 窗口（fire-and-forget）
    }
  },

  closeChat() {
    this.setMode('ball');
    if (window.api && window.api.pet && window.api.pet.closeChat) {
      window.api.pet.closeChat().catch(() => {});
    }
  },

  async loadAvatar() {
    const cfg = this.state.config;
    const avatar = cfg.avatar || 'frog';
    const ballImg = document.getElementById('petBallAvatar');
    const chatImg = document.getElementById('petChatAvatar');
    const inner = document.querySelector('#petBall .pet-ball-inner');
    // 'dragon' 是旧默认值，视作同一套光球形象（老配置无需迁移）
    const useSprite = avatar === 'sprite' || avatar === 'dragon';
    const useFrog = avatar === 'frog';
    if (inner) inner.classList.toggle('sprite-on', useSprite);
    if (ballImg) ballImg.hidden = useSprite || useFrog;
    document.getElementById('petSprite')?.toggleAttribute('hidden', !useSprite);
    document.getElementById('petFrog')?.toggleAttribute('hidden', !useFrog);
    chatImg?.parentElement.classList.toggle('frog-avatar', useFrog);
    if (useFrog) return;
    if (useSprite) {
      if (chatImg) chatImg.src = 'assets/pet/sprite.svg';
      return;
    }
    const apply = (src) => { if (ballImg) ballImg.src = src; if (chatImg) chatImg.src = src; };
    if (avatar === 'custom' && cfg.customPath && window.api.fs && window.api.fs.readImage) {
      const r = await window.api.fs.readImage(cfg.customPath);
      if (r && r.ok) { apply(r.dataUri); return; }
    }
    apply(avatar === 'xaihi-full' ? 'assets/pet/xaihi-full.png' : 'assets/pet/xaihi-half.png');
  },

  /* ---------- 光球：原地动作（窗口不位移） ---------- */
  bindSpriteActions() {
    const ball = document.getElementById('petBall');
    this.touchSprite();
    if (ball) {
      ball.addEventListener('mouseenter', () => this.setSpriteAction('act-startle', 900));
      ball.addEventListener('mousedown', () => this.setSpriteAction('act-happy', 1400));
      ball.addEventListener('click', () => this.touchSprite());
    }
    this._idleTimer = setInterval(() => {
      if (Date.now() - (this._lastSpriteTouch || 0) > 20000) {
        this.setSpriteAction('act-sleep', 12000);
      }
    }, 5000);
  },

  touchSprite() { this._lastSpriteTouch = Date.now(); },

  setSpriteAction(action, ms) {
    const actors = ['petSprite', 'petFrog', 'petChatFrog'].map(id => document.getElementById(id)).filter(Boolean);
    this.touchSprite();
    clearTimeout(this._spriteTimer);
    for (const actor of actors) {
      actor.classList.remove('act-wave', 'act-cheer', 'act-sleep', 'act-curious', 'act-startle', 'act-happy');
      if (action) actor.classList.add(action);
    }
    if (action) this._spriteTimer = setTimeout(() => actors.forEach(actor => actor.classList.remove(action)), ms || 1600);
  },

  /* ---------- 聊天（与 pet.js 应用内浮窗同构，能力完全一致） ---------- */
  appendMsg(role, content) {
    const body = document.getElementById('petChatBody');
    if (!body) return null; // 极端情况防护（DOM 销毁等）
    body.querySelector('.companion-welcome')?.remove();
    const div = document.createElement('div');
    div.className = `msg ${role}`;
    if (role === 'ai') div.innerHTML = App.markdown(content);
    else div.textContent = content;
    body.appendChild(div);
    body.scrollTop = body.scrollHeight;
    return div;
  },

  async send() {
    const input = document.getElementById('petInput');
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    this.setSpriteAction('act-curious', 3500);
    const petTarget = {
      renderMessage: (role, content) => this.appendMsg(role, content),
      record: (role, content, extra) => this.recordMsg(role, content, extra),
      scroll: () => { const b = document.getElementById('petChatBody'); if (b) b.scrollTop = b.scrollHeight; },
      // 关键：把宠物自己的会话（pet-chat 历史 + 摘要）交给 Agent 上下文系统，与主智能助手行为一致
      getSession: () => ({ sessionId: this.state.sessionId, sessions: this.state.sessions, messages: this.state.messages })
    };
    try {
      await window.Assistant.send(text, petTarget);
      this.setSpriteAction('act-happy', 1750);
    } catch (err) {
      this.appendMsg('ai', `> ⚠️ ${App.esc((err && err.message) || '请求失败')}`);
    }
  }
};

window.PetFloat = PetFloat;
if (typeof module !== 'undefined' && module.exports) module.exports = { PetFloat };

document.addEventListener('DOMContentLoaded', () => {
  if (window.PetFloat) PetFloat.init();
});
