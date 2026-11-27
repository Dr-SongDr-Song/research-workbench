'use strict';

/* ============ 待办事项 / 任务管理 ============ */
/* 月 / 周 / 日 / 列表 四视图；新增节点与样式类统一 tcv- 前缀，不依赖 index.html 改动。 */

/* ---------- 多视图常量与纯工具（模块私有） ---------- */
const TCV_VIEWS = ['gantt', 'month', 'week', 'day', 'list'];
const TCV_WEEK_NAMES = ['日', '一', '二', '三', '四', '五', '六'];
const TCV_FILTER_LABELS = { all: '全部', today: '今天', overdue: '已逾期', high: '高优先级', done: '已完成' };
const TCV_STATE_LABELS = { overdue: '已逾期', doing: '进行中', todo: '待办', done: '已完成' };
const TCV_STATE_SHORT = { overdue: '逾期', doing: '进行', todo: '待办', done: '完成' };
const TCV_PREF_VIEW = 'researchWB.tasks.view';
const TCV_PREF_ANCHOR = 'researchWB.tasks.anchor';
const TCV_PREF_GANTT_SPAN = 'researchWB.tasks.ganttSpan';

const TCV_VIEW_META = [
  {
    key: 'gantt', label: '甘特图', title: '甘特图：跨天规划与 DDL 并行时间线',
    icon: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" aria-hidden="true"><path d="M2 4h6M5 8h7M8 12h6"/><path d="M9.5 2v12" stroke-dasharray="1.5 1.5" opacity=".6"/></svg>'
  },
  {
    key: 'month', label: '月', title: '月视图：整月任务分布',
    icon: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="12" height="11" rx="2"/><path d="M2 6.5h12M6 6.5v7.5M10 6.5v7.5"/></svg>'
  },
  {
    key: 'week', label: '周', title: '周视图：一周七天任务',
    icon: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="12" height="11" rx="2"/><path d="M2 6.5h12M6 3v11M10 3v11"/></svg>'
  },
  {
    key: 'day', label: '日', title: '日视图：单日分组任务',
    icon: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="12" height="11" rx="2"/><path d="M2 6.5h12"/><rect x="4.5" y="8.5" width="7" height="3.6" rx="1" fill="currentColor" stroke="none" opacity=".5"/></svg>'
  },
  {
    key: 'list', label: '列表', title: '列表视图：筛选列表与统计',
    icon: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" aria-hidden="true"><path d="M5 4h9M5 8h9M5 12h9"/><circle cx="2.6" cy="4" r=".9" fill="currentColor" stroke="none"/><circle cx="2.6" cy="8" r=".9" fill="currentColor" stroke="none"/><circle cx="2.6" cy="12" r=".9" fill="currentColor" stroke="none"/></svg>'
  }
];

function tcvPad2(n) { return String(n).padStart(2, '0'); }
function tcvDateKey(d) { return `${d.getFullYear()}-${tcvPad2(d.getMonth() + 1)}-${tcvPad2(d.getDate())}`; }
function tcvParseKey(key) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ''));
  if (!m) return new Date();
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}
function tcvAddDays(key, n) {
  const d = tcvParseKey(key);
  d.setDate(d.getDate() + n);
  return tcvDateKey(d);
}
function tcvMondayOf(key) {
  const d = tcvParseKey(key);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); // 周一开头
  return tcvDateKey(d);
}
function tcvDaysInMonth(y, m) { return new Date(y, m + 1, 0).getDate(); }
function tcvShort(key) { const d = tcvParseKey(key); return `${d.getMonth() + 1}月${d.getDate()}日`; }
function tcvWeekday(key) { return `周${TCV_WEEK_NAMES[tcvParseKey(key).getDay()]}`; }
function tcvWeekRange(startKey) {
  const a = tcvParseKey(startKey);
  const endKey = tcvAddDays(startKey, 6);
  const b = tcvParseKey(endKey);
  const sameYear = a.getFullYear() === b.getFullYear();
  const left = `${sameYear ? '' : `${a.getFullYear()}年`}${tcvShort(startKey)}`;
  const right = `${sameYear ? '' : `${b.getFullYear()}年`}${tcvShort(endKey)}`;
  return `${left} – ${right}`;
}
function tcvState(t, today) {
  if (t.status === 'done') return 'done';
  if (t.dueDate && t.dueDate < today) return 'overdue';
  if (t.status === 'doing') return 'doing';
  return 'todo';
}
function tcvReadPref(key, fallback, validate) {
  try {
    const v = window.localStorage.getItem(key);
    return validate(v) ? v : fallback;
  } catch (e) { return fallback; }
}
function tcvWritePref(key, value) {
  try { window.localStorage.setItem(key, value); } catch (e) { /* 存储被禁用时静默降级 */ }
}

