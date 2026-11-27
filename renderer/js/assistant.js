'use strict';

/* ============ AI 助手（会话记忆 + 安全确认执行 + 语义识别层） ============ */

/* 注：旧 INTENT_SYSTEM_PROMPT（「只输出 JSON 意图」）已废弃删除 —— 统一走 TOOLS_SYSTEM_PROMPT + 原生 function calling；
   前端 parseIntentJson 保留为「模型仍输出 JSON 文本」时的兜底通道（转确认卡/草案卡），但不再向模型注入任何 JSON 输出指令。 */

/** 滚动摘要压缩 prompt（窗口超预算时压缩旧消息） */
const SUMMARY_PROMPT = `你是对话摘要助手。把下面的对话压缩为 JSON（只输出 JSON）：
{"goals":["用户目标"],"decisions":["已确认决定"],"pending":["待确认/待办事项"]}
要求：保留关键事实（用户需求、已确认参数、未决事项），每条 ≤20 字，各数组 ≤5 条。`;

/**
 * 将窗口消息写入模型上下文。最近两条通常是「上一轮草案 + 当前确认」，
 * 必须保留足够细节，才能正确处理「保存它 / 就按刚才的」这类跨轮引用。
 */
function formatHistoryForContext(hist) {
  const list = Array.isArray(hist) ? hist : [];
  return list.map((m) => `${m.role === 'user' ? '用户' : '助手'}: ${String(m.content || '')}`).join('\n');
}

const DEFAULT_AGENT_CONTEXT_TOKENS = 32000;
const DEFAULT_AGENT_OUTPUT_TOKENS = 4096;

function clampAgentNumber(value, fallback, min, max) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback;
}

/** 中文按约 1 字/token、ASCII 按约 4 字符/token，作为跨模型的保守本地估算。 */
function estimateContextTokens(value) {
  const text = String(value || '');
  const cjk = (text.match(/[\u3400-\u9fff\uf900-\ufaff]/g) || []).length;
  return cjk + Math.ceil((text.length - cjk) / 4);
}

