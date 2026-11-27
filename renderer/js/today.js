'use strict';

const TodayResearch = {
  templates: {
    literature: {
      title: '文献检索与精读',
      outcome: '把检索结果整理成可回溯的证据',
      note: '研究问题与检索范围：\n检索式与纳入标准：\nDOI / Zotero 条目：\n关键证据（页码、图表或段落）：\n完成标准：整理精读笔记并标注证据来源。'
    },
    experiment: {
      title: '实验与代码复现',
      outcome: '记录环境、对照和可重跑的结果',
      note: '实验问题与预期结果：\n项目路径、数据版本与运行环境：\n基线、对照与评价指标：\n运行命令与结果保存位置：\n完成标准：保留可复现步骤、结果及偏差说明。'
    },
    writing: {
      title: '论文写作与返修',
      outcome: '明确段落主张和对应证据',
      note: '稿件路径、章节或审稿意见编号：\n要解决的问题：\n支撑数据、图表与文献：\n需要核对的引文与结论：\n完成标准：保存修订稿，记录改动及仍需补充的证据。'
    },
    meeting: {
      title: '组会汇报与周总结',
      outcome: '整理进展、卡点和下一步',
      note: '汇报日期与材料位置：\n本周进展及对应产出：\n目前卡点与待讨论事项：\n下一步、负责人和截止日期：\n完成标准：整理汇报材料并记录会后的行动项。'
    }
  },

  async render() {
    const today = App.todayStr();
    document.getElementById('todayResearchDate').textContent = App.fmtDate(today);
    const [tasks, items, plans] = await Promise.all([
      window.api.store.list('tasks'),
      ResearchRecords.list(window.api.store),
      window.api.store.list('dailyPlans')
    ]);
    if (App.state.activePage !== 'today') return;
    this.renderTasks(tasks, items, today);
    this.renderAgenda(tasks, plans.find((plan) => plan.date === today), items, today);
    this.renderProjects(items);
    const recent = ResearchRecords.recent(items.filter(item => !item.archived && item.raw.status !== 'done'));
    const lastKey = localStorage.getItem(ResearchRecords.lastKey) ||
      'project:' + localStorage.getItem('research-workbench.last-project');
    const resume = recent.find(item => item.key === lastKey) || recent[0];
    const resumeButton = App.el('todayResume');
    resumeButton.classList.toggle('hidden', !resume);
    if (resume) {
      resumeButton.textContent = `继续 · ${resume.name}`;
      resumeButton.dataset.entryKey = resume.key;
    }
  },

  /* 返回该范围的截止日上界（YYYY-MM-DD）。范围越大包含越多，形成单调递进。 */
  rangeEnd(range, today) {
    const d = new Date(`${today}T00:00:00`);
    const iso = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
    if (range === 'today') return today;
    if (range === 'week') {
      const mondayOffset = (d.getDay() + 6) % 7;
      const end = new Date(d);
      end.setDate(d.getDate() + 6 - mondayOffset);
      return iso(end);
    }
    if (range === 'month') return iso(new Date(d.getFullYear(), d.getMonth() + 1, 0));
    if (range === 'year') return iso(new Date(d.getFullYear(), 11, 31));
    return '9999-12-31';
  },

  /* 五个范围同时展开，互不遮挡；顶部横排只负责定位 */
  rangeGroups() {
    return [
      { key: 'today', label: '今日', hint: '今天到期与已逾期' },
      { key: 'week', label: '本周', hint: '本周内、今日之后' },
      { key: 'month', label: '本月', hint: '本月内、本周之后' },
      { key: 'year', label: '本年', hint: '本年内、本月之后' },
      { key: 'all', label: '全部', hint: '所有待完成（完整清单）' }
    ];
  },

  taskRowHtml(task, projectNames, today) {
    const project = projectNames.get(task.projectId);
    const late = task.dueDate && task.dueDate < today;
    const deadline = task.dueDate === today ? '今日到期' : App.fmtDate(task.dueDate) || '未设截止日期';
    const status = task.status === 'doing' ? '进行中' : '待办';
    return `<li class="research-focus-row"><button type="button" class="research-row" data-task-id="${App.esc(task.id)}">
          <span class="research-row-main"><strong>${App.esc(task.title)}</strong><small>${App.esc(project ? `${project} · ${status}` : status)}</small></span>
          <span class="research-row-meta${late ? ' is-late' : ''}">${App.esc(late ? `逾期 · ${deadline}` : deadline)}</span>
        </button>${task.focusDate === today ? `<button class="research-link" type="button" data-unfocus-task="${App.esc(task.id)}">取消重点</button>` : ''}</li>`;
  },

  renderTasks(tasks, projects, today) {
    const priority = { high: 0, medium: 1, low: 2 };
    const pending = tasks.filter((task) => task.status !== 'done');
    const overdue = pending.filter((task) => task.dueDate && task.dueDate < today).length;
    const due = pending.filter((task) => task.dueDate === today).length;
    const summaryEl = document.getElementById('todayResearchSummary');
    if (summaryEl) {
      summaryEl.textContent = `${overdue} 项逾期 · ${due} 项今日到期 · 共 ${pending.length} 项待完成`;
    }
    const focusEl = App.el('todayResearchFocus');
    const tasksEl = document.getElementById('todayResearchTasks');
    if (!focusEl || !tasksEl) return;
    pending.sort((a, b) =>
      Number(b.focusDate === today) - Number(a.focusDate === today) ||
      (a.dueDate || '9999').localeCompare(b.dueDate || '9999') ||
      (priority[a.priority] ?? 1) - (priority[b.priority] ?? 1) ||
      Number(b.status === 'doing') - Number(a.status === 'doing')
    );
    const projectNames = new Map(projects.map((project) => [project.taskId, project.name]));
    const focus = pending.filter(task => task.focusDate === today);
    App.el('todayResearchFocus').innerHTML = focus.length
      ? `<ul class="research-list">${focus.map(task => this.taskRowHtml(task, projectNames, today)).join('')}</ul>`
      : '<p class="research-empty">选出今天要推进的 1–3 件事。</p>';
    const eligible = pending.filter((task) => task.focusDate !== today);
    App.el('todayFocusActions').classList.toggle('hidden', !eligible.length);
    App.el('todayFocusTask').innerHTML = '<option value="">选择一项待办</option>' + eligible
      .map((task) => `<option value="${App.esc(task.id)}">${App.esc(task.title)}</option>`).join('');

    if (!pending.length) {
      document.getElementById('todayResearchTasks').innerHTML =
        '<p class="research-empty">没有待完成的任务。可以新建任务，或用下方模板开始。</p>';
      return;
    }
    const groups = this.rangeGroups();
    const ends = {};
    groups.forEach((group) => { ends[group.key] = this.rangeEnd(group.key, today); });
    /* 前四档互斥：一个任务只归到最贴近的范围，避免同一任务重复出现四次。
       最后一档「全部」是有意保留的完整清单。 */
    const assigned = new Set();
    const pool = pending.filter(task => task.focusDate !== today);
    document.getElementById('todayResearchTasks').innerHTML = groups.map((group) => {
      const list = group.key === 'all'
        ? pool
        : pool.filter((task) => !!task.dueDate && task.dueDate <= ends[group.key] && !assigned.has(task.id));
      if (group.key !== 'all') list.forEach((task) => assigned.add(task.id));
      const shown = list.slice(0, 5);
      const rows = shown.length
        ? `<ul class="research-list">${shown.map((task) => this.taskRowHtml(task, projectNames, today)).join('')}</ul>`
        : '<p class="research-empty">这个范围没有额外任务。</p>';
      const more = list.length > shown.length
        ? `<p class="research-range-more">还有 ${list.length - shown.length} 项 · <button class="research-link" type="button" data-destination="tasks">查看全部待办 →</button></p>`
        : '';
      const pref = localStorage.getItem('research-workbench.range.' + group.key);
      return `<details class="research-range-group" id="todayRange-${group.key}" data-range-key="${group.key}" ${(pref ?? String(group.key === 'today')) === 'true' ? 'open' : ''}>
          <summary class="research-range-group-head">
            <strong>${group.label} · ${list.length}</strong>
            <small>${group.hint}</small>
          </summary>${rows}${more}</details>`;
    }).join('');
  },

  diffDays(a, b) {
    const da = new Date(`${a}T00:00:00`);
    const db = new Date(`${b}T00:00:00`);
    return Math.round((db - da) / 86400000);
  },

  shortDate(str) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(str || ''));
    if (!m) return str || '';
    return `${Number(m[2])}月${Number(m[3])}日`;
  },

  /* 筛选在待办甘特图中与「今日」有交集的任务（区间覆盖今天 / 今天到期 / 已逾期 / 已开始未设截止） */
  ganttTasksForToday(tasks, today) {
    const priority = { high: 0, medium: 1, low: 2 };
    return tasks
      .filter((task) => {
        if (task.status === 'done') return false;
        const start = task.startDate || '';
        const due = task.dueDate || '';
        if (!start && !due) return false;
        if (due && due <= today) return true;
        if (start && due) return start <= today && due >= today;
        if (start && !due) return start <= today;
        return false;
      })
      .sort((a, b) => {
        const overA = a.dueDate && a.dueDate < today ? 0 : 1;
        const overB = b.dueDate && b.dueDate < today ? 0 : 1;
        if (overA !== overB) return overA - overB;
        const dueTodayA = a.dueDate === today ? 0 : 1;
        const dueTodayB = b.dueDate === today ? 0 : 1;
        if (dueTodayA !== dueTodayB) return dueTodayA - dueTodayB;
        const pDiff = (priority[a.priority] ?? 1) - (priority[b.priority] ?? 1);
        if (pDiff !== 0) return pDiff;
        return (a.dueDate || a.startDate || '9999').localeCompare(b.dueDate || b.startDate || '9999');
      });
  },

  agendaGanttRowHtml(task, projectNames, today, scheduledTaskIds) {
    const project = projectNames.get(task.projectId);
    const hasRange = Boolean(task.startDate && task.dueDate && task.startDate <= task.dueDate);
    const rem = task.dueDate ? this.diffDays(today, task.dueDate) : null;
    const isOverdue = rem !== null && rem < 0;
    const tone = isOverdue ? 'is-overdue' : `p-${task.priority || 'medium'}`;

    let pct = 100;
    let rangeLabel = '';
    let badgeText = '';
    let badgeCls = 'is-normal';

    if (hasRange) {
      const total = Math.max(1, this.diffDays(task.startDate, task.dueDate) + 1);
      const elapsed = Math.min(total, Math.max(1, this.diffDays(task.startDate, today) + 1));
      pct = isOverdue ? 100 : Math.round((elapsed / total) * 100);
      rangeLabel = `${this.shortDate(task.startDate)}–${this.shortDate(task.dueDate)}`;
      if (isOverdue) {
        badgeText = `逾期 ${-rem} 天`;
        badgeCls = 'is-overdue';
      } else if (rem === 0) {
        badgeText = '今天截止';
        badgeCls = 'is-today';
      } else {
        badgeText = `第 ${elapsed}/${total} 天 · 剩 ${rem} 天`;
        badgeCls = rem <= 3 ? 'is-soon' : 'is-normal';
      }
    } else if (task.dueDate) {
      rangeLabel = `${this.shortDate(task.dueDate)} 截止`;
      if (isOverdue) {
        badgeText = `逾期 ${-rem} 天`;
        badgeCls = 'is-overdue';
      } else {
        badgeText = '今天截止';
        badgeCls = 'is-today';
      }
    } else {
      const elapsed = Math.max(1, this.diffDays(task.startDate, today) + 1);
      pct = 35;
      rangeLabel = `${this.shortDate(task.startDate)} 开始`;
      badgeText = `进行第 ${elapsed} 天`;
    }

    const scheduledTag = scheduledTaskIds.has(task.id) ? '<span class="research-gantt-tag">已排时段</span>' : '';
    const subLeft = project ? `${App.esc(rangeLabel)} · ${App.esc(project)}` : App.esc(rangeLabel);

    return `<li class="research-gantt-item">
      <button type="button" class="research-gantt-check" data-toggle-task="${App.esc(task.id)}" aria-label="标记完成" title="标记完成"></button>
      <button type="button" class="research-gantt-main" data-task-id="${App.esc(task.id)}">
        <span class="research-gantt-top">
          <span class="research-gantt-title">${App.esc(task.title)}</span>
          <span class="research-gantt-badge ${badgeCls}">${App.esc(badgeText)}</span>
        </span>
        <span class="research-gantt-track" aria-hidden="true">
          <span class="research-gantt-fill ${tone}" style="width:${pct}%"></span>
        </span>
        <span class="research-gantt-meta">
          <span>${subLeft}</span>
          ${scheduledTag}
        </span>
      </button>
    </li>`;
  },

  renderAgenda(tasks, plan, projects = [], today = App.todayStr()) {
    const taskStates = new Map(tasks.map((task) => [task.id, task]));
    const projectNames = new Map(projects.map((project) => [project.taskId, project.name]));
    const items = [...(plan?.items || [])].sort((a, b) =>
      (a.startTime || '99:99').localeCompare(b.startTime || '99:99')
    );
    const scheduledTaskIds = new Set(items.map((item) => item.taskId).filter(Boolean));
    const ganttTasks = this.ganttTasksForToday(tasks, today);

    if (!ganttTasks.length && !items.length) {
      document.getElementById('todayResearchAgenda').innerHTML =
        '<p class="research-empty">今天还没有安排。可以在待办甘特图设置起止日期，或在每日计划里添加时间段。</p>';
      return;
    }

    const sections = [];
    if (ganttTasks.length) {
      sections.push(`<div class="research-agenda-section">
        <div class="research-agenda-section-head"><span>甘特排期 · 今日推进 (${ganttTasks.length})</span></div>
        <ul class="research-list research-gantt-list">${ganttTasks.slice(0, 6).map((task) =>
          this.agendaGanttRowHtml(task, projectNames, today, scheduledTaskIds)
        ).join('')}</ul>
        ${ganttTasks.length > 6 ? `<p class="research-summary">还有 ${ganttTasks.length - 6} 项排期任务，完整时间线见甘特图。</p>` : ''}
      </div>`);
    }

    if (items.length) {
      sections.push(`<div class="research-agenda-section">
        <div class="research-agenda-section-head"><span>每日时间段 (${items.length})</span></div>
        <ul class="research-list">${items.slice(0, 5).map((item) => {
          const task = taskStates.get(item.taskId);
          const done = task ? task.status === 'done' : !!item.done;
          return `<li class="research-row research-agenda-row">
            <span class="research-row-meta">${App.esc(item.startTime || '未定')}${item.endTime ? `–${App.esc(item.endTime)}` : ''}</span>
            <span class="research-row-main"><strong>${App.esc(task?.title || item.title)}</strong></span>
            ${done ? '<span class="research-row-meta is-done">已完成</span>' : ''}
          </li>`;
        }).join('')}</ul>
        ${items.length > 5 ? `<p class="research-summary">共 ${items.length} 项，完整列表见每日计划。</p>` : ''}
      </div>`);
    } else if (ganttTasks.length) {
      sections.push('<p class="research-agenda-foot">今日未划分具体时间段 · <button class="research-link" type="button" data-destination="dailyPlan">去每日计划排时间 →</button></p>');
    }

    document.getElementById('todayResearchAgenda').innerHTML = sections.join('');
  },

  renderProjects(projects) {
    const active = ResearchRecords.recent(projects.filter(item => !item.archived && item.raw.status !== 'done'));
    document.getElementById('todayProjectsPanel').classList.toggle('hidden', active.length === 0);
    document.getElementById('todayProjectsList').innerHTML = `<ul class="research-list">${active.slice(0, 3).map(item => {
      const note = ResearchRecords.visibleNotes(item)[0];
      return `<li><button class="research-row" type="button" data-entry-key="${App.esc(item.key)}">
        <span class="research-row-main"><strong>${App.esc(item.name)}</strong>
          <small>${App.esc(note?.text || '还没记进度')}</small>
        </span><span class="research-row-meta">${App.esc(ResearchRecords.localDay(note?.at))}</span>
      </button><button class="research-link" type="button" data-entry-key="${App.esc(item.key)}" data-pane="notes">记进度</button></li>`;
    }).join('')}</ul>`;
  }
};

