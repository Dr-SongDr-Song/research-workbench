'use strict';

/* ============ 工作进度看板 ============ */

const Board = {
  charts: {},
  tasks: [],
  bound: false,
  resizeObserver: null,
  chartsCollapsed: (() => {
    try { return localStorage.getItem('researchWB.board.chartsCollapsed') === '1'; }
    catch { return false; }
  })(),

  invalidate() { /* 数据变更后下次 render 重新加载 */ },

  async render() {
    this.tasks = [...(await window.api.store.list('tasks'))];
    App.state.projectChoices = await ResearchRecords.list(window.api.store);
    this.applyChartCollapse();
    this.renderKanban();
    if (!this.chartsCollapsed) await this.renderCharts();
    this.bindOnce();
  },

  applyChartCollapse() {
    const stats = document.getElementById('boardStats');
    const btn = document.getElementById('boardToggleCharts');
    if (stats) stats.classList.toggle('hidden', this.chartsCollapsed);
    if (btn) btn.textContent = this.chartsCollapsed ? '展开统计图' : '收起统计图';
  },

  kanTasks(status) {
    const kw = (document.getElementById('boardSearch')?.value || '').trim().toLowerCase();
    const pf = document.getElementById('boardPriorityFilter')?.value || 'all';
    return this.tasks
      .filter((t) => t.status === status)
      .filter((t) => pf === 'all' || t.priority === pf)
      .filter((t) => !kw || `${t.title || ''} ${t.note || ''}`.toLowerCase().includes(kw))
      .sort((a, b) => {
        if (status !== 'done') {
          const da = a.dueDate || '9999-99-99';
          const db = b.dueDate || '9999-99-99';
          if (da !== db) return da.localeCompare(db);
        }
        const pr = { high: 0, medium: 1, low: 2 };
        if (pr[a.priority] !== pr[b.priority]) return pr[a.priority] - pr[b.priority];
        return String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''));
      });
  },

  dueBadge(dueDate, done, today) {
    if (!dueDate) return '';
    if (done) return `<span class="kan-due is-done">截止 ${App.esc(dueDate.slice(5))}</span>`;
    const diff = Math.round((new Date(dueDate + 'T00:00:00') - new Date(today + 'T00:00:00')) / 86400000);
    if (diff < 0) return `<span class="kan-due is-overdue">逾期 ${-diff} 天 · ${dueDate.slice(5)}</span>`;
    if (diff === 0) return `<span class="kan-due is-today">今天截止</span>`;
    if (diff <= 3) return `<span class="kan-due is-soon">剩 ${diff} 天 · ${dueDate.slice(5)}</span>`;
    return `<span class="kan-due">剩 ${diff} 天 · ${dueDate.slice(5)}</span>`;
  },

  quickActions(status, id) {
    if (status === 'todo') {
      return `
        <button type="button" class="kan-act" data-move="doing" data-id="${App.esc(id)}">开始做 →</button>
        <button type="button" class="kan-act is-ok" data-move="done" data-id="${App.esc(id)}">✓ 完成</button>`;
    }
    if (status === 'doing') {
      return `
        <button type="button" class="kan-act" data-move="todo" data-id="${App.esc(id)}">← 待办</button>
        <button type="button" class="kan-act is-ok" data-move="done" data-id="${App.esc(id)}">✓ 完成</button>`;
    }
    return `<button type="button" class="kan-act" data-move="todo" data-id="${App.esc(id)}">↺ 重开</button>`;
  },

  renderKanban() {
    const today = App.todayStr();
    const cols = { todo: 'kanTodo', doing: 'kanDoing', done: 'kanDone' };
    ['todo', 'doing', 'done'].forEach((s) => {
      const items = this.kanTasks(s);
      document.getElementById(`cnt${s[0].toUpperCase() + s.slice(1)}`).textContent = items.length;
      const box = document.getElementById(cols[s]);
      if (items.length === 0) {
        box.innerHTML = `<div class="kan-col-hint">${s === 'todo' ? '暂无待办，点右上角新建' : '拖拽任务或点卡片按钮移到这里'}</div>`;
        return;
      }
      box.innerHTML = items.map((t) => {
        const pName = App.projectName(t.projectId);
        return `
        <div class="kan-card priority-${App.esc(t.priority || 'medium')}" draggable="true" data-id="${App.esc(t.id)}">
          <div class="k-title">${App.esc(t.title)}</div>
          ${t.note ? `<div class="kan-note">${App.esc(t.note)}</div>` : ''}
          <div class="k-meta">
            <span class="tag ${App.esc(t.priority || 'medium')}">${App.priorityLabel(t.priority)}</span>
            ${this.dueBadge(t.dueDate, s === 'done', today)}
            ${pName ? `<span class="tag project">📁 ${App.esc(pName)}</span>` : ''}
          </div>
          <div class="kan-actions">${this.quickActions(s, t.id)}</div>
        </div>`;
      }).join('');
    });
  },

  async moveStatus(id, status) {
    const t = this.tasks.find((x) => x.id === id);
    if (!t || t.status === status) return;
    await window.api.store.update('tasks', id, {
      status,
      completedAt: status === 'done' ? new Date().toISOString() : null
    });
    if (status === 'done') {
      await window.api.store.create('activity', { date: App.todayStr(), taskId: id, action: '完成', content: `完成任务：${t.title}` });
    }
    App.toast(`已移至「${status === 'todo' ? '待办' : status === 'doing' ? '进行中' : '已完成'}」`, 'ok');
    await this.render();
  },

  bindOnce() {
    if (this.bound) return;
    this.bound = true;
    const kanban = document.getElementById('kanban');
    if (!kanban) return;

    // 事件委托：拖拽、一键流转、点击卡片编辑（避免重复绑定监听器泄漏）
    kanban.addEventListener('dragstart', (e) => {
      const card = e.target.closest('.kan-card');
      if (!card) return;
      card.classList.add('dragging');
      e.dataTransfer.setData('text/plain', card.dataset.id);
    });
    kanban.addEventListener('dragend', (e) => {
      const card = e.target.closest('.kan-card');
      if (card) card.classList.remove('dragging');
    });
    kanban.querySelectorAll('.kanban-col').forEach((col) => {
      col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('drag-over'); });
      col.addEventListener('dragleave', (e) => {
        if (!col.contains(e.relatedTarget)) col.classList.remove('drag-over');
      });
      col.addEventListener('drop', async (e) => {
        e.preventDefault();
        col.classList.remove('drag-over');
        const id = e.dataTransfer.getData('text/plain');
        if (id) await this.moveStatus(id, col.dataset.status);
      });
    });

    kanban.addEventListener('click', async (e) => {
      const actBtn = e.target.closest('.kan-act[data-move]');
      if (actBtn) {
        e.stopPropagation();
        await this.moveStatus(actBtn.dataset.id, actBtn.dataset.move);
        return;
      }
      const card = e.target.closest('.kan-card[data-id]');
      if (card && window.Tasks && typeof Tasks.openEditor === 'function') {
        Tasks.current = this.tasks;
        Tasks.renderProjectsSelect && Tasks.renderProjectsSelect();
        Tasks.openEditor(card.dataset.id);
      }
    });

    const statsEl = document.getElementById('boardStats');
    if (statsEl && window.ResizeObserver) {
      this.resizeObserver = new ResizeObserver(() => {
        Object.values(this.charts).forEach((c) => { try { c && c.resize(); } catch {} });
      });
      this.resizeObserver.observe(statsEl);
    }
  },

  async renderCharts() {
    if (!window.echarts) return;
    const stats = await window.api.store.taskStats();
    // 完成率环形图
    if (this.charts.doneRate) this.charts.doneRate.dispose();
    const c1 = echarts.init(document.getElementById('chartDoneRate'));
    this.charts.doneRate = c1;
    c1.setOption({
      tooltip: { formatter: '{b}: {c} ({d}%)' },
      series: [{
        type: 'pie', radius: ['62%', '82%'], center: ['50%', '52%'],
        avoidLabelOverlap: false,
        label: { show: true, position: 'center', formatter: `${stats.doneRate}%`, fontSize: 24, fontWeight: 700, color: '#1c2433' },
        labelLine: { show: false },
        emphasis: { label: { show: true, fontSize: 26, fontWeight: 700 } },
        data: [
          { value: stats.done, name: '已完成', itemStyle: { color: '#22a06b' } },
          { value: stats.todo + stats.doing, name: '未完成', itemStyle: { color: '#e3e8f2' } }
        ]
      }],
      graphic: [{ type: 'text', left: 'center', top: '78%', style: { text: `共 ${stats.total} 项`, fill: '#8b95ab', fontSize: 11 } }]
    });

    // 优先级分布
    if (this.charts.priority) this.charts.priority.dispose();
    const c2 = echarts.init(document.getElementById('chartPriority'));
    this.charts.priority = c2;
    c2.setOption({
      tooltip: { trigger: 'item', formatter: '{b}: {c} 项 ({d}%)' },
      series: [{
        type: 'pie', radius: ['40%', '70%'], center: ['50%', '52%'],
        label: { formatter: '{b}\n{c} 项', fontSize: 11 },
        data: [
          { value: stats.byPriority.high, name: '高优先级', itemStyle: { color: '#d64545' } },
          { value: stats.byPriority.medium, name: '中优先级', itemStyle: { color: '#e8890c' } },
          { value: stats.byPriority.low, name: '低优先级', itemStyle: { color: '#3b6ef5' } }
        ]
      }]
    });

    // 近 7 天趋势
    if (this.charts.trend) this.charts.trend.dispose();
    const c3 = echarts.init(document.getElementById('chartTrend'));
    this.charts.trend = c3;
    const days = stats.last7Days.map((d) => d.date.slice(5).replace('-', '/'));
    c3.setOption({
      tooltip: { trigger: 'axis' },
      legend: { data: ['完成任务', '新建任务'], top: 0, right: 0 },
      grid: { left: 36, right: 16, top: 32, bottom: 24 },
      xAxis: { type: 'category', data: days, axisLine: { lineStyle: { color: '#d3dbe9' } }, axisLabel: { color: '#8b95ab' } },
      yAxis: { type: 'value', minInterval: 1, axisLabel: { color: '#8b95ab' }, splitLine: { lineStyle: { color: '#eef1f8' } } },
      series: [
        { name: '完成任务', type: 'bar', data: stats.last7Days.map((d) => d.done), itemStyle: { color: '#22a06b', borderRadius: [4, 4, 0, 0] }, barWidth: 18 },
        { name: '新建任务', type: 'line', data: stats.last7Days.map((d) => d.created), smooth: true, itemStyle: { color: '#3b6ef5' }, lineStyle: { color: '#3b6ef5' } }
      ]
    });
  }
};

window.Board = Board;

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('boardRefresh')?.addEventListener('click', () => Board.render());
  document.getElementById('boardSearch')?.addEventListener('input', () => Board.renderKanban());
  document.getElementById('boardPriorityFilter')?.addEventListener('change', () => Board.renderKanban());
  document.getElementById('boardToggleCharts')?.addEventListener('click', async () => {
    Board.chartsCollapsed = !Board.chartsCollapsed;
    try { localStorage.setItem('researchWB.board.chartsCollapsed', Board.chartsCollapsed ? '1' : '0'); } catch {}
    Board.applyChartCollapse();
    if (!Board.chartsCollapsed) await Board.renderCharts();
  });
  document.getElementById('boardAddTask')?.addEventListener('click', () => {
    if (window.Tasks && typeof Tasks.openEditor === 'function') {
      Tasks.current = Board.tasks;
      Tasks.renderProjectsSelect && Tasks.renderProjectsSelect();
      Tasks.openEditor(null);
    }
  });
});