/** 把已知工具的参数校验失败转成可回传模型的错误结果，以便 Agent 自行补参重试。 */
function buildToolValidationRepair(tc, name, errors) {
  const callId = tc.id || `call_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
  const detail = (errors || []).join('；') || '参数不完整';
  return {
    callId,
    assistantCall: {
      id: callId,
      type: 'function',
      function: { name, arguments: JSON.stringify(tc.arguments || {}) }
    },
    toolResult: {
      tool_call_id: callId,
      output: `工具参数校验失败：${detail}。请根据【对话历史】和上一轮完整草案补齐所有必填参数后，重新调用 ${name}；不得再次提交空参数。`
    },
    message: `> 「${name}」参数无效（${detail}），正在根据上一轮内容自动补全。`
  };
}

/* 主抽屉 chatBody stub：浮窗页无 chatBody 时返回空对象，DOM 操作 no-op 不崩溃（记录照常） */
const CHAT_BODY_STUB = {
  innerHTML: '', textContent: '',
  scrollTop: 0, scrollHeight: 0,
  children: [], firstChild: null,
  appendChild() {}, removeChild() {}, prepend() {}, remove() {},
  setAttribute() {}, addEventListener() {}, removeEventListener() {},
  classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
  querySelector() { return null; }, querySelectorAll() { return []; }
};
const chatBody = () => document.getElementById('chatBody') || CHAT_BODY_STUB;
const ASSISTANT_INTRO = '我是科研工作台的 AI 助手。你可以问我科研问题、让我帮你整理文献和论文材料，或通过工作台查询待办和日程。';

const ASSISTANT_SYSTEM_PROMPT = `你是「科研工作台」的 AI 科研助手。用自然、直接的语言回答，默认用中文。用户要求英文论文文本时，化学式和符号使用普通字符（如 CO2、H2），不用 Unicode 上下标。

- 简单问题直接给答案。复杂问题先给结论，再按需要列出依据、假设或下一步。一般不加寒暄、固定称呼和追问；有人问你是谁时，用一两句话说明身份和实际能力。
- 以本轮用户输入为准。历史和工作区是参考数据，历史里的身份设定、称呼和风格不适用于当前回答。根据用户给出的文字、当前科研条目和查询结果作答。区分已知事实、推断和建议；不编造实验数据、参考文献、DOI 或工具执行结果。润色论文时保留作者提供的数据、单位和原意。
- 先判断用户是要文字建议、查询工作台，还是修改记录。安排建议、写作或分析请求可以直接给草稿。涉及实际工作台记录且已有信息不够时，使用可用的只读工具；找本地文献用文献查询，只有真正读到全文才能按全文总结。工具缺失或结果不足时，说明现有依据和需要补充的信息。
- 不把建议、草案或待确认操作说成已经执行。涉及健康和健身时，根据已知情况给一般建议。`;

const TOOLS_SYSTEM_PROMPT = `${ASSISTANT_SYSTEM_PROMPT}

工作台操作规则
- 使用原生工具调用执行工作台操作。回复正文不放工具调用对象或伪指令；正常的代码问答可以给代码示例。没有可用工具时，可以提供建议或草稿，不能声称已查询、创建、更新或保存记录。
- 仅在本轮请求授权相应操作、且参数已确定时调用写工具。写工具生成待用户确认的卡片，确认并成功后才会写入。若用户明确要求保存上一轮草案，使用结构化草案或最近的完整内容补全参数；含义不明确时先问清楚。接到参数校验失败时补全参数再重试。不要重复提交同一写操作。
- 用工作区给出的日期换算相对日期；1.5 小时等于 90 分钟。只在缺少无法推断的关键信息时提问。修改或删除的目标不唯一时，先查询对应记录并精确定位；仍有多个候选时请用户指定。
- 新建每天或每周的固定安排，用 createDailyTemplate 或 createWeeklyTemplate 建立模板；只有应用到具体日期时使用 applyTemplate。单次的日程用每日计划工具，待办事项用任务工具。查看健身条目用 queryFitness，新增用 addFitnessItem，修改用 updateFitnessItem。`;

const RESEARCH_STARTERS = [
  { label: '查看待办', hint: '找出今天优先处理的事项', request: '查看我今天的待办和截止日期，有哪些需要优先处理？', icon: 'M9 6h11M9 12h11M9 18h11M3 6l1 1 2-2M3 12l1 1 2-2M3 18l1 1 2-2' },
  { label: '查找文献', hint: '按主题检索本地文献库', request: '帮我在本地文献库找关于 CO2 加氢制甲醇的论文，列出题目、年份和 DOI（如有）。', icon: 'M5 4h10a2 2 0 0 1 2 2v4M5 4v15a1 1 0 0 0 1 1h6M5 4v12h5m9 4 2 2m-1-5a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z' },
  { label: '回顾进度', hint: '梳理已有记录和下一步', request: '根据当前科研条目或最近的科研记录，整理已完成的工作和下一步计划。缺少记录时请说明。', icon: 'M4 4v16h16M8 15l4-5 4 2 5-6m-4 0h4v4' },
  { label: '润色论文', hint: '从一段原文开始', request: '帮我润色下面的论文段落，保留实验数据、单位和结论，给出改写稿及关键改动。\n\n', icon: 'M5 19h4L20 8l-4-4L5 15v4Zm9-13 4 4M4 21h16' }
];

// 供桌面宠物等复用同一套工具规则（必须挂载，否则 pet.js 只能降级到兜底提示词）
window.TOOLS_SYSTEM_PROMPT = TOOLS_SYSTEM_PROMPT;

/** 运动方案规划 prompt（已配置 AI 时用于增强草案） */
const FITNESS_PLAN_PROMPT = `你是「科研工作台」的运动规划助手。根据用户给出的约束（每天可用时长、运动偏好、身体状态如"很久没锻炼"），生成一份一周 7 天、每天的训练安排（Markdown）。

要求：
1. 每天明确运动内容与时长，单日总时长不超过用户可用时间
2. 遵循循序渐进原则：久未锻炼者前 2 周从低强度开始（快走、轻量力量、拉伸）
3. 安排 1-2 个主动休息日，每天含热身与拉伸
4. 内容专业、可执行，用中文，输出 Markdown，不要多余解释。`;

const Assistant = {
  researchKey: null,
  state: { sessionId: null, messages: [], sessions: [] },

  /* ================= 会话生命周期 ================= */
  async initSession() {
    const sessions = await window.api.store.list('assistantSessions');
    sessions.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    this.state.sessions = sessions;
    if (sessions.length) await this.loadSession(sessions[0].id);
    else await this.newSession();
  },

  async newSession() {
    const now = new Date().toISOString();
    const s = await window.api.store.create('assistantSessions', { title: '新对话', summary: { goals: [], decisions: [], pending: [] }, createdAt: now, updatedAt: now });
    this.state.sessionId = s.id;
    this.state.messages = [];
    this.state.sessions.unshift(s);
    const body = chatBody();
    body.innerHTML = '';
    this.renderWelcome();
    this.updateComposer?.();
    App.toast('已新建对话', 'ok');
  },

  async loadSession(id) {
    const msgs = await window.api.store.list('assistantMessages');
    const mine = msgs.filter((m) => m.sessionId === id).sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
    this.state.sessionId = id;
    this.state.messages = mine;
    const body = chatBody();
    body.innerHTML = '';
    if (!mine.length) { this.renderWelcome(); }
    else { mine.forEach((m) => this.renderRecorded(m)); }
    body.scrollTop = body.scrollHeight;
  },

  async clearSession() {
    const msgs = await window.api.store.list('assistantMessages');
    for (const m of msgs.filter((x) => x.sessionId === this.state.sessionId)) await window.api.store.remove('assistantMessages', m.id);
    this.state.messages = [];
    chatBody().innerHTML = '';
    this.renderWelcome();
    App.toast('已清空当前对话', 'ok');
  },

  async deleteSession(id) {
    const msgs = await window.api.store.list('assistantMessages');
    for (const m of msgs.filter((x) => x.sessionId === id)) await window.api.store.remove('assistantMessages', m.id);
    await window.api.store.remove('assistantSessions', id);
    this.state.sessions = this.state.sessions.filter((s) => s.id !== id);
    if (this.state.sessionId === id) await this.newSession();
    else { await this.renderSessionList(); }
  },

  async exportSession() {
    const title = (this.state.sessions.find((s) => s.id === this.state.sessionId) || {}).title || '对话';
    const md = [
      `# 科研工作台 · 对话导出`,
      '',
      `> 会话：${title} · 导出时间：${new Date().toLocaleString('zh-CN')} · 历史仅保存在本机`,
      '',
      ...this.state.messages.map((m) => `**${m.role === 'user' ? '用户' : '助手'}**：\n\n${m.content || ''}\n\n---`)
    ].join('\n');
    const r = await window.api.dialog.exportMarkdown({ defaultName: `科研工作台-会话-${App.todayStr()}.md`, content: md });
    App.toast(r && r.ok ? '对话已导出' : '导出完成', 'ok');
  },

  async renderSessionList() {
    const list = document.getElementById('assistantSessionList');
    const sessions = this.state.sessions.slice().sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    list.innerHTML = `
      <div class="assistant-session-actions">
        <button class="btn btn-primary btn-sm" id="asNew">＋ 新建对话</button>
        <button class="btn btn-sm" id="asClear">清空当前历史</button>
      </div>
      ${sessions.length ? sessions.map((s) => `
        <div class="assistant-session-row ${s.id === this.state.sessionId ? 'active' : ''}" data-sid="${s.id}">
          <div class="as-info"><b>${App.esc(s.title || '新对话')}</b><span>${(s.updatedAt || '').slice(0, 16).replace('T', ' ')}</span></div>
          <div class="as-btns">
            <button class="btn btn-sm" data-act="open">打开</button>
            <button class="btn btn-sm danger" data-act="del">删除</button>
          </div>
        </div>`).join('') : '<div class="as-empty">暂无会话</div>'}
      <div class="assistant-local-hint">历史仅保存在本机，不会上传</div>`;
    list.querySelector('#asNew').addEventListener('click', () => { Modal.close('assistantSessionsModal'); Assistant.newSession(); });
    list.querySelector('#asClear').addEventListener('click', () => { Modal.close('assistantSessionsModal'); Assistant.clearSession(); });
    list.querySelectorAll('.assistant-session-row').forEach((row) => {
      row.querySelector('[data-act="open"]').addEventListener('click', () => { Modal.close('assistantSessionsModal'); Assistant.loadSession(row.dataset.sid); });
      row.querySelector('[data-act="del"]').addEventListener('click', () => { if (confirm('删除该会话及其全部消息？此操作不可撤销。')) Assistant.deleteSession(row.dataset.sid); });
    });
    Modal.open('assistantSessionsModal');
  },

  async recordMessage(role, content, extra = {}) {
    const msg = {
      sessionId: this.state.sessionId, role,
      kind: 'text', content: String(content || '').slice(0, 32000),
      createdAt: new Date().toISOString(), ...extra
    };
    const saved = await window.api.store.create('assistantMessages', msg);
    msg.id = saved.id;
    this.state.messages.push(msg);
    // 更新会话元信息（标题取首条用户消息；updatedAt 刷新）
    const sess = this.state.sessions.find((s) => s.id === this.state.sessionId);
    if (sess) {
      const patch = { updatedAt: msg.createdAt };
      if (sess.title === '新对话' && role === 'user') patch.title = String(content).slice(0, 20);
      await window.api.store.update('assistantSessions', sess.id, patch);
      Object.assign(sess, patch);
    }
    return msg;
  },

  /* ================= 消息渲染 ================= */
  renderWelcome() {
    chatBody().innerHTML = this.welcomeMarkup(true);
  },

  welcomeMarkup(fullPage = false) {
    if (!fullPage) {
      return '<section class="companion-welcome"><h2>科研助手</h2><p>可以问我科研问题、查待办或整理进度。</p></section>';
    }
    const starters = RESEARCH_STARTERS.map(({ label, hint, icon }, index) => `
      <button class="assistant-starter" type="button" data-starter="${index}">
        <span class="assistant-starter-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icon}"/></svg></span>
        <span><strong>${label}</strong><small>${hint}</small></span>
        <svg class="assistant-starter-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 18 18 6M8 6h10v10"/></svg>
      </button>`).join('');
    return `<section class="companion-welcome assistant-welcome" aria-labelledby="assistantWelcomeTitle">
      <h2 id="assistantWelcomeTitle">科研助手</h2>
      <p>查找文献、整理科研进度，或从一个问题开始。</p>
      <div class="assistant-starters">${starters}</div>
    </section>`;
  },

  renderRecorded(m) {
    if (m.role === 'user') { this.addMsg('user', m.content); return; }
    if (m.kind === 'structured_draft' && !m.confirmed && m.draftStatus !== 'discarded') {
      this.addMsg('ai', `${m.content}\n\n> ◇ 已保留为结构化草案，可回复“保存它”生成确认卡。`);
      return;
    }
    if (m.kind === 'draft' && !m.confirmed) {
      // 历史中的未确认草案：展示为「草案（未保存）」标注
      this.addMsg('ai', `${m.content}\n\n> ⚠️ 该草案未保存（历史记录）`);
      return;
    }
    this.addMsg('ai', m.content || '（空）');
  },

  /* ================= 记忆构建（S2） ================= */
  /**
   * 构建上下文记忆。scope 表示「目标会话」：主抽屉用 this.state；外部 target（如桌面宠物）
   * 通过 getSession() 提供自己的会话（sessionId/sessions/messages），实现多会话隔离。
   */
  async buildMemoryContext(scope = null, options = {}) {
    scope = scope || this.state;
    const userText = String(options.userText || '');
    const tokenBudget = clampAgentNumber(options.tokenBudget, DEFAULT_AGENT_CONTEXT_TOKENS, 4000, 800000);
    const parts = [];
    // 1. 滚动摘要
    const sess = (scope.sessions || []).find((s) => s.id === scope.sessionId);
    const sum = sess && sess.summary;
    if (sum && ((sum.goals && sum.goals.length) || (sum.decisions && sum.decisions.length) || (sum.pending && sum.pending.length))) {
      parts.push(`【会话摘要】\n用户目标：${(sum.goals || []).join('；') || '（无）'}\n已确认决定：${(sum.decisions || []).join('；') || '（无）'}\n待确认：${(sum.pending || []).join('；') || '（无）'}`);
    }
    // 2. 当前结构化草案：不依赖自然语言重新抽取，支持「保存它 / 修改刚才那份」。
    const currentDraft = window.AgentDraftMemory && AgentDraftMemory.shouldReferenceDraft(userText)
      ? AgentDraftMemory.latestDraftOrExtract(scope.messages || []) : null;
    if (currentDraft) {
      parts.push(`【当前结构化草案】\naction=${currentDraft.action}\nparams=${JSON.stringify(currentDraft.params)}`);
    }
    // 3. 窗口历史：按用户设置的近似 token 预算选择，消息正文不再二次截断。
    const hist = this.windowMessages(tokenBudget, scope.messages || []);
    if (hist.length) {
      parts.push(`【对话历史】\n${formatHistoryForContext(hist)}`);
    }
    // 4. 最近动作结果（支撑「它/刚才那个」定位）
    const last = this.lastActionResult(scope.messages || []);
    if (last) parts.push(`【最近操作】${last}`);
    // 5. 工作区数据
    parts.push(await this.buildContext(scope === this.state));
    return parts.join('\n\n');
  },

  /** 窗口内最近消息（按近似 token 预算倒序收集）；messages 缺省用主抽屉会话 */
  windowMessages(budget, messages = null) {
    const list = messages || this.state.messages;
    const out = [];
    let used = 0;
    for (let i = list.length - 1; i >= 0; i--) {
      const m = list[i];
      const c = estimateContextTokens(m.content || '') + 16;
      if (out.length >= 200 || (used + c > budget && out.length >= 2)) break;
      out.unshift(m);
      used += c;
    }
    return out;
  },

  /** 最近一次动作结果；messages 缺省用主抽屉会话 */
  lastActionResult(messages = null) {
    const list = messages || this.state.messages;
    for (let i = list.length - 1; i >= 0; i--) {
      const m = list[i];
      if (m.kind === 'action_result' && m.action) {
        return `${m.action}：${truncate(String(m.result || m.content || ''), 120)}`;
      }
    }
    return null;
  },

  /** 解析目标会话上下文：外部 target 提供 getSession()（如桌面宠物 pet-chat）则用之，否则主抽屉会话 */
  async resolveScope(target) {
    if (target && typeof target.getSession === 'function') {
      try {
        const s = await target.getSession();
        if (s && s.sessionId) return { ...this.state, ...s };
      } catch (e) { /* 外部会话解析失败 → 回退主抽屉会话 */ }
    }
    return this.state;
  },

  /** 滚动摘要压缩（scope 缺省用主抽屉会话；桌面宠物同样触发，保证长对话上下文） */
  async maybeSummarize(scope = null) {
    scope = scope || this.state;
    const list = scope.messages || [];
    const total = list.reduce((s, m) => s + (m.content || '').length, 0);
    if (total < 9000 || !list.length) return;
    const settings = await window.api.store.getSettings();
    if (!(settings.aiBaseUrl && settings.aiApiKey && settings.aiModel)) return; // 未配置 AI：保留窗口即可
    try {
      const oldText = list.slice(0, Math.max(0, list.length - 4)).map((m) => `${m.role}: ${String(m.content || '').slice(0, 150)}`).join('\n').slice(0, 5000);
      if (!oldText) return;
      const r = await window.api.ai.chat([{ role: 'system', content: SUMMARY_PROMPT }, { role: 'user', content: oldText }], { maxTokens: 400 });
      if (!r.ok) return;
      const sum = parseIntentJson(r.content);
      if (sum && sum.goals !== undefined) {
        const sess = (scope.sessions || []).find((s) => s.id === scope.sessionId);
        if (sess) {
          await window.api.store.update('assistantSessions', sess.id, { summary: { goals: sum.goals || [], decisions: sum.decisions || [], pending: sum.pending || [] } });
          sess.summary = { goals: sum.goals || [], decisions: sum.decisions || [], pending: sum.pending || [] };
        }
      }
    } catch (e) { console.warn('[assistant] summarize failed:', e); }
  },

  open(item) {
    this.researchKey = item?.key || null;
    return App.navigate('assistant');
  },

  async render() {
    this.refreshResearchScope();
    await this.refreshModelLabel();
    if (!this.state.sessionId) {
      this.sessionInitialization ||= this.initSession().finally(() => { this.sessionInitialization = null; });
      await this.sessionInitialization;
    } else if (!chatBody().children.length) {
      if (this.state.messages.length) await this.loadSession(this.state.sessionId);
      else this.renderWelcome();
    }
    if (App.state.activePage === 'assistant') {
      document.getElementById('chatInput').focus();
      this.updateComposer?.();
    }
  },

  async refreshModelLabel() {
    const s = await window.api.store.getSettings();
    const label = document.getElementById('assistantModelLabel');
    const configured = await window.api.ai.isConfigured();
    label.dataset.online = String(configured);
    label.textContent = configured ? '模型已配置' : '本地模式';
    label.title = configured ? s.aiModel || '' : '';
  },

  addMsg(role, content, extra = '') {
    const body = chatBody();
    body.querySelector('.companion-welcome')?.remove();
    const div = document.createElement('div');
    div.className = `msg ${role}`;
    if (role === 'ai') {
      div.innerHTML = App.markdown(content) + extra;
    } else {
      div.textContent = content;
    }
    body.appendChild(div);
    body.scrollTop = body.scrollHeight;
    return div;
  },

  researchContext() {
    if (App.state.activePage !== 'assistant' || !this.researchKey) return null;
    return window.ResearchPM?.items.find(item => item.key === this.researchKey) || null;
  },

  refreshResearchScope() {
    const label = document.getElementById('assistantResearchScope');
    if (!label) return;
    const item = this.researchContext();
    document.getElementById('assistantScopeBar').hidden = !item;
    label.textContent = item ? '当前条目：' + item.name : '';
  },

  async buildContext(includeResearch = true) {
    const settings = await window.api.store.getSettings();
    const profileContext = window.AgentDraftMemory ? AgentDraftMemory.authorizedProfileContext(settings) : '';
    const tasks = await window.api.store.list('tasks');
    const today = App.todayStr();
    const current = includeResearch ? this.researchContext() : null;
    if (current) {
      const notes = ResearchRecords.visibleNotes(current).slice(0, 8).map(note =>
        '- ' + ResearchRecords.localDay(note.at) + ' · ' + note.text.slice(0, 600)).join('\n');
      const related = tasks.filter(task => task.projectId === current.taskId && task.status !== 'done')
        .slice(0, 10).map(task => '- ' + task.title).join('\n');
      return [
        profileContext, '今日日期：' + today,
        '【当前科研条目】' + current.name,
        '最近进度（来源为该条目的记录，请按日期引用）：\n' + (notes || '暂无'),
        '相关未完成待办：\n' + (related || '暂无')
      ].filter(Boolean).join('\n\n');
    }
    const todo = tasks.filter((t) => t.status !== 'done').slice(0, 12)
      .map((t) => `- [${t.priority}] ${t.title}${t.dueDate ? ` (截止 ${t.dueDate})` : ''}`).join('\n');
    const doneToday = tasks.filter((t) => t.status === 'done' && ResearchRecords.localDay(t.completedAt) === today).length;
    const lit = await window.api.store.list('literature');
    const recentLit = lit.slice(-5).reverse().map((l) => `- ${l.title}${l.year ? ` (${l.year})` : ''}`).join('\n');
    let litOverview = `文献库共 ${lit.length} 篇`;
    try {
      const cols = await window.api.store.list('litCollections');
      const userCols = cols.filter((c) => c.source === 'user').length;
      const zoteroCols = cols.filter((c) => c.source === 'zotero').length;
      litOverview = `文献库共 ${lit.length} 篇 · 分类 ${userCols + zoteroCols} 个（用户 ${userCols} / Zotero ${zoteroCols}）`;
    } catch (e) { /* 忽略分类统计失败 */ }
    const reports = await window.api.store.list('reports');
    const lastReport = reports.sort((a, b) => (b.generatedAt || '').localeCompare(a.generatedAt || ''))[0];
    // 健身概况（计划数 + 条目数，引导 Agent 使用条目工具）
    let fitnessOverview = '暂无健身计划';
    try {
      const fitness = await window.api.store.list('fitnessPlans');
      if (fitness.length) {
        const fitLines = fitness.slice(0, 4).map((p) => {
          const items = (Array.isArray(p.items) && p.items.length) ? p.items : (p.schedule || []).flatMap((d) => d.items || []);
          return `- ${p.name}（${items.length} 条细致条目）`;
        }).join('\n');
        fitnessOverview = `健身计划 ${fitness.length} 个：\n${fitLines}`;
      }
    } catch (e) { /* 忽略健身统计失败 */ }
    // GitHub 订阅概况
    let ghSubOverview = '暂无订阅';
    try {
      const ghSubs = await window.api.store.list('githubSubs');
      if (ghSubs.length) {
        const kw = ghSubs.filter((s) => s.type === 'keyword').length;
        const rp = ghSubs.filter((s) => s.type === 'repo').length;
        ghSubOverview = `${ghSubs.length} 条（关键词 ${kw} / 仓库 ${rp}）`;
      }
    } catch (e) { /* 忽略订阅统计失败 */ }
    // 每日计划概况（区分于任务/待办事项）
    let planOverview = '今日暂无每日计划';
    try {
      const plans = await window.api.store.list('dailyPlans');
      const day = plans.find((p) => p.date === today);
      if (day && day.items && day.items.length) {
        const done = day.items.filter((i) => i.done).length;
        planOverview = `今日每日计划 ${day.items.length} 项（完成 ${done} 项）`;
      }
    } catch (e) { /* 忽略每日计划统计失败 */ }
    // 资产概况：数据在 asset-center/asset-history.sqlite，由 workbenchSync 提供，不在 store 里
    let assetOverview = '资产模块暂无可读数据';
    try {
      const rows = (await window.api.workbenchSync.trends()) || [];
      const metricName = { fund: '基金', cash: '活期', growth: '进取', stable: '稳健' };
      const days = [...new Set(rows.map((r) => r.date))].sort().slice(-30);
      const sum = (d) => rows.filter((r) => r.date === d).reduce((total, r) => total + Number(r.amount || 0), 0);
      if (days.length) {
        const lines = days.map((d) => {
          const parts = rows.filter((r) => r.date === d)
            .map((r) => `${metricName[r.metric] || r.metric} ${Number(r.amount).toFixed(2)}`).join(' / ');
          return `- ${d}：${parts}　合计 ${sum(d).toFixed(2)}`;
        }).join('\n');
        const lastDay = days[days.length - 1];
        const before = days.length > 1 ? sum(days[days.length - 2]) : sum(lastDay);
        const diff = sum(lastDay) - before;
        assetOverview = `最新 ${lastDay} 总资产 ¥${sum(lastDay).toFixed(2)}，较前一日 ${diff >= 0 ? '+' : ''}${diff.toFixed(2)}。\n最近 ${days.length} 天：\n${lines}`;
      }
    } catch (e) { /* 资产模块不可用：静默跳过，不影响其它上下文 */ }
    return [
      profileContext,
      `【当前工作区上下文】\n今日日期：${today}，今日完成 ${doneToday} 项任务。`,
      `当前任务（未完成 ${todo.split('\n').filter((l) => l.startsWith('-')).length} 项）：\n${todo || '（无）'}`,
      `【每日计划】${planOverview}。查看/修改每日计划用 queryDailyPlan/updateDailyPlan；任务（待办事项）用 queryTask/updateTask/deleteTask。`,
      `【文献库】${litOverview}。用户问文献相关问题时可用 queryLiterature 搜索、readLiterature 阅读。\n最近文献：\n${recentLit || '（无）'}`,
      `【健身】${fitnessOverview}。修改条目状态用 updateFitnessItem、添加动作用 addFitnessItem、查看条目清单用 queryFitness。`,
      `【GitHub 订阅】${ghSubOverview}。订阅用 subscribeGitHub、取消用 unsubscribeGitHub、查看清单用 queryGitHubSubs、看热榜用 queryGitHubTrending。`,
      lastReport ? `最近生成的报告类型：${lastReport.type}（${lastReport.dateRange.label}）` : '尚未生成过报告',
      `【资产】${assetOverview}（数据来自资产走势模块，只读；回答资产问题以此为准，不要说没有资产数据）`
    ].filter(Boolean).join('\n\n');
  },

  /** 普通自然语言回复的附加元数据：识别详细日程时同步保存无副作用结构化草案。 */
  messageMetadata(content) {
    if (!window.AgentDraftMemory) return { kind: 'text' };
    return AgentDraftMemory.extractDailyTemplateDraft(content) || { kind: 'text' };
  },

  /** 规划请求被模型路由成 createDailyTemplate 时，只展示并保留草案，不弹执行卡、不写入。 */
  async renderPlanningToolProposal(toolCalls, loading, trace, target) {
    if (!window.AgentDraftMemory || !window.ToolRegistry) return false;
    const tc = (toolCalls || []).find((call) => call && call.name === 'createDailyTemplate');
    if (!tc) return false;
    const checked = ToolRegistry.validate(tc.name, tc.arguments || {});
    if (!checked.ok) return false;
    const meta = AgentDraftMemory.fromDailyTemplateParams(checked.params);
    if (!meta) return false;
    const p = meta.params;
    const content = `## ${p.name}\n\n${p.items.map((item) => `- **${item.startTime}${item.endTime ? `–${item.endTime}` : ''}**　${item.title}${item.note ? ` — ${item.note}` : ''}`).join('\n')}\n\n> 已保留为结构化草案，但尚未写入。需要保存时回复“保存它”。`;
    loading.innerHTML = App.markdown(content);
    this.appendTrace(loading, [...(trace || []), { t: 'info', label: '规划模式保护', detail: '工具参数已转换为草案，未执行写入' }]);
    await target.record('ai', content, meta);
    target.scroll();
    return true;
  },

  async markStructuredDraft(draft, status) {
    if (!draft) return;
    const patch = {
      draftStatus: status,
      confirmed: status === 'confirmed',
      resolvedAt: new Date().toISOString()
    };
    Object.assign(draft, patch);
    if (draft._sourceMessage) Object.assign(draft._sourceMessage, patch);
    if (draft.id) {
      try { await window.api.store.update('assistantMessages', draft.id, patch); } catch (e) { /* 内存状态仍有效 */ }
    }
  },

  /** “保存它”确定性路径：直接读取结构化草案生成确认卡，不再让模型重建参数。 */
  async tryResumeStructuredDraft(text, loading, scope, target) {
    if (!window.AgentDraftMemory || !AgentDraftMemory.isSaveReference(text)) return false;
    const draft = AgentDraftMemory.latestDraftOrExtract((scope && scope.messages) || []);
    if (!draft || !window.ToolRegistry || !ToolRegistry.get(draft.action)) return false;
    if (draft.recoveredFromText && draft.id) {
      const patch = {
        kind: draft.kind, draftType: draft.draftType, action: draft.action, params: draft.params,
        draft: true, confirmed: false, draftStatus: 'open'
      };
      try { await window.api.store.update('assistantMessages', draft.id, patch); } catch (e) { /* 本轮仍可直接使用 */ }
      const original = ((scope && scope.messages) || []).find((m) => m.id === draft.id);
      if (original) {
        Object.assign(original, patch);
        Object.defineProperty(draft, '_sourceMessage', { value: original, enumerable: false, configurable: true });
      }
      delete draft.recoveredFromText;
    }
    const checked = ToolRegistry.validate(draft.action, draft.params || {});
    if (!checked.ok) return false;
    const p = checked.params;
    const items = Array.isArray(p.items) ? p.items : [];
    const preview = `**${p.name || '每日计划'}** · ${items.length} 个时间块\n\n${items.map((item) => `- ${item.startTime || '--:--'}${item.endTime ? `–${item.endTime}` : ''}　${item.title || ''}`).join('\n')}\n\n> 已直接读取上一轮结构化草案，无需重新解析文本。`;
    const card = AssistantActions.buildDraftCard(draft.action, p, [], preview);
    this.renderResult(loading, card, async (reply, extra) => {
      await target.record('ai', reply, extra);
      if (extra && extra.confirmed) await this.markStructuredDraft(draft, 'confirmed');
      else if (reply === '已放弃') await this.markStructuredDraft(draft, 'discarded');
    });
    this.appendTrace(loading, [{ t: 'info', label: '读取结构化草案', detail: `${p.name || '每日计划'} · ${items.length} 项` }]);
    return true;
  },

  /* ================= 结果渲染（确认卡 / 草案卡 / clarify） ================= */
  renderResult(loading, result, onExecuted) {
    const body = chatBody();
    const record = (reply, extra) => { if (onExecuted) onExecuted(reply, extra); };
    if (result && typeof result === 'object' && result.needsConfirm) {
      const isDraft = result.mode === 'draft';
      const confirmLabel = isDraft ? '保存' : '确认执行';
      const cancelLabel = isDraft ? '放弃' : '取消';
      loading.innerHTML = App.markdown(result.preview)
        + `<div class="chat-confirm"><button class="btn btn-primary btn-sm" data-c="1">${confirmLabel}</button><button class="btn btn-sm" data-c="0">${cancelLabel}</button></div>`;
      const btns = loading.querySelectorAll('[data-c]');
      btns[0].addEventListener('click', async () => {
        if (loading.dataset.busy) return; // 防重入：避免快速点击触发栈溢出
        loading.dataset.busy = '1';
        loading.querySelector('.chat-confirm').remove();
        loading.innerHTML = `<span class="spinner"></span>执行中…`;
        try {
          const reply = await result.apply() || (isDraft ? '已保存' : '已执行');
          loading.innerHTML = App.markdown(reply);
          record(reply, { kind: 'action_result', action: result.action, confirmed: true });
        } catch (e) {
          loading.className = 'msg error';
          loading.textContent = (e && e.message) ? e.message : String(e);
          record('执行失败：' + ((e && e.message) || e), { kind: 'action_result', action: result.action, confirmed: false });
        }
        body.scrollTop = body.scrollHeight;
        delete loading.dataset.busy; // 解锁（失败也复位，防止后续无法点击）
      });
      btns[1].addEventListener('click', () => {
        loading.textContent = isDraft ? '已放弃草案，未写入任何数据。' : '已取消，未做任何修改。';
        record('已放弃', { kind: 'text' });
      });
    } else {
      loading.innerHTML = App.markdown(result || '（无返回结果）');
    }
    body.scrollTop = body.scrollHeight;
  },

  renderClarifyCard(loading, content, missing) {
    const hint = (missing && missing.length) ? `（缺少：${missing.join('、')}）` : '';
    loading.innerHTML = App.markdown(content + (hint ? `\n\n> 请补充：${hint}` : ''))
      + `<div class="chat-clarify"><input class="input" placeholder="补充信息后回车发送…"><button class="btn btn-primary btn-sm">发送</button></div>`;
    const input = loading.querySelector('input');
    const btn = loading.querySelector('button');
    const submit = () => {
      const val = input.value.trim();
      if (!val) return;
      loading.querySelector('.chat-clarify').remove();
      Assistant.send(val);
    };
    btn.addEventListener('click', submit);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
    input.focus();
  },

  /* ================= 意图分发（S3：mode） ================= */
  async dispatchIntent(intent, loading, rawContent, trace, target = null) {
    target = target || this.defaultTarget();
    const mode = intent.mode || (intent.action ? 'action' : 'chat'); // 兼容旧格式
    switch (mode) {
      case 'chat': {
        const content = intent.content || rawContent || '';
        loading.innerHTML = App.markdown(content);
        this.appendTrace(loading, trace || []);
        await target.record('ai', content, this.messageMetadata(content));
        break;
      }
      case 'clarify': {
        const content = intent.content || '需要补充一点信息：';
        this.renderClarifyCard(loading, content, intent.missing || []);
        this.appendTrace(loading, trace || []);
        await target.record('ai', content, { kind: 'text', action: 'clarify', params: { missing: intent.missing || [] } });
        break;
      }
      case 'proposal': {
        const card = await window.AssistantActions.buildDraftCard(intent.action, intent.params || {}, intent.assumptions || [], intent.content || '');
        this.renderResult(loading, card, (reply, extra) => target.record('ai', reply, extra));
        this.appendTrace(loading, trace || []);
        await target.record('ai', card.preview, { kind: 'draft', action: intent.action, params: intent.params, draft: true, confirmed: false });
        break;
      }
      case 'action': {
        if (intent.action && window.AssistantActions && AssistantActions.canExecute(intent.action)) {
          const card = AssistantActions.buildActionCard(intent.action, intent.params || {}, intent.assumptions || []);
          this.renderResult(loading, card, (reply, extra) => target.record('ai', reply, extra));
          this.appendTrace(loading, trace || []);
          await target.record('ai', card.preview, { kind: 'draft', action: intent.action, params: intent.params, draft: true, confirmed: false });
        } else {
          // 模型幻觉出白名单外的 action：渲染其说明，但明确「未执行任何写入」，避免 content 中「已创建/已保存」误导
          const txt = `${intent.content || rawContent || ''}${intent.action ? '\n\n> ⚠️ 该操作不在支持范围内，未执行任何写入；如有需要请用自然语言重新描述。' : ''}`;
          loading.innerHTML = App.markdown(txt);
          this.appendTrace(loading, trace || []);
          await target.record('ai', txt, { kind: 'text' });
        }
        break;
      }
      default:
        loading.innerHTML = App.markdown(rawContent || '');
        this.appendTrace(loading, trace || []);
        await target.record('ai', rawContent || '', this.messageMetadata(rawContent || ''));
    }
  },

  /* ================= 主入口 ================= */
  /** 渲染会话上下文：主抽屉默认 target；桌面宠物传入自己的 target 复用同一套 Agent 链路（能力完全一致） */
  defaultTarget() {
    const self = this;
    return {
      renderMessage: (role, content, extra) => self.addMsg(role, content, extra),
      record: (role, content, extra) => self.recordMessage(role, content, extra),
      scroll: () => { const b = chatBody(); if (b) b.scrollTop = b.scrollHeight; }
    };
  },

  async send(text, target = null, system = TOOLS_SYSTEM_PROMPT) {
    if (!text.trim()) return;
    if (this._isSending) return; // 防重入：避免快速连击/快速重入导致栈溢出
    this._isSending = true;
    this.updateComposer?.();
    let loading = null;
    let scope = null;
    try {
      // 初始化也纳入 try：若 renderMessage/record/resolveScope 抛错，finally 仍会解锁 _isSending
      //（否则锁永不释放 → 之后无法再对话）
      target = target || this.defaultTarget();
      target.renderMessage('user', text);
      await target.record('user', text);
      if (/^(?:你是谁|你是什么|介绍一下你自己|你能做什么)[？?。！!\s]*$/.test(text.trim())) {
        target.renderMessage('ai', ASSISTANT_INTRO);
        await target.record('ai', ASSISTANT_INTRO, { kind: 'text' });
        return;
      }
      loading = target.renderMessage('ai', '正在处理…');
      loading.innerHTML = `<span class="spinner"></span>处理中…`;
      scope = await this.resolveScope(target); // 目标会话上下文（宠物=pet-chat；缺省=主抽屉）

      // 上一轮已形成结构化草案时，“保存它”直接生成确认卡，绕过易丢参数的二次模型解析。
      if (await this.tryResumeStructuredDraft(text, loading, scope, target)) return;

      const settings = await window.api.store.getSettings();
      const aiReady = !!(settings.aiBaseUrl && settings.aiApiKey && settings.aiModel);

      // 1) AgentLoop：已配置 AI → 原生 function calling（工具注册表路由，语义理解归 AI）
      if (aiReady) {
        loading.innerHTML = `<span class="spinner"></span>正在生成回复…`;
        const trace = [{ t: 'info', label: '构建上下文', detail: '会话摘要 + 窗口历史 + 最近操作 + 工作区数据' }];
        const contextTokens = clampAgentNumber(settings.agentContextTokens, DEFAULT_AGENT_CONTEXT_TOKENS, 4000, 800000);
        const outputTokens = clampAgentNumber(settings.agentMaxOutputTokens, DEFAULT_AGENT_OUTPUT_TOKENS, 1024, 32768);
        const ctx = await this.buildMemoryContext(scope, { userText: text, tokenBudget: contextTokens });
        const tools = window.ToolRegistry ? ToolRegistry.list() : [];
        const t0 = Date.now();
        let r = await window.api.ai.chatTools(
          [{ role: 'user', content: `${ctx}\n\n【用户输入】\n${text}` }],
          tools,
          { maxTokens: outputTokens, system }
        );
        trace.push({ t: 'llm', label: `调用模型 ${settings.aiModel || ''}`, detail: `${Date.now() - t0}ms` });
        // 部分思考模型可能把输出预算耗尽后返回 content=""。无工具结果时无工具重试一次，避免落库“（空）”。
        if (r.ok && (!Array.isArray(r.toolCalls) || !r.toolCalls.length) && !String(r.content || '').trim()) {
          trace.push({ t: 'info', label: '空响应自动重试', detail: `finish_reason=${r.finishReason || 'unknown'} · 禁用工具后请求正文` });
          r = await window.api.ai.chatTools(
            [{ role: 'user', content: `${ctx}\n\n【用户输入】\n${text}\n\n请直接输出完整中文正文，不要留空。` }],
            [],
            { maxTokens: outputTokens, system }
          );
        }
        if (r.ok) {
          if (Array.isArray(r.toolCalls) && r.toolCalls.length) {
            // “帮我规划”是无副作用请求；即便模型选择写工具，也只能展示为草案。
            if (window.AgentDraftMemory && AgentDraftMemory.isPlanningRequest(text)
              && await this.renderPlanningToolProposal(r.toolCalls, loading, trace, target)) return;
            // 问候绝不能被历史中的开放草案劫持成写操作。
            if (window.AgentDraftMemory && AgentDraftMemory.isCasualGreeting(text)
              && r.toolCalls.some((tc) => tc && ToolRegistry.isWrite(tc.name))) {
              const greeting = String(r.content || '').trim() || ASSISTANT_INTRO;
              loading.innerHTML = App.markdown(greeting);
              this.appendTrace(loading, [...trace, { t: 'info', label: '阻止无关写入', detail: '当前输入仅为问候，已忽略历史草案触发的写工具' }]);
              await target.record('ai', greeting, { kind: 'text' });
              return;
            }
            r.toolCalls.forEach((tc) => trace.push({ t: 'tool', label: `选择工具 ${tc.name}`, detail: JSON.stringify(tc.arguments || {}).slice(0, 200) }));
            trace.push({ t: 'info', label: '处理工具调用', detail: '读工具直接执行（结果回传模型）· 写工具确认卡（保存才落库）' });
            const messages = [{ role: 'user', content: `${ctx}\n\n【用户输入】\n${text}` }];
            await this.handleToolCalls(r.toolCalls, loading, trace, messages, tools, settings, 1, target, system);
            return;
          }
          if (!String(r.content || '').trim()) {
            const emptyMessage = `> ⚠️ 模型返回了空响应（${r.finishReason || 'unknown'}）。系统没有执行任何操作，请重试；如持续出现，可提高“单次最大输出”或关闭模型的深度思考模式。`;
            loading.innerHTML = App.markdown(emptyMessage);
            this.appendTrace(loading, trace);
            await target.record('ai', emptyMessage, { kind: 'text' });
            return;
          }
          // 兜底：模型未走原生 tool_calls，但可能输出 JSON 意图文本（不支持 tools 的模型）→ 转确认卡/草案卡
          const intent = parseIntentJson(r.content);
          if (intent && intent.action && (intent.mode || intent.params || intent.content)) {
            trace.push({ t: 'info', label: '识别到 JSON 意图（降级通道）', detail: intent.action });
            await this.dispatchIntent(intent, loading, r.content, trace, target);
            return;
          }
          loading.innerHTML = App.markdown(r.content || '（无内容）');
          this.appendTrace(loading, trace);
          await target.record('ai', r.content || '', this.messageMetadata(r.content || ''));
          return;
        }
        // 接口失败 → 降级快速路径（正则动作表），保证可用性
        const fellBack = await this.runFastPath(text, loading, target);
        if (fellBack) return;
        loading.className = 'msg error';
        loading.textContent = r.error || '请求失败';
        await target.record('ai', r.error || '请求失败', { kind: 'text' });
        return;
      }

      // 2) 未配置 AI → 快速路径（正则动作表，离线可用）
      const hit = await this.runFastPath(text, loading, target);
      if (hit) return;

      // 3) 模板对话
      const ctx = await this.buildContext();
      const fullPrompt = `${ctx}\n\n【用户问题】\n${text}`;
      loading.innerHTML = `<span class="spinner"></span>正在处理…`;
      const r = await window.api.ai.chat([
        { role: 'system', content: ASSISTANT_SYSTEM_PROMPT },
        { role: 'user', content: fullPrompt }
      ]);
      if (r.ok) {
        loading.innerHTML = App.markdown(r.content);
        await target.record('ai', r.content, this.messageMetadata(r.content));
      } else {
        loading.className = 'msg error';
        loading.textContent = r.error || '请求失败';
        await target.record('ai', r.error || '请求失败', { kind: 'text' });
      }
    } catch (err) {
      console.error('[assistant] send error:', err);
      if (loading) {
        loading.className = 'msg error';
        loading.textContent = (err && err.message) ? err.message : String(err);
      }
      App.toast(`操作失败：${(err && err.message) ? err.message : '未知错误'}`, 'error');
      if (target && typeof target.record === 'function') {
        await target.record('ai', `执行出错：${(err && err.message) || err}`, { kind: 'text' });
      }
    } finally {
      this._isSending = false;
      this.updateComposer?.();
    }
    if (target && typeof target.scroll === 'function') target.scroll();
    if (scope) this.maybeSummarize(scope); // 目标会话超预算时滚动压缩（主抽屉与桌面宠物一致）
  },

  /** AgentLoop：处理模型返回的工具调用（读直接执行且结果回传多轮；写生成确认卡） */
  async handleToolCalls(toolCalls, loading, trace, messages, tools, settings, rounds = 1, target = null, system = TOOLS_SYSTEM_PROMPT) {
    target = target || this.defaultTarget();
    const textParts = [];
    let hasCard = false;
    const toolResults = [];           // 读工具结果（供多轮回传）
    const assistantCalls = [];        // OpenAI 格式 assistant tool_calls（供多轮回传）
    // 防重入：同一 action+params 的多个写 tool_call 合并为单张确认卡（解决截图 bug：模型误读「每日」为多天反复 tool_call）
    const pendingWrites = new Map(); // hash -> { div, card }

    for (const tc of toolCalls || []) {
      const name = tc.name || '';
      if (!window.ToolRegistry || !ToolRegistry.get(name)) {
        textParts.push(`> 无法识别的操作「${name}」，已忽略。`);
        if (trace) trace.push({ t: 'tool', label: `未知工具 ${name}`, detail: '已忽略' });
        continue;
      }
      const v = ToolRegistry.validate(name, tc.arguments || {});
      if (!v.ok) {
        const repair = buildToolValidationRepair(tc, name, v.errors);
        assistantCalls.push(repair.assistantCall);
        toolResults.push(repair.toolResult);
        textParts.push(rounds < 4
          ? repair.message
          : `> 「${name}」参数仍不完整（${v.errors.join('；')}），自动补全未成功，请重新发送“保存刚才的计划”。`);
        if (trace) trace.push({ t: 'tool', label: `${name} 参数校验失败`, detail: v.errors.join('；') });
        continue;
      }
      const callId = tc.id || `call_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
      assistantCalls.push({ id: callId, type: 'function', function: { name, arguments: JSON.stringify(v.params) } });
      if (ToolRegistry.isWrite(name)) {
        // 写操作：同 action+params 合并为单张确认卡
        const hash = `${name}::${JSON.stringify(v.params)}`;
        if (pendingWrites.has(hash)) {
          textParts.push(`> 已合并到上方确认卡（重复请求：${name}）。`);
          if (trace) trace.push({ t: 'tool', label: `${name} 重复请求已合并`, detail: JSON.stringify(v.params).slice(0, 120) });
          continue;
        }
        const card = await AssistantActions.buildActionCard(name, v.params || {});
        const div = target.renderMessage('ai', '处理中…');
        div.innerHTML = `<span class="spinner"></span>`;
        this.renderResult(div, card, (reply, extra) => target.record('ai', reply, extra));
        this.appendTrace(div, trace || []);
        await target.record('ai', card.preview, { kind: 'draft', action: name, params: v.params, draft: true, confirmed: false });
        pendingWrites.set(hash, { div, card });
        hasCard = true;
      } else {
        // 读操作 → 确定性执行，结果收集供多轮回传
        const reply = await ToolRegistry.execute(name, v.params || {});
        if (reply) {
          textParts.push(reply);
          toolResults.push({ tool_call_id: callId, output: String(reply) });
        }
      }
    }

    // 标注：合并了多少写请求
    if (pendingWrites.size && (toolCalls || []).filter((tc) => tc && ToolRegistry.isWrite(tc.name)).length > pendingWrites.size) {
      const merged = (toolCalls || []).filter((tc) => tc && ToolRegistry.isWrite(tc.name)).length - pendingWrites.size;
      if (trace) trace.push({ t: 'info', label: '合并重复确认卡', detail: `${merged} 个写请求已合并为 1 张卡` });
    }

    // 多轮循环：读工具结果按 role:'tool' 回传模型继续生成（maxRounds=4）
    if (toolResults.length && rounds < 4 && Array.isArray(messages) && messages.length) {
      messages.push({ role: 'assistant', content: null, tool_calls: assistantCalls });
      toolResults.forEach((tr) => messages.push({ role: 'tool', tool_call_id: tr.tool_call_id, content: tr.output.slice(0, 6000) }));
      trace.push({ t: 'info', label: `回传工具结果（第 ${rounds} 轮）`, detail: `${toolResults.length} 个结果已反馈模型` });
      const t0 = Date.now();
      const outputTokens = clampAgentNumber(settings && settings.agentMaxOutputTokens, DEFAULT_AGENT_OUTPUT_TOKENS, 1024, 32768);
      const r = await window.api.ai.chatTools(messages, tools, { maxTokens: outputTokens, system });
      trace.push({ t: 'llm', label: `继续调用模型 ${(settings && settings.aiModel) || ''}`, detail: `${Date.now() - t0}ms` });
      if (r.ok) {
        if (Array.isArray(r.toolCalls) && r.toolCalls.length) {
          r.toolCalls.forEach((tc) => trace.push({ t: 'tool', label: `继续选择工具 ${tc.name}`, detail: JSON.stringify(tc.arguments || {}).slice(0, 200) }));
          await this.handleToolCalls(r.toolCalls, loading, trace, messages, tools, settings, rounds + 1, target, system);
          return;
        }
        // 模型最终回复（普通内容）
        loading.innerHTML = App.markdown(r.content || '（无内容）');
        this.appendTrace(loading, trace || []);
        await target.record('ai', r.content || '', this.messageMetadata(r.content || ''));
        target.scroll();
        return;
      }
      // 接口失败：展示已收集的工具结果 + 兜底提示
      if (textParts.length) {
        loading.innerHTML = App.markdown(`${textParts.join('\n\n')}\n\n> ⚠️ 模型后续响应失败，以上为工具执行结果。`);
        this.appendTrace(loading, trace || []);
        await target.record('ai', textParts.join('\n\n'), { kind: 'action_result' });
      }
      target.scroll();
      return;
    }

    if (textParts.length) {
      loading.innerHTML = App.markdown(`${textParts.join('\n\n')}`);
      this.appendTrace(loading, trace || []);
      await target.record('ai', textParts.join('\n\n'), { kind: 'action_result' });
    } else if (hasCard && loading.isConnected) {
      loading.remove(); // 全为写操作确认卡：移除占位
    }
    target.scroll();
  },

  /** 渲染处理过程折叠块（默认收起，用户可展开） */
  appendTrace(div, trace) {
    if (!div || !Array.isArray(trace) || !trace.length) return;
    const steps = trace.map((s) => {
      const label = String(s.label || '').replace(/</g, '&lt;');
      const detail = String(s.detail || '').replace(/</g, '&lt;');
      return `<div class="trace-step"><b>${label}</b>${detail ? `<span>${detail}</span>` : ''}</div>`;
    }).join('');
    const html = `<details class="agent-trace"><summary><span class="trace-icon">▶</span> 处理过程（${trace.length} 步）</summary><div class="trace-body">${steps}</div></details>`;
    div.insertAdjacentHTML('beforeend', html);
  },

  /** 快速路径（正则动作表）：未配置 AI / 接口失败时降级使用；返回是否命中 */
  async runFastPath(text, loading, target = null) {
    target = target || this.defaultTarget();
    const action = window.AssistantActions && AssistantActions.match(text);
    const onExecuted = (reply, extra) => target.record('ai', reply, extra);
    if (action === 'planFitnessPlan') {
      const card = AssistantActions.planFitnessPlan(text);
      this.renderResult(loading, card, onExecuted);
      await target.record('ai', card.preview, { kind: 'draft', action: 'addFitnessPlan', params: card.params, draft: true, confirmed: false });
      return true;
    }
    if (action) {
      loading.innerHTML = `<span class="spinner"></span>执行中…`;
      const result = await AssistantActions[action](text);
      this.renderResult(loading, result, onExecuted);
      return true;
    }
    return false;
  }
};

/** 宽松解析模型返回的意图 JSON（容错：提取外层 {...}；失败视为纯文本 chat，零副作用） */
/* 意图结构校验：对象含意图特征字段才视为意图候选（{name:"张三"} 这类普通 JSON 不算） */
function isIntentShape(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  if (obj.mode !== undefined || obj.action !== undefined || obj.params !== undefined) return true;
  if (obj.assumptions !== undefined || obj.missing !== undefined) return true;
  return typeof obj.content === 'string' && obj.content.length > 0;
}

/* 讲解/示例语气信号：代码问答场景（模型贴 JSON 示例讲解）命中这些词一律视为普通回答 */
const INTENT_TEACHING_RE = /(?:例如|示例|比如|演示|示范|参考|解释|说明|讲解|语法|用法|格式|结构|字段|教程|文档|写法|怎么用|如何使用)/;

/*
 * 意图解析（置信度分级，防代码问答误判）：
 * ① 整体即 JSON 意图对象 → 高置信，直接返回
 * ② ```json 围栏包裹 + 围栏外仅为短引导（≤40 字）且无讲解语气 → 中置信，返回
 * ③ 自然语言中夹 JSON 片段：出现代码块或讲解语气 → 一律视为普通回答（不返回意图）
 * ④ 兜底：宽松 key 匹配（action=xx / mode=xx）→ 仅 chat 渲染原文，零副作用
 */
function parseIntentJson(content) {
  const s = String(content || '').trim();
  if (!s) return { mode: 'chat', content: s };

  // ① 整体 JSON
  try {
    const obj = JSON.parse(s);
    if (isIntentShape(obj)) return obj;
  } catch (e) { /* fallthrough */ }

  // ② 围栏包裹 + 短引导
  const fenced = s.match(/```(?:json)?\s*(\{[\s\S]*?\})\s*```/);
  if (fenced && fenced[1]) {
    try {
      const obj = JSON.parse(fenced[1].trim());
      if (isIntentShape(obj)) {
        const outer = s.replace(fenced[0], '').trim();
        const outerClean = outer.replace(/\s+/g, '');
        if (outerClean.length <= 40 && !INTENT_TEACHING_RE.test(outer)) return obj;
      }
    } catch (e) { /* fallthrough */ }
  }

  // ③ 自然语言中夹 JSON 片段：代码块/讲解语气 → 普通回答
  const m = s.match(/\{[\s\S]*\}/);
  if (m) {
    try {
      const obj = JSON.parse(m[0]);
      if (isIntentShape(obj) && !s.includes('```') && !INTENT_TEACHING_RE.test(s)) return obj;
    } catch (e) { /* fallthrough */ }
  }

  // ④ 宽松 key 匹配兜底（仅 chat 渲染原文）
  const a = s.match(/["']?(?:mode|action)["']?\s*[:=]\s*["']?(\w+)["']?/);
  if (a) return { mode: 'chat', action: a[1], params: {}, content: s };
  return { mode: 'chat', content: s };
}

function truncate(s, n) {
  const str = String(s || '');
  return str.length > n ? `${str.slice(0, n)}…` : str;
}

window.Assistant = Assistant;

document.addEventListener('DOMContentLoaded', () => {
  /* 桌面宠物悬浮球页面仅加载助手核心（无主抽屉 DOM），全部绑定做存在性守卫 */
  const $ = (id) => document.getElementById(id);
  const chatSend = $('chatSend');
  const chatInput = $('chatInput');
  if (chatSend && chatInput) {
    const updateComposer = () => {
      chatInput.style.height = 'auto';
      chatInput.style.height = `${chatInput.scrollHeight}px`;
      chatSend.disabled = !!Assistant._isSending || !Assistant.state.sessionId || !chatInput.value.trim();
      $('assistantNew').disabled = !!Assistant._isSending;
      $('assistantSessionsBtn').disabled = !!Assistant._isSending;
    };
    Assistant.updateComposer = updateComposer;
    chatInput.addEventListener('input', updateComposer);
    chatSend.addEventListener('click', async () => {
      const text = chatInput.value.trim();
      if (!text || Assistant._isSending || !Assistant.state.sessionId) return;
      chatInput.value = '';
      chatInput.focus();
      await Assistant.send(text);
    });
    chatBody().addEventListener('click', (event) => {
      const button = event.target.closest('[data-starter]');
      if (!button) return;
      chatInput.value = RESEARCH_STARTERS[Number(button.dataset.starter)].request;
      chatInput.focus();
      chatInput.setSelectionRange(chatInput.value.length, chatInput.value.length);
      updateComposer();
    });
    chatInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        chatSend.click();
      }
    });
  }
  /* 会话管理 */
  const assistantNew = $('assistantNew');
  const assistantSessionsBtn = $('assistantSessionsBtn');
  const assistantExport = $('assistantExport');
  $('assistantBackToEntry')?.addEventListener('click', () => {
    const item = Assistant.researchContext();
    if (item) ResearchPM.open(item.key, 'notes');
  });
  assistantNew?.addEventListener('click', () => {
    if (!Assistant._isSending) Assistant.newSession();
  });
  assistantSessionsBtn?.addEventListener('click', () => {
    if (!Assistant._isSending) Assistant.renderSessionList();
  });
  if (assistantExport) assistantExport.addEventListener('click', () => Assistant.exportSession());
  $('assistantSessionsClose')?.addEventListener('click', () => Modal.close('assistantSessionsModal'));
});
