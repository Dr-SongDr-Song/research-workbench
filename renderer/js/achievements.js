'use strict';

/* ============ 个人成果 ============ */

const Achievements = {
  current: [],
  editingId: null,
  pendingFiles: [],
  projectId: null,
  filterType: '',
  filterYear: '',

  typeLabels: {
    journal: '期刊论文',
    conference: '会议论文',
    patent: '专利',
    software: '软件著作权',
    award: '竞赛 / 获奖',
    project: '科研项目',
    talk: '学术报告',
    thesis: '学位论文',
    other: '其他'
  },
  roleLabels: {
    first: '第一作者',
    cofirst: '共同一作',
    corresponding: '通讯作者',
    lead: '负责人',
    participant: '参与',
    other: '其他'
  },
  paperTypes: ['journal', 'conference', 'thesis'],

  el(id) { return document.getElementById(id); },

  async render() {
    [this.current, App.state.projects] = await Promise.all([
      window.api.store.list('achievements'), window.api.store.list('projects')
    ]);
    this.fillFilters();
    this.renderStats();
    this.renderList();
  },

  /* 筛选改成平铺标签：不用展开下拉，点一下就生效，也不会盖住下面的成果列表。 */
  fillFilters() {
    const chip = (value, label, active) =>
      `<button type="button" class="ach-chip${active ? ' active' : ''}" data-value="${App.esc(value)}" aria-pressed="${active}">${App.esc(label)}</button>`;

    const types = [['', '全部'], ...Object.entries(this.typeLabels)];
    if (!types.some(([v]) => v === this.filterType)) this.filterType = '';
    this.el('achTypeChips').innerHTML = types
      .map(([v, label]) => chip(v, label, this.filterType === v)).join('');

    const years = [...new Set(this.current
      .map((a) => String(a.date || '').slice(0, 4))
      .filter((y) => /^\d{4}$/.test(y)))].sort().reverse();
    if (this.filterYear && !years.includes(this.filterYear)) this.filterYear = '';
    const yearItems = [['', '全部'], ...years.map((y) => [y, `${y} 年`])];
    this.el('achYearChips').innerHTML = yearItems
      .map(([v, label]) => chip(v, label, this.filterYear === v)).join('');
  },

  renderStats() {
    const year = String(new Date().getFullYear());
    const papers = this.current.filter((a) => this.paperTypes.includes(a.type || 'other')).length;
    this.el('achStatTotal').textContent = this.current.length;
    this.el('achStatYear').textContent = this.current.filter((a) => String(a.date || '').slice(0, 4) === year).length;
    this.el('achStatPaper').textContent = papers;
    this.el('achStatOther').textContent = this.current.length - papers;
  },

  filtered() {
    const keyword = (this.el('achSearch').value || '').trim().toLowerCase();
    const type = this.filterType;
    const year = this.filterYear;
    return this.current.filter((a) => {
      if (type && (a.type || 'other') !== type) return false;
      if (year && String(a.date || '').slice(0, 4) !== year) return false;
      if (keyword) {
        const haystack = `${a.title || ''} ${a.authors || ''} ${a.venue || ''} ${a.level || ''} ${a.note || ''} ${this.typeLabels[a.type] || ''}`.toLowerCase();
        if (!haystack.includes(keyword)) return false;
      }
      return true;
    }).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  },

  renderList() {
    const items = this.filtered();
    this.el('achCount').textContent = `${items.length} 条记录`;
    const list = this.el('achList');
    if (!items.length) {
      list.innerHTML = '<div class="empty-tip ach-empty">还没有成果记录，在左侧录入第一条</div>';
      return;
    }
    list.innerHTML = items.map((a) => {
      const typeLabel = this.typeLabels[a.type] || this.typeLabels.other;
      const roleLabel = this.roleLabels[a.role] || '';
      const meta = [
        a.authors ? `<span>作者 / 完成人：${App.esc(a.authors)}</span>` : '',
        a.venue ? `<span>${App.esc(a.venue)}</span>` : '',
        a.level ? `<span>${App.esc(a.level)}</span>` : ''
      ].filter(Boolean).join('');
      const link = /^https?:\/\//i.test(String(a.link || ''))
        ? `<button class="ach-link" data-act="link" data-url="${App.esc(a.link)}">打开链接 ↗</button>` : '';
      const files = Array.isArray(a.files) ? a.files : [];
      const project = App.state.projects.find((item) => item.id === a.projectId);
      const delivery = (project?.assets || []).filter((asset) => asset.final);
      const filesHtml = files.length
        ? `<div class="ach-item-files"><span class="ach-files-label">证明材料</span>${files.map((f) => `<button class="ach-item-file" data-act="file" data-stored="${App.esc(f.stored)}" title="点击用系统默认程序打开">${App.esc(f.name)}</button>`).join('')}</div>`
        : '';
      return `
        <article class="ach-item" data-id="${App.esc(a.id)}">
          <div class="ach-item-head">
            <span class="ach-type" data-type="${App.esc(a.type || 'other')}">${App.esc(typeLabel)}</span>
            ${roleLabel ? `<span class="ach-role">${App.esc(roleLabel)}</span>` : ''}
            <time>${App.esc(a.date || '日期未填')}</time>
          </div>
          <h3>${App.esc(a.title || '未命名成果')}</h3>
          ${meta ? `<div class="ach-meta">${meta}</div>` : ''}
          ${a.note ? `<p class="ach-note-text">${App.esc(a.note)}</p>` : ''}
          ${filesHtml}
          ${project ? `<div class="ach-item-files"><button class="ach-item-file" type="button" data-act="project" data-project="${App.esc(project.id)}">来源项目 · ${App.esc(project.name)}</button>
            ${delivery.map((asset) => `<button class="ach-item-file" type="button" data-act="delivery" data-project="${App.esc(project.id)}" data-asset="${App.esc(asset.id)}">${App.esc(asset.name)}</button>`).join('')}</div>` : ''}
          <footer>
            ${a.link ? `<span class="ach-link-text">${link || App.esc(a.link)}</span>` : '<span></span>'}
            <span class="ach-actions">
              <button class="icon-btn" data-act="edit" title="编辑">编辑</button>
              <button class="icon-btn" data-act="delete" title="删除">删除</button>
            </span>
          </footer>
        </article>`;
    }).join('');
  },

  formPayload() {
    return {
      title: this.el('achTitle').value.trim(),
      type: this.el('achType').value,
      date: this.el('achDate').value,
      authors: this.el('achAuthors').value.trim(),
      role: this.el('achRole').value,
      level: this.el('achLevel').value.trim(),
      venue: this.el('achVenue').value.trim(),
      link: this.el('achLink').value.trim(),
      note: this.el('achNote').value.trim(),
      files: this.pendingFiles.slice(),
      projectId: this.projectId
    };
  },

  resetForm() {
    this.editingId = null;
    this.pendingFiles = [];
    this.projectId = null;
    ['achTitle', 'achDate', 'achAuthors', 'achLevel', 'achVenue', 'achLink', 'achNote'].forEach((id) => { this.el(id).value = ''; });
    this.el('achType').value = 'journal';
    this.el('achRole').value = 'first';
    this.el('achFormTitle').textContent = '录入新成果';
    this.el('achSave').textContent = '保存成果';
    this.el('achCancelEdit').classList.add('hidden');
    this.renderPendingFiles();
  },

  fromProject(project) {
    const existing = this.current.find((item) => item.projectId === project.id);
    if (existing) { this.startEdit(existing.id); return; }
    this.resetForm();
    this.projectId = project.id;
    this.el('achTitle').value = project.name;
    this.el('achDate').value = project.deliveredOn || '';
    this.el('achType').value = project.type === 'paper' || project.type === 'revision' ? 'journal' : project.type === 'slides' ? 'talk' : 'project';
    this.el('achNote').value = project.description || '';
    this.el('achTitle').focus();
  },

  async save() {
    const payload = this.formPayload();
    if (!payload.title) {
      App.toast('请填写成果名称', 'error');
      this.el('achTitle').focus();
      return;
    }
    if (this.editingId) {
      await window.api.store.update('achievements', this.editingId, payload);
      App.toast('成果已更新', 'ok');
    } else {
      await window.api.store.create('achievements', payload);
      App.toast('成果已保存', 'ok');
    }
    this.resetForm();
    await this.render();
  },

  startEdit(id) {
    const a = this.current.find((x) => x.id === id);
    if (!a) return;
    this.editingId = id;
    this.projectId = a.projectId || null;
    this.el('achTitle').value = a.title || '';
    this.el('achType').value = this.typeLabels[a.type] ? a.type : 'other';
    this.el('achDate').value = a.date || '';
    this.el('achAuthors').value = a.authors || '';
    this.el('achRole').value = this.roleLabels[a.role] ? a.role : 'other';
    this.el('achLevel').value = a.level || '';
    this.el('achVenue').value = a.venue || '';
    this.el('achLink').value = a.link || '';
    this.el('achNote').value = a.note || '';
    this.pendingFiles = Array.isArray(a.files) ? a.files.slice() : [];
    this.renderPendingFiles();
    this.el('achFormTitle').textContent = '编辑成果';
    this.el('achSave').textContent = '保存修改';
    this.el('achCancelEdit').classList.remove('hidden');
    const box = document.querySelector('.ach-compose');
    if (box) box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    this.el('achTitle').focus();
  },

  async remove(id) {
    if (!confirm('确定删除这条成果记录？')) return;
    await window.api.store.remove('achievements', id);
    if (this.editingId === id) this.resetForm();
    App.toast('成果已移除', 'ok');
    await this.render();
  },

  /* ---------- 证明材料 ---------- */
  async addFiles() {
    const paths = await window.api.dialog.pickAchievementFiles();
    if (!paths || !paths.length) return;
    const r = await window.api.ach.addFiles(paths);
    if (!r || !r.ok) { App.toast((r && r.error) || '上传失败', 'error'); return; }
    this.pendingFiles.push(...r.files);
    this.renderPendingFiles();
    App.toast(`已添加 ${r.files.length} 个证明材料`, 'ok');
  },

  fmtSize(n) {
    const v = Number(n) || 0;
    return v >= 1048576 ? `${(v / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(v / 1024))} KB`;
  },

  renderPendingFiles() {
    const box = this.el('achPendingFiles');
    this.el('achFilesCount').textContent = this.pendingFiles.length ? `${this.pendingFiles.length} 个文件` : '未添加';
    if (!this.pendingFiles.length) { box.innerHTML = ''; return; }
    box.innerHTML = this.pendingFiles.map((f) => `
      <div class="ach-file-chip" data-stored="${App.esc(f.stored)}">
        <button class="ach-file-name" data-act="open" title="${App.esc(f.name)}">${App.esc(f.name)}</button>
        <span class="ach-file-size">${this.fmtSize(f.size)}</span>
        <button class="ach-file-del" data-act="del" title="移除材料">×</button>
      </div>`).join('');
  },

  async removePendingFile(stored) {
    const r = await window.api.ach.removeFile(stored);
    if (!r || !r.ok) { App.toast((r && r.error) || '移除失败', 'error'); return; }
    this.pendingFiles = this.pendingFiles.filter((f) => f.stored !== stored);
    if (this.editingId) {
      await window.api.store.update('achievements', this.editingId, { files: this.pendingFiles.slice() });
      const item = this.current.find((x) => x.id === this.editingId);
      if (item) item.files = this.pendingFiles.slice();
    }
    this.renderPendingFiles();
    this.renderList();
    App.toast('证明材料已移除', 'ok');
  },

  async openAttachment(stored) {
    const r = await window.api.ach.openFile(stored);
    if (typeof r === 'string' && r) App.toast(r, 'error');
  },

  openLink(url) {
    if (!/^https?:\/\//i.test(String(url || ''))) return;
    if (window.api.shell && window.api.shell.openExternal) window.api.shell.openExternal(url);
    else window.open(url, '_blank', 'noopener');
  },

  async exportMarkdown() {
    const items = this.filtered();
    if (!items.length) { App.toast('当前筛选下没有可导出的成果', 'error'); return; }
    const groups = {};
    items.forEach((a) => {
      const key = /^\d{4}/.test(String(a.date || '')) ? String(a.date).slice(0, 4) : '日期未填';
      (groups[key] = groups[key] || []).push(a);
    });
    let md = `# 个人成果清单\n\n导出时间：${new Date().toLocaleString('zh-CN')} · 共 ${items.length} 条\n\n`;
    Object.keys(groups).sort((a, b) => b.localeCompare(a)).forEach((year) => {
      md += `## ${year === '日期未填' ? year : `${year} 年`}\n\n`;
      groups[year].forEach((a, i) => {
        md += `### ${i + 1}. ${a.title || '未命名成果'}\n\n`;
        const lines = [
          `- 类型：${this.typeLabels[a.type] || this.typeLabels.other}`,
          a.date ? `- 日期：${a.date}` : '',
          a.authors ? `- 作者 / 完成人：${a.authors}` : '',
          a.role ? `- 本人署名 / 角色：${this.roleLabels[a.role] || a.role}` : '',
          a.venue ? `- 期刊 / 会议 / 授予单位：${a.venue}` : '',
          a.level ? `- 级别 / 收录：${a.level}` : '',
          a.link ? `- 链接 / DOI：${a.link}` : '',
          a.note ? `- 备注：${a.note}` : '',
          (Array.isArray(a.files) && a.files.length) ? `- 证明材料：${a.files.map((f) => f.name).join('、')}` : ''
        ].filter(Boolean);
        md += `${lines.join('\n')}\n\n`;
      });
    });
    const res = await window.api.dialog.exportMarkdown({
      defaultName: `个人成果清单-${App.todayStr()}`,
      content: md
    });
    if (res && res.ok) App.toast(`已导出：${res.filePath}`, 'ok');
  }
};

window.Achievements = Achievements;

document.addEventListener('DOMContentLoaded', () => {
  Achievements.el('achSave').addEventListener('click', () => Achievements.save());
  Achievements.el('achCancelEdit').addEventListener('click', () => Achievements.resetForm());
  Achievements.el('achExport').addEventListener('click', () => Achievements.exportMarkdown());
  Achievements.el('achSearch').addEventListener('input', () => Achievements.renderList());
  // 标签点击用容器级委托：fillFilters() 每次会重建按钮，不能逐个绑定。
  const bindChips = (id, key) => {
    Achievements.el(id).addEventListener('click', (event) => {
      const chip = event.target.closest('.ach-chip');
      if (!chip) return;
      Achievements[key] = chip.dataset.value || '';
      Achievements.fillFilters();
      Achievements.renderList();
    });
  };
  bindChips('achTypeChips', 'filterType');
  bindChips('achYearChips', 'filterYear');
  Achievements.el('achAddFiles').addEventListener('click', () => Achievements.addFiles());
  Achievements.el('achPendingFiles').addEventListener('click', (event) => {
    const btn = event.target.closest('[data-act]');
    const chip = event.target.closest('.ach-file-chip');
    if (!btn || !chip) return;
    if (btn.dataset.act === 'open') Achievements.openAttachment(chip.dataset.stored);
    else if (btn.dataset.act === 'del' && confirm('确定移除这个证明材料？')) Achievements.removePendingFile(chip.dataset.stored);
  });
  Achievements.el('achList').addEventListener('click', async (event) => {
    const btn = event.target.closest('[data-act]');
    const card = event.target.closest('.ach-item');
    if (!btn || !card) return;
    const act = btn.dataset.act;
    if (act === 'edit') Achievements.startEdit(card.dataset.id);
    else if (act === 'delete') Achievements.remove(card.dataset.id);
    else if (act === 'link') Achievements.openLink(btn.dataset.url);
    else if (act === 'file') Achievements.openAttachment(btn.dataset.stored);
    else if (act === 'project') { Projects.activeId = btn.dataset.project; App.navigate('projects'); }
    else if (act === 'delivery') {
      const error = await window.api.project.openResource(btn.dataset.project, btn.dataset.asset);
      if (error) App.toast(error, 'error');
    }
  });
});