const Tasks = {
  filter: 'all',
  current: [],
  splitDraft: null,
  adding: false,
  calYear: null,
  calMonth: null,
  calSelected: null,

  /* 新增状态：视图、周/日视图锚点日期、动态注入节点的引用 */
  view: tcvReadPref(TCV_PREF_VIEW, 'month', (v) => TCV_VIEWS.indexOf(v) !== -1),
  calAnchor: tcvReadPref(TCV_PREF_ANCHOR, null, (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v))),
  ganttSpan: Number(tcvReadPref(TCV_PREF_GANTT_SPAN, '30', (v) => ['14', '30', '60', '365'].includes(String(v)))),
  ganttShowDone: false,
  viewBody: null,
  viewSwitch: null,

  async openFromPage(id, draft) {
    const ready = await App.navigate('tasks');
    if (ready && App.state.activePage === 'tasks') this.openEditor(id, draft);
  },

  async openInProject(id, projectId, milestoneId = null) {
    const tasks = await window.api.store.list('tasks');
    if (App.state.activePage !== 'projects' || Projects.activeId !== projectId) return;
    this.current = tasks;
    App.state.projectChoices = await ResearchRecords.list(window.api.store);
    if (App.state.activePage !== 'projects' || Projects.activeId !== projectId) return;
    this.renderProjectsSelect();
    this.openEditor(id, { projectId, milestoneId });
  },

  async render() {
    const d = new Date();
    const week = ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];
    document.getElementById('tasksDate').textContent = `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 · 周${week}`;

    this.current = await window.api.store.list('tasks');
    App.state.projectChoices = await ResearchRecords.list(window.api.store);
    App.state.projects = App.state.projectChoices.filter(item => item.source === 'project').map(item => item.raw);
    this.renderStats();
    this.renderList();
    this.renderProjectsSelect();
    this.renderCalendar();
  },

  renderStats() {
    const t = this.current;
    const today = App.todayStr();
    const strip = document.getElementById('taskStatStrip');
    const overdue = t.filter((x) => x.dueDate && x.dueDate < today && x.status !== 'done').length;
    const doneToday = t.filter((x) => x.status === 'done' && ResearchRecords.localDay(x.completedAt) === today).length;
    const doing = t.filter((x) => x.status === 'doing').length;
    strip.innerHTML = `
      <div class="stat-card"><div class="lbl">今日完成</div><div class="num hl-green">${doneToday}</div></div>
      <div class="stat-card"><div class="lbl">进行中</div><div class="num hl-blue">${doing}</div></div>
      <div class="stat-card"><div class="lbl">已逾期</div><div class="num hl-red">${overdue}</div></div>
      <div class="stat-card"><div class="lbl">任务总数</div><div class="num">${t.length}</div></div>`;
  },

  filtered() {
    const today = App.todayStr();
    if (this.calSelected) return this.current.filter((t) => t.dueDate === this.calSelected)
      .sort((a, b) => String(a.dueDate || '').localeCompare(String(b.dueDate || '')));
    return this.current
      .filter((t) => {
        switch (this.filter) {
          case 'today': return t.dueDate === today || (t.status !== 'done' && (!t.dueDate || t.dueDate <= today));
          case 'overdue': return t.dueDate && t.dueDate < today && t.status !== 'done';
          case 'high': return t.priority === 'high' && t.status !== 'done';
          case 'done': return t.status === 'done';
          default: return true;
        }
      })
      .sort((a, b) => {
        const order = { todo: 0, doing: 1, done: 2 };
        if (order[a.status] !== order[b.status]) return order[a.status] - order[b.status];
        const pr = { high: 0, medium: 1, low: 2 };
        if (pr[a.priority] !== pr[b.priority]) return pr[a.priority] - pr[b.priority];
        return (a.dueDate || '9999') < (b.dueDate || '9999') ? -1 : 1;
      });
  },

  renderList() {
    const list = document.getElementById('taskList');
    const items = this.filtered();
    const today = App.todayStr();
    if (items.length === 0) {
      list.innerHTML = this.calSelected
        ? `<div class="empty-tip">${App.esc(this.calSelected)} 暂无任务，可在月视图里点其他日期，或点「清除日期筛选」</div>`
        : `<div class="empty-tip">暂无任务，试试用「AI 添加」或新建任务</div>`;
      return;
    }
    list.innerHTML = items.map((t) => {
      const pName = App.projectName(t.projectId);
      const overdue = t.dueDate && t.dueDate < today && t.status !== 'done';
      const rarity = { high: 6, medium: 4, low: 2 }[t.priority] || 2;
      const rarityStars = Array.from({ length: rarity }, () => '<i></i>').join('');
      const planItems = t.aiSplit || (t.splitPlan && t.splitPlan.items) || [];
      const subs = planItems.length ? `
        <ul class="t-subs">${planItems.map((s, i) => `
          <li><span>${i + 1}. ${App.esc(typeof s === 'string' ? s : s.title)}</span></li>`).join('')}
        </ul>` : '';
      return `
      <div class="task-item priority-${t.priority} ${t.status === 'done' ? 'done' : ''}" data-id="${t.id}">
        <div class="t-check" data-act="toggle" title="标记完成">✓</div>
        <div class="t-main">
          <div class="t-title">${App.esc(t.title)}</div>
          <div class="t-meta">
            <span class="tag ${t.priority}">${App.priorityLabel(t.priority)}优先级</span>
            ${t.dueDate ? `<span class="tag ${overdue ? 'overdue' : ''}">${overdue ? '已逾期 · ' : '截止 '}${App.fmtDate(t.dueDate)}</span>` : ''}
            ${pName ? `<span class="tag project">项目 · ${App.esc(pName)}</span>` : ''}
            <span class="tag status">${t.status === 'todo' ? '待办' : t.status === 'doing' ? '进行中' : '已完成'}</span>
          </div>
          ${t.note ? `<div class="t-note muted">${App.esc(t.note)}</div>` : ''}
          ${subs}
        </div>
        <div class="t-actions">
          <button class="icon-btn plan-btn" data-act="split" title="拆解为执行步骤">拆解</button>
          ${t.status !== 'done' ? '<button class="icon-btn" data-act="focus" title="为这项待办计时">专注</button>' : ''}
          <button class="icon-btn" data-act="edit" title="编辑">编辑</button>
          <button class="icon-btn" data-act="del" title="删除">删除</button>
        </div>
      </div>`;
    }).join('');
  },

  async toggle(id) {
    const t = this.current.find((x) => x.id === id);
    if (!t) return;
    if (t.status === 'done') {
      await window.api.store.update('tasks', id, { status: 'todo', completedAt: null });
    } else {
      const next = t.status === 'todo' ? 'doing' : 'done';
      await window.api.store.update('tasks', id, {
        status: next,
        completedAt: next === 'done' ? new Date().toISOString() : null
      });
      if (next === 'done') {
        await window.api.store.create('activity', { date: App.todayStr(), taskId: id, action: '完成', content: `完成任务：${t.title}` });
      }
    }
    if (App.state.activePage === 'projects') await Projects.render();
    else this.render();
    window.Board && window.Board.invalidate();
  },

  renderProjectsSelect() {
    const sel = document.getElementById('tmProject');
    const items = App.state.projectChoices || [];
    sel.innerHTML = `<option value="">无</option>` + items.map((item) => `<option value="${App.esc(item.taskId)}">${App.esc(item.name)}${item.archived ? '（已归档）' : ''}</option>`).join('');
  },

  renderMilestoneSelect(projectId, selected) {
    const select = document.getElementById('tmMilestone');
    const project = App.state.projects.find((item) => item.id === projectId);
    const steps = project?.milestones || [];
    select.innerHTML = '<option value="">无</option>' +
      steps.map((step) => `<option value="${App.esc(step.id)}">${App.esc(step.name)}</option>`).join('');
    select.value = steps.some((step) => step.id === selected) ? selected : '';
    select.disabled = steps.length === 0;
  },

  async split(id) {
    const t = this.current.find((x) => x.id === id);
    if (!t) return;
    const taskId = await AgentTasks.start(`规划 · ${t.title}`, '理解任务目标与约束', {
      kind: 'task-planning', sourceRef: id, goal: `将「${t.title}」拆解为可执行且可验收的步骤`,
      steps: ['理解任务目标', '生成执行步骤', '检查步骤可执行性', '等待用户确认', '应用计划']
    });
    App.toast('正在生成可审核的执行计划…');
    try {
      await AgentTasks.update(taskId, 28, '生成执行步骤');
      const r = await window.api.ai.splitTask(t.title);
      if (!r.ok) throw new Error(r.error || '计划生成失败');
      const items = (r.items || []).filter(Boolean).slice(0, 8);
      if (items.length < 2) throw new Error('生成的执行步骤不足，请重试');
      const checks = this.checkPlan(items);
      await AgentTasks.update(taskId, 48, '检查步骤可执行性', { validation: checks });
      this.splitDraft = {
        taskId: id, agentTaskId: taskId, source: r.source,
        goal: r.goal || `完成「${t.title}」并形成可验收结果`,
        deliverable: r.deliverable || `${t.title}的完整交付成果与检查记录`,
        items
      };
      await AgentTasks.waitForConfirmation(taskId, '计划已生成，等待用户确认', {
        summary: `已生成 ${items.length} 个执行步骤，等待确认后应用。`,
        plan: { taskId: id, source: r.source, goal: this.splitDraft.goal, deliverable: this.splitDraft.deliverable, items }
      });
      this.openSplitPreview();
    } catch (error) {
      await AgentTasks.needsInput(taskId, '计划生成失败，需要用户处理', error.message);
      App.toast(error.message || '拆解失败', 'error');
    }
  },

  checkPlan(items) {
    return [
      { label: '至少包含 2 个执行步骤', passed: items.length >= 2 },
      { label: '每一步均包含明确动作', passed: items.every((item) => String(item).trim().length >= 6) },
      { label: '步骤数量适合人工审核', passed: items.length <= 8 }
    ];
  },

  openSplitPreview() {
    const draft = this.splitDraft;
    if (!draft) return;
    document.getElementById('splitGoal').value = draft.goal;
    document.getElementById('splitDeliverable').value = draft.deliverable;
    this.renderSplitSteps();
    Modal.open('splitPlanModal');
  },

  renderSplitSteps() {
    const box = document.getElementById('splitStepList');
    const items = this.splitDraft ? this.splitDraft.items : [];
    box.innerHTML = items.map((item, index) => `
      <div class="split-step-row" data-index="${index}">
        <b>${String(index + 1).padStart(2, '0')}</b>
        <input class="input" value="${App.esc(item)}" aria-label="步骤 ${index + 1}">
        <button class="step-move" data-move="up" title="上移">↑</button>
        <button class="step-move" data-move="down" title="下移">↓</button>
        <button class="step-remove" title="删除">✕</button>
      </div>`).join('');
    this.renderPlanChecks();
  },

  syncSplitInputs() {
    if (!this.splitDraft) return;
    this.splitDraft.goal = document.getElementById('splitGoal').value.trim();
    this.splitDraft.deliverable = document.getElementById('splitDeliverable').value.trim();
    this.splitDraft.items = [...document.querySelectorAll('#splitStepList input')].map((input) => input.value.trim()).filter(Boolean);
  },

  renderPlanChecks() {
    const checks = this.checkPlan(this.splitDraft ? this.splitDraft.items : []);
    document.getElementById('splitPlanChecks').innerHTML = checks.map((check) => `<span class="${check.passed ? 'passed' : 'failed'}">${check.passed ? '✓' : '!'} ${App.esc(check.label)}</span>`).join('');
  },

  async confirmSplit() {
    if (!this.splitDraft) return;
    this.syncSplitInputs();
    const draft = this.splitDraft;
    const parent = this.current.find((task) => task.id === draft.taskId);
    const checks = this.checkPlan(draft.items);
    if (!parent || checks.some((check) => !check.passed)) {
      this.renderPlanChecks();
      App.toast('请先修正未通过的计划检查项', 'error');
      return;
    }
    const mode = document.querySelector('input[name="splitApplyMode"]:checked').value;
    await AgentTasks.update(draft.agentTaskId, 82, '应用已确认的执行计划', { state: 'running', validation: checks });
    const splitPlan = { goal: draft.goal, deliverable: draft.deliverable, items: draft.items, mode, confirmedAt: new Date().toISOString() };
    if (mode === 'children') {
      for (const title of draft.items) {
        await window.api.store.create('tasks', {
          title, priority: parent.priority, dueDate: parent.dueDate, status: 'todo', completedAt: null,
          note: `源自任务：${parent.title}`, projectId: parent.projectId || null, milestoneId: parent.milestoneId || null, parentTaskId: parent.id, aiSplit: null
        });
      }
      await window.api.store.update('tasks', parent.id, { splitPlan, aiSplit: draft.items });
    } else if (mode === 'checklist') {
      await window.api.store.update('tasks', parent.id, { splitPlan, aiSplit: draft.items });
    } else {
      await window.api.store.update('tasks', parent.id, { splitPlan });
    }
    await AgentTasks.complete(draft.agentTaskId, '执行计划已确认并应用', { summary: `${draft.items.length} 个步骤已按“${mode === 'children' ? '独立子任务' : mode === 'checklist' ? '检查清单' : '只保存计划'}”方式保存。` }, checks);
    Modal.close('splitPlanModal');
    this.splitDraft = null;
    await this.render();
    window.Board && window.Board.invalidate();
    App.toast('执行计划已确认并应用', 'ok');
  },

  /* ---------- 任务日历：保留原有公开签名 ---------- */
  calDateStr(y, m, d) {
    return `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  },

  calInit() {
    if (this.calYear === null || this.calMonth === null) {
      const base = (this.view !== 'month' && this.calAnchor) ? tcvParseKey(this.calAnchor) : new Date();
      this.calYear = base.getFullYear();
      this.calMonth = base.getMonth();
    }
    if (!this.calAnchor) this.calAnchor = App.todayStr();
  },

  calShift(delta) {
    this.calInit();
    if (this.view === 'list') return; // 列表视图三个导航按钮已隐藏 / 禁用，直接安全返回
    if (this.view === 'gantt') {
      const step = this.ganttSpan === 365 ? 90 : Math.max(7, Math.floor(this.ganttSpan / 2));
      this.calAnchor = tcvAddDays(this.calAnchor, delta * step);
    } else if (this.view === 'month') {
      const d = new Date(this.calYear, this.calMonth + delta, 1);
      this.calYear = d.getFullYear();
      this.calMonth = d.getMonth();
    } else if (this.view === 'week') {
      this.calAnchor = tcvAddDays(this.calAnchor, delta * 7);
    } else if (this.view === 'day') {
      this.calAnchor = tcvAddDays(this.calAnchor, delta);
    }
    if (this.calAnchor) tcvWritePref(TCV_PREF_ANCHOR, this.calAnchor);
    this.renderCalendar();
  },

  calToday() {
    const now = new Date();
    this.calYear = now.getFullYear();
    this.calMonth = now.getMonth();
    this.calAnchor = App.todayStr();
    this.calSelected = null;
    tcvWritePref(TCV_PREF_ANCHOR, this.calAnchor);
    this.renderCalendar();
    this.renderList();
  },

  /* 视图调度器：注入 DOM → 更新切换器 / 标题 / 导航 → 渲染当前视图内容 */
  renderCalendar() {
    const box = document.getElementById('taskCalendar');
    if (!box) return;
    this.calInit();
    this.ensureViewDom();
    box.dataset.view = this.view;
    const { undated } = this.byDateMap();
    this.updateSwitch();
    this.updateNav(this.viewMetaText(undated));
    this.renderMonthGrid();
    if (this.viewBody) {
      if (this.view === 'gantt') this.viewBody.innerHTML = this.renderGantt();
      else if (this.view === 'week') this.viewBody.innerHTML = this.renderWeek();
      else if (this.view === 'day') this.viewBody.innerHTML = this.renderDay();
      else if (this.view === 'list') this.viewBody.innerHTML = this.renderListSummary();
      else this.viewBody.innerHTML = '';
    }
  },

  calSelect(date) {
    this.calSelected = this.calSelected === date ? null : date;
    this.renderCalendar();
    this.renderList();
    if (this.calSelected) {
      const list = document.getElementById('taskList');
      if (list && list.scrollIntoView) list.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  },

  /* ---------- 新增：视图基础设施 ---------- */
  byDateMap() {
    const map = {};
    let undated = 0;
    this.current.forEach((t) => {
      if (!t.dueDate) { undated += 1; return; }
      (map[t.dueDate] = map[t.dueDate] || []).push(t);
    });
    return { map, undated };
  },

  viewMetaText(undated) {
    const label = TCV_FILTER_LABELS[this.filter] || '全部';
    const selected = this.calSelected ? ` · 仅看 ${App.esc(this.calSelected)}` : '';
    return `共 ${this.current.length} 项任务 · ${undated} 项未设截止日期 · 筛选：${label}${selected}`;
  },

  ensureViewDom() {
    const box = document.getElementById('taskCalendar');
    if (!box) return;
    const head = box.querySelector('.tc-head');
    if (head && !head.querySelector('.tcv-switch')) {
      const sw = document.createElement('div');
      sw.className = 'tcv-switch';
      sw.setAttribute('role', 'tablist');
      sw.setAttribute('aria-label', '待办日历视图切换');
      sw.innerHTML = TCV_VIEW_META.map((v) => `
        <button type="button" class="tcv-tab" role="tab" data-view="${v.key}" aria-controls="tcv-view-body"
                aria-selected="false" tabindex="-1" title="${App.esc(v.title)}">
          <span class="tcv-ico" aria-hidden="true">${v.icon}</span><span class="tcv-tab-label">${v.label}</span>
        </button>`).join('');
      const actions = head.querySelector('.tc-actions');
      if (actions) head.insertBefore(sw, actions);
      else head.appendChild(sw);
    }
    this.viewSwitch = box.querySelector('.tcv-switch');

    if (!box.querySelector('.tcv-body')) {
      const body = document.createElement('div');
      body.className = 'tcv-body';
      body.id = 'tcv-view-body';
      body.setAttribute('role', 'tabpanel');
      body.setAttribute('aria-live', 'polite');
      const grid = document.getElementById('tcGrid');
      if (grid && grid.parentNode === box) box.insertBefore(body, grid.nextSibling);
      else box.appendChild(body);
    }
    this.viewBody = box.querySelector('.tcv-body');
    if (!box.dataset.view) box.dataset.view = this.view;
    this.bindViewEvents();
  },

  bindViewEvents() {
    const box = document.getElementById('taskCalendar');
    if (!box || box.dataset.tcvBound === '1') return;
    box.dataset.tcvBound = '1';

    /* 事件委托：切换器 / 状态勾选 / 日期筛选 / 任务条编辑 */
    box.addEventListener('click', (e) => {
      const tab = e.target.closest('.tcv-tab');
      if (tab) { Tasks.setView(tab.dataset.view); return; }
      const check = e.target.closest('.tcv-check');
      if (check) {
        if (check.dataset.id) Tasks.toggle(check.dataset.id);
        return;
      }
      const dayhead = e.target.closest('.tcv-dayhead');
      if (dayhead) { Tasks.calSelect(dayhead.dataset.date); return; }
      const ganttSpanBtn = e.target.closest('[data-gantt-span]');
      if (ganttSpanBtn) {
        Tasks.ganttSpan = Number(ganttSpanBtn.dataset.ganttSpan) || 30;
        tcvWritePref(TCV_PREF_GANTT_SPAN, String(Tasks.ganttSpan));
        Tasks.renderCalendar();
        return;
      }
      const ganttDoneBtn = e.target.closest('[data-gantt-done]');
      if (ganttDoneBtn) {
        Tasks.ganttShowDone = !Tasks.ganttShowDone;
        Tasks.renderCalendar();
        return;
      }
      const ganttBar = e.target.closest('.tcv-gantt-hit[data-id]');
      if (ganttBar) { if (Tasks.openEditor) Tasks.openEditor(ganttBar.dataset.id); return; }
      const card = e.target.closest('.tcv-card[data-id]');
      if (card) { if (Tasks.openEditor) Tasks.openEditor(card.dataset.id); return; }
    });

    /* 键盘：tablist 方向键 / Home / End / Enter / Space；任务条 Enter / Space 打开编辑 */
    box.addEventListener('keydown', (e) => {
      const tab = e.target.closest('.tcv-tab');
      if (tab) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          Tasks.setView(tab.dataset.view);
          return;
        }
        if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].indexOf(e.key) !== -1) {
          e.preventDefault();
          const tabs = [...box.querySelectorAll('.tcv-tab')];
          let idx = tabs.indexOf(tab);
          if (e.key === 'Home') idx = 0;
          else if (e.key === 'End') idx = tabs.length - 1;
          else idx = (idx + (e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1) + tabs.length) % tabs.length;
          tabs[idx].focus();
          Tasks.setView(tabs[idx].dataset.view);
          return;
        }
      }
      if (e.target.closest('.tcv-check')) return; // 交给按钮原生 click
      const chip = e.target.closest('.tc-task[data-id], .tcv-card[data-id]');
      if (chip && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        if (Tasks.openEditor) Tasks.openEditor(chip.dataset.id);
      }
    });
  },

  updateSwitch() {
    if (!this.viewSwitch) return;
    this.viewSwitch.querySelectorAll('.tcv-tab').forEach((btn) => {
      const active = btn.dataset.view === this.view;
      btn.classList.toggle('tcv-is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      btn.tabIndex = active ? 0 : -1;
    });
  },

  updateNav(meta) {
    const title = document.getElementById('tcTitle');
    const prev = document.getElementById('tcPrev');
    const next = document.getElementById('tcNext');
    const today = document.getElementById('tcToday');
    const clear = document.getElementById('tcClear');
    let main = '';
    let prevText = '‹ 上月';
    let nextText = '下月 ›';
    let todayText = '回到本月';
    if (this.view === 'gantt') {
      const isYear = this.ganttSpan === 365;
      const startKey = isYear ? this.calDateStr(tcvParseKey(this.calAnchor).getFullYear(), tcvParseKey(this.calAnchor).getMonth(), 1) : tcvAddDays(this.calAnchor, -3);
      const endKey = tcvAddDays(startKey, this.ganttSpan - 1);
      main = `甘特图 · ${isYear ? `${startKey.slice(0, 7)} – ${endKey.slice(0, 7)}` : `${tcvShort(startKey)} – ${tcvShort(endKey)}`}`;
      prevText = '‹ 向前'; nextText = '向后 ›'; todayText = '回到今天';
    } else if (this.view === 'month') {
      main = `${this.calYear} 年 ${this.calMonth + 1} 月`;
    } else if (this.view === 'week') {
      main = tcvWeekRange(tcvMondayOf(this.calAnchor));
      prevText = '‹ 上一周'; nextText = '下一周 ›'; todayText = '回到本周';
    } else if (this.view === 'day') {
      main = `${tcvShort(this.calAnchor)} ${tcvWeekday(this.calAnchor)}`;
      prevText = '‹ 上一天'; nextText = '下一天 ›'; todayText = '回到今天';
    } else {
      main = '任务列表';
      prevText = '‹ 上一页'; nextText = '下一页 ›'; todayText = '回到今天';
    }
    if (title) title.innerHTML = `${main} <small>${meta}</small>`;
    if (prev) prev.textContent = prevText;
    if (next) next.textContent = nextText;
    if (today) today.textContent = todayText;
    const isList = this.view === 'list';
    [prev, next, today].forEach((btn) => {
      if (!btn) return;
      btn.classList.toggle('hidden', isList); // 复用项目已有 .hidden { display:none !important }
      btn.disabled = isList;
    });
    if (clear) clear.classList.toggle('hidden', !this.calSelected);
    /* 上面的 textContent 会擦掉按钮里的 SVG，重新注入统一线性图标（refresh 幂等） */
    if (window.AppIcons && typeof window.AppIcons.refresh === 'function') window.AppIcons.refresh();
  },

  setView(view) {
    if (TCV_VIEWS.indexOf(view) === -1) return;
    const prev = this.view;
    if (prev !== view) {
      if ((view === 'week' || view === 'day') && (prev === 'month' || prev === 'list')) {
        const todayStr = App.todayStr();
        if (this.calSelected) {
          this.calAnchor = this.calSelected;
        } else if (prev === 'month') {
          const first = this.calDateStr(this.calYear, this.calMonth, 1);
          const last = this.calDateStr(this.calYear, this.calMonth, tcvDaysInMonth(this.calYear, this.calMonth));
          this.calAnchor = (todayStr >= first && todayStr <= last) ? todayStr : first;
        } else if (!this.calAnchor) {
          this.calAnchor = todayStr;
        }
      } else if (view === 'month' && this.calAnchor) {
        const d = tcvParseKey(this.calAnchor);
        this.calYear = d.getFullYear();
        this.calMonth = d.getMonth();
      }
      this.view = view;
      tcvWritePref(TCV_PREF_VIEW, view);
    }
    if (this.calAnchor) tcvWritePref(TCV_PREF_ANCHOR, this.calAnchor);
    this.renderCalendar();
    this.renderList();
  },

  /* ---------- 新增：月视图（保持原有 6×7 网格与点日期筛选行为） ---------- */
  taskChipHtml(t, cellKey, todayStr) {
    const state = tcvState(t, todayStr);
    const prio = ['high', 'medium', 'low'].indexOf(t.priority) !== -1 ? t.priority : 'medium';
    const dueText = t.dueDate ? `截止 ${t.dueDate}` : '未设截止日期';
    const tip = `${t.title} · ${dueText} · ${TCV_STATE_LABELS[state]} · ${App.priorityLabel(t.priority)}优先级，点击编辑`;
    return `
      <div class="tc-task tcv-p-${prio} ${t.status === 'done' ? 'tcv-is-done' : ''} ${state === 'overdue' ? 'tcv-is-overdue' : ''}"
           data-id="${App.esc(t.id)}" role="button" tabindex="0" title="${App.esc(tip)}" aria-label="${App.esc(tip)}">
        <button type="button" class="tcv-check" data-id="${App.esc(t.id)}"
                aria-pressed="${t.status === 'done'}" aria-label="切换完成状态：${App.esc(t.title)}" title="切换完成状态"></button>
        <span class="tcv-task-title">${App.esc(t.title)}</span>
        <span class="tcv-badge tcv-badge-mini tcv-s-${state}" title="${TCV_STATE_LABELS[state]}">${TCV_STATE_SHORT[state]}</span>
      </div>`;
  },

  renderMonthGrid() {
    const grid = document.getElementById('tcGrid');
    if (!grid) return;
    const y = this.calYear;
    const m = this.calMonth;
    const todayStr = App.todayStr();
    const offset = (new Date(y, m, 1).getDay() + 6) % 7; // 周一开头
    const { map } = this.byDateMap();
    const cells = [];
    for (let i = 0; i < 42; i++) {
      const cellDate = new Date(y, m, i - offset + 1);
      const key = this.calDateStr(cellDate.getFullYear(), cellDate.getMonth(), cellDate.getDate());
      const inMonth = cellDate.getMonth() === m;
      const list = map[key] || [];
      const isToday = key === todayStr;
      const overdue = list.some((t) => t.status !== 'done' && key < todayStr);
      const shown = list.slice(0, 2).map((t) => this.taskChipHtml(t, key, todayStr)).join('');
      const more = list.length > 2 ? `<span class="tc-more">还有 ${list.length - 2} 项</span>` : '';
      cells.push(`
        <div class="tc-cell ${inMonth ? '' : 'other'} ${isToday ? 'today' : ''} ${this.calSelected === key ? 'selected' : ''} ${list.length ? 'has-tasks' : ''} ${overdue ? 'has-overdue' : ''}" data-date="${key}">
          <div class="tc-cell-head"><span class="tc-day">${cellDate.getDate()}</span>${list.length ? `<span class="tc-count">${list.length}</span>` : ''}</div>
          <div class="tc-cell-body">${shown}${more}</div>
        </div>`);
    }
    grid.innerHTML = cells.join('');
  },

  /* ---------- 新增：周 / 日视图通用任务卡（标题 + 日期 + 状态 + 勾选） ---------- */
  taskCardHtml(t, compact) {
    const today = App.todayStr();
    const state = tcvState(t, today);
    const prio = ['high', 'medium', 'low'].indexOf(t.priority) !== -1 ? t.priority : 'medium';
    const dateText = t.dueDate ? `截止 ${App.fmtDate(t.dueDate)}` : '未设截止日期';
    const label = `${t.title}，${dateText}，${TCV_STATE_LABELS[state]}，${App.priorityLabel(t.priority)}优先级，点击编辑`;
    return `
      <div class="tcv-card tcv-p-${prio} tcv-s-${state} ${compact ? 'tcv-is-compact' : ''}" data-id="${App.esc(t.id)}"
           role="button" tabindex="0" aria-label="${App.esc(label)}">
        <button type="button" class="tcv-check" data-id="${App.esc(t.id)}"
                aria-pressed="${t.status === 'done'}" aria-label="切换完成状态：${App.esc(t.title)}" title="切换完成状态"></button>
        <div class="tcv-card-main">
          <div class="tcv-card-title">${App.esc(t.title)}</div>
          <div class="tcv-card-meta">
            <span class="tcv-date">${App.esc(dateText)}</span>
            <span class="tcv-badge tcv-s-${state}">${TCV_STATE_LABELS[state]}</span>
            <span class="tcv-prio">${App.priorityLabel(t.priority)}优先级</span>
          </div>
        </div>
      </div>`;
  },

  undatedSection() {
    const undated = this.current.filter((t) => !t.dueDate);
    const body = undated.length
      ? `<div class="tcv-undated-body">${undated.map((t) => this.taskCardHtml(t, true)).join('')}</div>`
      : '<div class="tcv-empty">全部任务均已设置截止日期</div>';
    return `
      <section class="tcv-undated ${undated.length ? '' : 'tcv-is-empty'}" aria-label="未设截止日期任务归集区">
        <h3 class="tcv-group-title"><span class="tcv-group-dot"></span>未设截止日期<span class="tcv-group-count">${undated.length}</span>
          <small>这些任务不落在具体日期，在此统一归集，不会在日历中消失</small></h3>
        ${body}
      </section>`;
  },

  /* ---------- 新增：周视图 ---------- */
  renderWeek() {
    const monday = tcvMondayOf(this.calAnchor);
    const todayStr = App.todayStr();
    const { map } = this.byDateMap();
    const days = Array.from({ length: 7 }, (_, i) => tcvAddDays(monday, i));
    const columns = days.map((key) => {
      const d = tcvParseKey(key);
      const list = map[key] || [];
      const isToday = key === todayStr;
      const isSelected = this.calSelected === key;
      return `
        <section class="tcv-week-col ${isToday ? 'tcv-is-today' : ''} ${isSelected ? 'tcv-is-selected' : ''}"
                 aria-label="${tcvWeekday(key)} ${tcvShort(key)}，${list.length} 项任务">
          <button type="button" class="tcv-dayhead" data-date="${key}"
                  aria-pressed="${isSelected}" title="点此只看 ${tcvShort(key)} 的任务">
            <span class="tcv-dow">${tcvWeekday(key)}</span>
            <span class="tcv-dnum">${tcvShort(key)}</span>
            ${isToday ? '<span class="tcv-today-tag">今天</span>' : ''}
            <span class="tcv-daycount" aria-label="${list.length} 项任务">${list.length}</span>
          </button>
          <div class="tcv-col-body">
            ${list.length ? list.map((t) => this.taskCardHtml(t, true)).join('') : '<div class="tcv-empty">无任务</div>'}
          </div>
        </section>`;
    }).join('');
    return `<div class="tcv-week" role="group" aria-label="周视图 ${App.esc(tcvWeekRange(monday))}">${columns}</div>${this.undatedSection()}`;
  },

  /* ---------- 新增：日视图 ---------- */
  renderDay() {
    const anchor = this.calAnchor;
    const todayStr = App.todayStr();
    const onDay = this.current.filter((t) => t.dueDate === anchor);
    const stateOf = (t) => tcvState(t, todayStr);
    const groups = [
      { key: 'overdue', label: '已逾期', hint: '截止日已过且尚未完成', tasks: onDay.filter((t) => stateOf(t) === 'overdue') },
      { key: 'doing', label: '进行中', hint: '', tasks: onDay.filter((t) => stateOf(t) === 'doing') },
      { key: 'todo', label: '待办', hint: '', tasks: onDay.filter((t) => stateOf(t) === 'todo') },
      { key: 'done', label: '已完成', hint: '', tasks: onDay.filter((t) => t.status === 'done') }
    ];
    const otherOverdue = this.current.filter((t) => t.dueDate && t.dueDate !== anchor && t.status !== 'done' && t.dueDate < todayStr);
    const doneCount = onDay.filter((t) => t.status === 'done').length;
    const groupHtml = (g, extra) => `
      <section class="tcv-group tcv-g-${g.key} ${extra || ''}">
        <h3 class="tcv-group-title"><span class="tcv-group-dot"></span>${g.label}<span class="tcv-group-count">${g.tasks.length}</span>${g.hint ? `<small>${g.hint}</small>` : ''}</h3>
        <div class="tcv-group-body">${g.tasks.length ? g.tasks.map((t) => this.taskCardHtml(t, false)).join('') : '<div class="tcv-empty">该分组暂无任务</div>'}</div>
      </section>`;
    const banner = `
      <div class="tcv-day-banner">
        <span class="tcv-day-big">${tcvShort(anchor)}</span>
        <span class="tcv-day-week">${tcvWeekday(anchor)}</span>
        ${anchor === todayStr ? '<span class="tcv-today-tag">今天</span>' : ''}
        <span class="tcv-day-sum">当天 ${onDay.length} 项 · 已完成 ${doneCount} 项${this.calSelected ? ` · 已筛选 ${App.esc(this.calSelected)}` : ''}</span>
      </div>`;
    return `<div class="tcv-day" role="group" aria-label="日视图 ${tcvShort(anchor)} ${tcvWeekday(anchor)}">
      ${banner}
      ${groups.map((g) => groupHtml(g)).join('')}
      ${otherOverdue.length ? groupHtml({ key: 'other-overdue', label: '其他日期已逾期', hint: '截止日在其他日期且尚未完成，在此提醒', tasks: otherOverdue }, 'tcv-is-other') : ''}
      ${this.undatedSection()}
    </div>`;
  },

  /* ---------- 新增：列表视图摘要（#taskList 仍是主内容） ---------- */
  renderListSummary() {
    const todayStr = App.todayStr();
    const t = this.current;
    const stats = [
      ['任务总数', t.length, 'tcv-is-total'],
      ['待办', t.filter((x) => x.status === 'todo').length, 'tcv-s-todo'],
      ['进行中', t.filter((x) => x.status === 'doing').length, 'tcv-s-doing'],
      ['已完成', t.filter((x) => x.status === 'done').length, 'tcv-s-done'],
      ['已逾期', t.filter((x) => x.dueDate && x.dueDate < todayStr && x.status !== 'done').length, 'tcv-s-overdue'],
      ['未设日期', t.filter((x) => !x.dueDate).length, 'tcv-s-none']
    ];
    const label = TCV_FILTER_LABELS[this.filter] || '全部';
    const selected = this.calSelected ? ` · 当前日期筛选 ${App.esc(this.calSelected)}（点「清除日期筛选」取消）` : '';
    return `
      <div class="tcv-summary" role="status">
        <div class="tcv-summary-grid">
          ${stats.map(([name, num, cls]) => `<div class="tcv-summary-item ${cls}"><b>${num}</b><span>${name}</span></div>`).join('')}
        </div>
        <p class="tcv-summary-note">日历已折叠为简要统计 · 当前筛选「${label}」作用于下方任务列表${selected} · 切换到甘特图 / 月 / 周 / 日视图可查看时间分布</p>
      </div>`;
  },

  /* ---------- 新增：轻量甘特图视图（跨天规划 + DDL 里程碑 + 全年视图） ---------- */
  renderGantt() {
    const todayStr = App.todayStr();
    const span = [14, 30, 60, 365].includes(this.ganttSpan) ? this.ganttSpan : 30;
    const isYear = span === 365;
    const anchorDate = tcvParseKey(this.calAnchor || todayStr);
    const startKey = isYear
      ? this.calDateStr(anchorDate.getFullYear(), anchorDate.getMonth(), 1)
      : tcvAddDays(this.calAnchor || todayStr, -3);
    const diffDays = (a, b) => Math.round((tcvParseKey(b) - tcvParseKey(a)) / 86400000);

    let totalDays = span;
    let colCount = span;
    let headCells = '';
    if (isYear) {
      const months = [];
      for (let i = 0; i < 12; i++) {
        const md = new Date(anchorDate.getFullYear(), anchorDate.getMonth() + i, 1);
        const dim = tcvDaysInMonth(md.getFullYear(), md.getMonth());
        months.push({ y: md.getFullYear(), m: md.getMonth() + 1, dim });
      }
      totalDays = months.reduce((acc, m) => acc + m.dim, 0);
      colCount = 12;
      const nowD = tcvParseKey(todayStr);
      headCells = months.map((m, idx) => {
        const isCur = m.y === nowD.getFullYear() && m.m === (nowD.getMonth() + 1);
        const label = (idx === 0 || m.m === 1) ? `${String(m.y).slice(2)}年${m.m}月` : `${m.m}月`;
        return `<div class="tcv-g-day tcv-g-monthcol ${isCur ? 'is-today' : ''}"><span>${label}</span></div>`;
      }).join('');
    } else {
      const days = Array.from({ length: span }, (_, i) => tcvAddDays(startKey, i));
      headCells = days.map((key, idx) => {
        const d = tcvParseKey(key);
        const isWeekend = d.getDay() === 0 || d.getDay() === 6;
        const isToday = key === todayStr;
        const showMonth = idx === 0 || d.getDate() === 1;
        const dense = span >= 60 && d.getDate() % 2 === 0 && !isToday && !showMonth;
        return `<div class="tcv-g-day ${isWeekend ? 'is-weekend' : ''} ${isToday ? 'is-today' : ''}" title="${key} ${tcvWeekday(key)}">
          ${showMonth ? `<em class="tcv-g-month">${d.getMonth() + 1}月</em>` : ''}
          <span>${dense ? '' : d.getDate()}</span>
        </div>`;
      }).join('');
    }
    const todayIdx = diffDays(startKey, todayStr);

    const allDated = this.current.filter((t) => t.dueDate || t.startDate);
    const visible = allDated
      .filter((t) => this.ganttShowDone || t.status !== 'done')
      .sort((a, b) => {
        const da = a.status === 'done' ? 1 : 0;
        const db = b.status === 'done' ? 1 : 0;
        if (da !== db) return da - db;
        const ka = a.dueDate || a.startDate || '9999-99-99';
        const kb = b.dueDate || b.startDate || '9999-99-99';
        return ka.localeCompare(kb);
      });
    const hiddenDoneCount = allDated.filter((t) => t.status === 'done').length;

    const scaleLabels = { 14: '近 2 周', 30: '近 1 月', 60: '近 2 月', 365: '全年' };
    const toolbar = `
      <div class="tcv-gantt-bar">
        <div class="tcv-gantt-scales" role="group" aria-label="甘特图时间跨度">
          ${[14, 30, 60, 365].map((n) => `<button type="button" class="tcv-gantt-scale ${span === n ? 'is-active' : ''}" data-gantt-span="${n}">${scaleLabels[n]}</button>`).join('')}
        </div>
        <div class="tcv-gantt-legend">
          <span><i class="tcv-g-dot is-high"></i>高优</span>
          <span><i class="tcv-g-dot is-medium"></i>中优</span>
          <span><i class="tcv-g-dot is-overdue"></i>已逾期</span>
          <span><i class="tcv-g-dot is-milestone"></i>仅截止日</span>
          ${hiddenDoneCount ? `<button type="button" class="tcv-gantt-toggle" data-gantt-done>${this.ganttShowDone ? '隐藏已完成' : `显示已完成 (${hiddenDoneCount})`}</button>` : ''}
        </div>
      </div>`;

    if (!visible.length) {
      return `${toolbar}<div class="tcv-gantt-empty">当前没有带日期的规划任务。点右上角「＋ 新建任务」设置开始/截止日期，即可在甘特图追踪推进节奏。</div>`;
    }

    const todayLinePct = todayIdx >= 0 && todayIdx < totalDays ? ((todayIdx + 0.5) / totalDays) * 100 : null;

    const rowsHtml = visible.map((t) => {
      const state = tcvState(t, todayStr);
      const due = t.dueDate || t.startDate;
      const hasExplicitStart = Boolean(t.startDate && t.dueDate && t.startDate <= t.dueDate);
      const isMilestone = !hasExplicitStart;
      let barStart = hasExplicitStart ? t.startDate : due;
      let barEnd = due;
      if (isMilestone && state !== 'done') {
        const leadDays = isYear ? 18 : 4;
        const leadStart = diffDays(todayStr, due) > 0
          ? (diffDays(todayStr, due) <= leadDays * 2 ? todayStr : tcvAddDays(due, -leadDays))
          : due;
        if (leadStart < due) barStart = leadStart;
      }

      const rawStartIdx = diffDays(startKey, barStart);
      const rawEndIdx = diffDays(startKey, barEnd);
      const inWindow = rawEndIdx >= 0 && rawStartIdx < totalDays;
      const clampStart = Math.max(0, rawStartIdx);
      const clampEnd = Math.min(totalDays - 1, rawEndIdx);
      const leftPct = (clampStart / totalDays) * 100;
      const minWidthPct = isYear ? 6 : (100 / totalDays);
      const widthPct = Math.min(100 - leftPct, Math.max(((clampEnd - clampStart + 1) / totalDays) * 100, minWidthPct));

      const rem = t.dueDate ? diffDays(todayStr, t.dueDate) : null;
      let badgeText = '';
      let badgeCls = 'is-normal';
      if (state === 'done') { badgeText = '已完成'; badgeCls = 'is-done'; }
      else if (rem !== null) {
        if (rem < 0) { badgeText = `逾期 ${-rem} 天`; badgeCls = 'is-overdue'; }
        else if (rem === 0) { badgeText = '今天截止'; badgeCls = 'is-today'; }
        else { badgeText = `剩 ${rem} 天`; badgeCls = rem <= 3 ? 'is-soon' : 'is-normal'; }
      }

      const tone = state === 'done' ? 'is-done' : state === 'overdue' ? 'is-overdue' : `p-${t.priority || 'medium'}`;
      const rangeTip = hasExplicitStart ? `${t.startDate} → ${t.dueDate}` : `截止 ${due}`;
      let trackInner = '';
      if (inWindow) {
        trackInner = `
          <button type="button" class="tcv-g-bar tcv-gantt-hit ${tone} ${isMilestone ? 'is-milestone-bar' : ''}"
                  data-id="${App.esc(t.id)}"
                  style="left:${leftPct.toFixed(3)}%;width:${widthPct.toFixed(3)}%"
                  title="${App.esc(t.title)} · ${rangeTip}（点击编辑）">
            <span class="tcv-g-bar-text">${App.esc(hasExplicitStart ? `${tcvShort(t.startDate)}–${tcvShort(t.dueDate)}` : `${tcvShort(due)} 截止`)}</span>
            ${isMilestone ? '<i class="tcv-g-diamond" aria-hidden="true"></i>' : ''}
          </button>`;
      } else {
        const after = rawEndIdx >= 0;
        const dir = after ? `${due}（窗口后） →` : `← ${due}（窗口前）`;
        trackInner = `<button type="button" class="tcv-g-offscreen ${after ? 'is-after' : 'is-before'} tcv-gantt-hit" data-id="${App.esc(t.id)}">${dir}</button>`;
      }

      return `
        <div class="tcv-g-row ${state === 'done' ? 'is-done' : ''}">
          <div class="tcv-g-info">
            <button type="button" class="tcv-check ${state === 'done' ? 'is-checked' : ''}" data-id="${App.esc(t.id)}" aria-label="切换完成状态"></button>
            <button type="button" class="tcv-g-title tcv-gantt-hit" data-id="${App.esc(t.id)}" title="${App.esc(t.title)} · ${rangeTip}">${App.esc(t.title)}</button>
            ${badgeText ? `<span class="tcv-g-badge ${badgeCls}">${badgeText}</span>` : ''}
          </div>
          <div class="tcv-g-track" style="--g-cols:${colCount}">
            ${todayLinePct !== null ? `<i class="tcv-g-todayline" style="left:${todayLinePct.toFixed(3)}%" aria-hidden="true"></i>` : ''}
            ${trackInner}
          </div>
        </div>`;
    }).join('');

    return `
      ${toolbar}
      <div class="tcv-gantt-wrap">
        <div class="tcv-g-head">
          <div class="tcv-g-info-head">规划事项 (${visible.length})</div>
          <div class="tcv-g-days" style="--g-cols:${colCount}">${headCells}</div>
        </div>
        <div class="tcv-g-rows">${rowsHtml}</div>
      </div>`;
  },

  async naturalAdd() {
    const input = document.getElementById('naturalTaskInput');
    const btn = document.getElementById('naturalAddBtn');
    const text = input.value.trim();
    if (!text) {
      App.toast('先写点内容，例如：下周三前交论文初稿（紧急）', 'info');
      input.focus();
      return;
    }
    if (this.adding) return;
    this.adding = true;
    btn.disabled = true;
    btn.textContent = '解析中…';
    try {
      let parsed;
      try { parsed = await window.api.ai.parseNaturalTask(text); }
      catch (e) { parsed = null; }
      if (!parsed || !String(parsed.title || '').trim()) {
        parsed = { title: text, dueDate: null, priority: 'medium', source: 'local' };
      }
      const payload = {
        title: String(parsed.title).trim(),
        priority: ['high', 'medium', 'low'].includes(parsed.priority) ? parsed.priority : 'medium',
        dueDate: /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.dueDate || '')) ? parsed.dueDate : null,
        status: 'todo', completedAt: null, note: '', projectId: null, aiSplit: null
      };
      const task = await window.api.store.create('tasks', payload);
      await window.api.store.create('activity', { date: App.todayStr(), taskId: task.id, action: '创建', content: `创建任务：${payload.title}` });
      input.value = '';
      const bits = [];
      if (payload.dueDate) bits.push(`截止 ${payload.dueDate}`);
      bits.push(`${App.priorityLabel(payload.priority)}优先级`);
      App.toast(`已添加「${payload.title}」（${bits.join(' · ')}${parsed.source === 'ai' ? ' · AI 解析' : ' · 本地解析'}）${parsed.hint ? ` · ${parsed.hint}` : ''}`, 'ok', 5000);
      await this.render();
      if (window.Board && window.Board.invalidate) window.Board.invalidate();
    } catch (error) {
      input.value = text;
      App.toast(`添加失败：${error.message}`, 'error', 5000);
    } finally {
      this.adding = false;
      btn.disabled = false;
      btn.textContent = 'AI 添加';
      input.focus();
    }
  }
};

/* ---------- 事件绑定 ---------- */
window.Tasks = Tasks;

document.addEventListener('DOMContentLoaded', () => {
  /* 幂等注入视图切换器与视图内容容器（不改 index.html） */
  Tasks.ensureViewDom();

  document.getElementById('naturalAddBtn').addEventListener('click', () => Tasks.naturalAdd());
  document.getElementById('naturalTaskInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); Tasks.naturalAdd(); }
  });

  /* 任务日历导航 */
  document.getElementById('tcPrev').addEventListener('click', () => Tasks.calShift(-1));
  document.getElementById('tcNext').addEventListener('click', () => Tasks.calShift(1));
  document.getElementById('tcToday').addEventListener('click', () => Tasks.calToday());
  document.getElementById('tcClear').addEventListener('click', () => {
    Tasks.calSelected = null;
    Tasks.renderCalendar();
    Tasks.renderList();
  });
  document.getElementById('tcGrid').addEventListener('click', (e) => {
    if (e.target.closest('.tcv-check')) return; // 状态勾选由 #taskCalendar 委托统一处理
    const taskBtn = e.target.closest('.tc-task');
    if (taskBtn) { if (Tasks.openEditor) Tasks.openEditor(taskBtn.dataset.id); return; }
    const cell = e.target.closest('.tc-cell');
    if (cell) Tasks.calSelect(cell.dataset.date);
  });

  document.getElementById('taskFilter').addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    document.querySelectorAll('#taskFilter .seg-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    Tasks.filter = btn.dataset.f;
    Tasks.renderList();
    Tasks.renderCalendar(); // 让标题小字中的「当前筛选」与列表视图摘要同步
  });

  document.getElementById('taskList').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const item = e.target.closest('.task-item');
    const id = item.dataset.id;
    const act = btn.dataset.act;
    if (act === 'toggle') await Tasks.toggle(id);
    else if (act === 'split') await Tasks.split(id);
    else if (act === 'focus') Time.forTask(Tasks.current.find((task) => task.id === id));
    else if (act === 'edit') openTaskEditor(id);
    else if (act === 'del') {
      if (confirm('确定删除该任务？')) {
        await window.api.store.remove('tasks', id);
        App.toast('已删除', 'ok');
        Tasks.render();
        window.Board && window.Board.invalidate();
      }
    }
  });

  document.getElementById('openTaskModal').addEventListener('click', () => openTaskEditor(null));

  document.getElementById('splitAddStep').addEventListener('click', () => {
    Tasks.syncSplitInputs();
    Tasks.splitDraft.items.push('填写新的可执行步骤及完成标准');
    Tasks.renderSplitSteps();
  });
  document.getElementById('splitStepList').addEventListener('input', () => { Tasks.syncSplitInputs(); Tasks.renderPlanChecks(); });
  document.getElementById('splitStepList').addEventListener('click', (event) => {
    const row = event.target.closest('.split-step-row');
    if (!row || !Tasks.splitDraft) return;
    Tasks.syncSplitInputs();
    const index = Number(row.dataset.index);
    if (event.target.closest('.step-remove')) Tasks.splitDraft.items.splice(index, 1);
    const move = event.target.closest('[data-move]')?.dataset.move;
    if (move === 'up' && index > 0) [Tasks.splitDraft.items[index - 1], Tasks.splitDraft.items[index]] = [Tasks.splitDraft.items[index], Tasks.splitDraft.items[index - 1]];
    if (move === 'down' && index < Tasks.splitDraft.items.length - 1) [Tasks.splitDraft.items[index + 1], Tasks.splitDraft.items[index]] = [Tasks.splitDraft.items[index], Tasks.splitDraft.items[index + 1]];
    if (event.target.closest('.step-remove') || move) Tasks.renderSplitSteps();
  });
  document.getElementById('splitCancel').addEventListener('click', async () => {
    if (Tasks.splitDraft) await AgentTasks.cancel(Tasks.splitDraft.agentTaskId, '用户取消了计划应用');
    Tasks.splitDraft = null;
    Modal.close('splitPlanModal');
  });
  document.getElementById('splitConfirm').addEventListener('click', () => Tasks.confirmSplit());

  /* 任务弹窗 */
  document.getElementById('tmCancel').addEventListener('click', () => Modal.close('taskModal'));
  document.getElementById('tmProject').addEventListener('change', (event) => Tasks.renderMilestoneSelect(event.target.value));
  document.getElementById('tmSave').addEventListener('click', async () => {
    const title = document.getElementById('tmTitle').value.trim();
    if (!title) { App.toast('请填写任务标题', 'error'); return; }
    const id = document.getElementById('taskModal').dataset.editingId;
    const startDate = document.getElementById('tmStart')?.value || null;
    const dueDate = document.getElementById('tmDue').value || null;
    if (startDate && dueDate && startDate > dueDate) {
      App.toast('开始日期不能晚于截止日期', 'error');
      return;
    }
    const payload = {
      title,
      priority: document.getElementById('tmPriority').value,
      startDate,
      dueDate,
      remindAt: document.getElementById('tmRemind').value || null,
      projectId: document.getElementById('tmProject').value || null,
      milestoneId: document.getElementById('tmMilestone').value || null,
      note: document.getElementById('tmNote').value.trim()
    };
    if (id) {
      await window.api.store.update('tasks', id, payload);
      App.toast('任务已更新', 'ok');
    } else {
      await window.api.store.create('tasks', { ...payload, status: 'todo', completedAt: null, aiSplit: null });
      await window.api.store.create('activity', { date: App.todayStr(), action: '创建', content: `创建任务：${payload.title}` });
      App.toast('任务已创建', 'ok');
    }
    Modal.close('taskModal');
    if (App.state.activePage === 'projects') await Projects.render();
    else if (App.state.activePage === 'board' && window.Board) await Board.render();
    else Tasks.render();
    window.Board && window.Board.invalidate();
  });

  function openTaskEditor(id, draft = {}) {
    const t = id ? Tasks.current.find((x) => x.id === id) : draft;
    if (!t) {
      App.toast('任务已不存在', 'error');
      return;
    }
    document.getElementById('taskModalTitle').textContent = id ? '编辑任务' : '新建任务';
    document.getElementById('taskModal').dataset.editingId = id || '';
    document.getElementById('tmTitle').value = t.title || '';
    document.getElementById('tmPriority').value = t.priority || 'medium';
    if (document.getElementById('tmStart')) document.getElementById('tmStart').value = t.startDate || '';
    document.getElementById('tmDue').value = t.dueDate || '';
    document.getElementById('tmRemind').value = t.remindAt || '';
    document.getElementById('tmProject').value = t.projectId || '';
    Tasks.renderMilestoneSelect(t.projectId, t.milestoneId);
    document.getElementById('tmNote').value = t.note || '';
    Modal.open('taskModal');
    document.getElementById('tmTitle').focus();
  }

  /* 供日历里的任务条复用编辑弹窗 */
  Tasks.openEditor = openTaskEditor;
});