window.TodayResearch = TodayResearch;

document.getElementById('todayResearchTemplates').innerHTML = Object.entries(TodayResearch.templates)
  .map(([key, template], index) => `<button class="research-template" type="button" data-template="${key}">
    <small>0${index + 1}</small>
    <strong>${App.esc(template.title)}</strong>
    <span>${App.esc(template.outcome)}</span>
  </button>`).join('');

document.getElementById('page-today').addEventListener('click', async (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  const { destination, taskId, template, entryKey, pane, unfocusTask, openGantt, toggleTask } = button.dataset;
  if (openGantt) {
    const ready = await App.navigate('tasks');
    if (ready && App.state.activePage === 'tasks' && window.Tasks && Tasks.setView) {
      Tasks.setView('gantt');
    }
    return;
  }
  if (toggleTask) {
    button.disabled = true;
    try {
      const tasks = await window.api.store.list('tasks');
      const task = tasks.find((t) => t.id === toggleTask);
      if (task) {
        const done = task.status !== 'done';
        await window.api.store.update('tasks', toggleTask, {
          status: done ? 'done' : 'todo',
          completedAt: done ? new Date().toISOString() : null
        });
        if (done) {
          await window.api.store.create('activity', {
            date: App.todayStr(),
            taskId: toggleTask,
            action: '完成',
            content: `完成任务：${task.title}`
          });
        }
        window.Board && window.Board.invalidate();
        await TodayResearch.render();
      }
    } finally {
      button.disabled = false;
    }
    return;
  }
  if (button.dataset.range) {
    const target = document.getElementById(`todayRange-${button.dataset.range}`);
    if (target && target.scrollIntoView) {
      target.open = true;
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    return;
  }
  if (button.id === 'todayFocusAdd' || unfocusTask) {
    const id = unfocusTask || App.el('todayFocusTask').value;
    if (!id) return;
    button.disabled = true;
    try {
      const today = App.todayStr();
      const tasks = await window.api.store.list('tasks');
      if (!unfocusTask && tasks.filter((task) => task.status !== 'done' && task.focusDate === today).length >= 3) {
        App.toast('今日重点最多三项，可先取消一项。');
        return;
      }
      await window.api.store.update('tasks', id, { focusDate: unfocusTask ? null : today });
      await TodayResearch.render();
    } finally {
      button.disabled = false;
    }
    return;
  }
  if (destination) App.navigate(destination);
  else if (entryKey) ResearchPM.open(entryKey, pane);
  else if (taskId) Tasks.openFromPage(taskId);
  else if (template) Tasks.openFromPage(null, TodayResearch.templates[template]);
});

const todayTasksContainer = App.el('todayResearchTasks');
if (todayTasksContainer) {
  todayTasksContainer.addEventListener('toggle', event => {
    const key = event.target.dataset.rangeKey;
    if (key) localStorage.setItem('research-workbench.range.' + key, String(event.target.open));
  }, true);
}
