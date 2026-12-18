'use strict';

const ResearchPM = {
  items: [],
  activeKey: null,
  filterText: '',
  showArchived: false,
  folders: new Map(),
  openDirs: new Set(),
  searchRun: 0,
  noteLimit: 30,
  saving: new Set(),
  el(id) { return document.getElementById(id); },
  esc(value) { return App.esc(value); },
  /** 主进程抛出的错误经 IPC 会带一层前缀，提示里去掉 */
  cleanError(error) {
    const text = String(error?.message || error || '').replace(/^Error invoking remote method '[^']*':\s*/, '').replace(/^Error:\s*/, '');
    return text || '操作没成功，请再试一次';
  },
  current() { return this.items.find(item => item.key === this.activeKey); },
  domain(item) { return item.source === 'pm' ? 'pmProjects' : 'projects'; },
  stamp(value) { return value && ResearchRecords.localDay(value) ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : ''; },
  draftKey(key) { return 'research-workbench.progress-draft.' + key; },
  draft(key) { return localStorage.getItem(this.draftKey(key)) || ''; },
  noteInput() { return this.el('pmNoteInput'); },

  orderKey: 'research-workbench.pm-order',
  dragKey: null,
  getSavedOrder() {
    try {
      const raw = JSON.parse(localStorage.getItem(this.orderKey) || '[]');
      return Array.isArray(raw) ? raw : [];
    } catch { return []; }
  },
  saveOrder(keys) {
    try { localStorage.setItem(this.orderKey, JSON.stringify(keys)); } catch { /* ignore */ }
  },
  sortItems(items) {
    const base = ResearchRecords.recent(items);
    const order = this.getSavedOrder();
    if (!order.length) return base;
    const rank = new Map(order.map((key, idx) => [key, idx]));
    return [...base].sort((a, b) => {
      const ra = rank.has(a.key) ? rank.get(a.key) : -1;
      const rb = rank.has(b.key) ? rank.get(b.key) : -1;
      if (ra !== rb) return ra - rb;
      return 0;
    });
  },
  moveItem(key, delta) {
    const group = this.items.filter(item => item.archived === this.showArchived);
    const idx = group.findIndex(item => item.key === key);
    const nextIdx = idx + delta;
    if (idx < 0 || nextIdx < 0 || nextIdx >= group.length) return;
    const targetKey = group[nextIdx].key;
    const list = [...this.items];
    const fromAll = list.findIndex(item => item.key === key);
    const toAll = list.findIndex(item => item.key === targetKey);
    if (fromAll < 0 || toAll < 0) return;
    [list[fromAll], list[toAll]] = [list[toAll], list[fromAll]];
    this.items = list;
    this.saveOrder(this.items.map(item => item.key));
    this.renderList();
  },
  reorderItem(sourceKey, targetKey, placeAfter) {
    if (!sourceKey || !targetKey || sourceKey === targetKey) return;
    const list = [...this.items];
    const fromIdx = list.findIndex(item => item.key === sourceKey);
    if (fromIdx < 0) return;
    const [moved] = list.splice(fromIdx, 1);
    const toIdx = list.findIndex(item => item.key === targetKey);
    if (toIdx < 0) return;
    list.splice(placeAfter ? toIdx + 1 : toIdx, 0, moved);
    this.items = list;
    this.saveOrder(this.items.map(item => item.key));
    this.renderList();
  },

  async render() {
    const run = this.renderRun = (this.renderRun || 0) + 1;
    const items = this.sortItems(await ResearchRecords.list(window.api.store));
    if (run !== this.renderRun || App.state.activePage !== 'pm') return;
    this.items = items;
    this.activeKey ||= localStorage.getItem(ResearchRecords.lastKey);
    if (!this.current()) this.activeKey = items.find(item => !item.archived)?.key || items[0]?.key || null;
    this.showArchived = this.current()?.archived ?? this.showArchived;
    this.bind();
    this.el('pmStaleBanner').hidden = true;
    this.el('pmTypeFilter').hidden = true;
    this.el('pmStaleBtn').textContent = '旧项目工具';
    this.el('pmStaleBtn').dataset.act = 'advanced-any';
    this.el('pmNewProjectBtn').textContent = '＋ 新建条目';
    document.querySelector('#page-pm .page-head h1').textContent = '科研条目';
    this.el('pmProjectSearch').placeholder = '搜索条目、目录或进度';
    this.el('pmHeadSub').textContent = items.filter(item => !item.archived).length + ' 个进行中条目';
    this.renderList();
    this.renderDetail();
  },

  open(key, pane = 'files') {
    this.activeKey = key;
    this.pane = pane;
    this.editingNote = null;
    this.noteLimit = 30;
    this.folders = new Map();
    this.treeRoot = '';
    this.treeRootKey = null;
    this.shortcutState = new Map();
    this.shortcutRelSet = null;
    ++this.searchRun;
    return App.navigate('pm');
  },

  renderList() {
    const e = this.esc;
    const term = this.filterText.trim().toLowerCase();
    const canReorder = !term;
    const items = this.items.filter(item => item.archived === this.showArchived &&
      (!term || [item.name, item.folder, ...ResearchRecords.visibleNotes(item).map(note => note.text)].some(value => value.toLowerCase().includes(term))));
    this.el('pmProjectList').innerHTML = `
      <div class="pm-list-tools" aria-label="条目范围">
        <button class="btn" data-act="list-active" aria-pressed="${!this.showArchived}">进行中</button>
        <button class="btn" data-act="list-archived" aria-pressed="${this.showArchived}">已归档</button>
        ${canReorder && items.length > 1 ? '<span class="pm-sort-hint">可拖拽排序</span>' : ''}
      </div>
      ${items.map((item, idx) => {
        const last = ResearchRecords.visibleNotes(item)[0];
        return `<div class="pm-project-row" data-key="${e(item.key)}" ${canReorder ? 'draggable="true"' : ''}>
          <button type="button" class="pm-project-button" data-act="select" data-key="${e(item.key)}" aria-current="${item.key === this.activeKey}">
            <strong>${e(item.name)}</strong><small>${e(last?.text || '还没记进度')}</small><small>${e(this.stamp(last?.at))}</small>
          </button>
          ${canReorder && items.length > 1 ? `<div class="pm-project-sort">
            <button type="button" class="pm-sort-btn" data-act="move-up" data-key="${e(item.key)}" title="上移" aria-label="上移" ${idx === 0 ? 'disabled' : ''}>↑</button>
            <button type="button" class="pm-sort-btn" data-act="move-down" data-key="${e(item.key)}" title="下移" aria-label="下移" ${idx === items.length - 1 ? 'disabled' : ''}>↓</button>
          </div>` : ''}
        </div>`;
      }).join('') || '<div class="pm-empty">这个范围没有匹配的条目。</div>'}`;
  },

  renderDetail() {
    const e = this.esc;
    const box = this.el('pmDetail');
    const item = this.current();
    if (!item) {
      box.innerHTML = '<div class="pm-empty"><b>还没有条目</b>新建一个条目，关联已有文件夹，就可以打开资料和记录进度。</div>';
      return;
    }
    localStorage.setItem(ResearchRecords.lastKey, item.key);
    const cached = localStorage.getItem('research-workbench.open-folders.' + item.key);
    try { this.openDirs = new Set(cached ? JSON.parse(cached) : []); }
    catch { this.openDirs = new Set(); }
    this.openDirs.add(item.folder);
    this.folders = new Map();
    ++this.searchRun;
    if (this.treeRootKey !== item.key) {
      this.treeRootKey = item.key;
      this.treeRoot = '';
      this.shortcutState = new Map();
      this.shortcutRelSet = null;
    }
    box.innerHTML = `
      <section class="pm-card pm-item-head">
        <div class="pm-item-title"><h2>${e(item.name)}</h2>
          ${item.archived ? '<span class="pm-chip">已归档</span>' : ''}
          <button class="btn" data-act="new-task">＋ 待办</button>
          <button class="btn" data-act="ask">回顾进度</button>
          <details class="pm-more"><summary>更多操作</summary>
            <button class="btn" data-act="edit">编辑条目</button>
            <button class="btn" data-act="archive">${item.archived ? '恢复为进行中' : '归档条目'}</button>
            ${item.source === 'project' ? '<button class="btn" data-act="advanced">版本与交付</button>' : ''}
          </details>
        </div>
        <div class="pm-folder-line">
          <span class="pm-folder-path" title="${e(item.folder)}">${e(item.folder || '未关联文件夹')}</span>
          <button class="btn" data-act="open-folder" ${item.folder ? '' : 'disabled'}>打开文件夹</button>
          <button class="btn" data-act="edit">${item.folder ? '更换位置' : '关联文件夹'}</button>
        </div>
      </section>
      <div id="pmShortcuts"></div>
      <div class="pm-pane-tabs" role="group" aria-label="条目详情">
        <button class="btn" data-act="pane-files">文件</button>
        <button class="btn" data-act="pane-notes">进度</button>
      </div>
      <div class="pm-split">
        <section class="pm-card pm-files">
          <header class="pm-section-head"><h3>文件</h3><span class="pm-tree-crumb" id="pmTreeCrumb"></span><button class="btn" data-act="refresh">刷新</button></header>
          <form id="pmFindForm" class="pm-find-form">
            <input class="input" type="search" id="pmFindFile" placeholder="在关联文件夹中搜索文件名" aria-label="搜索文件名" maxlength="200">
            <button class="btn" type="submit">搜索</button>
          </form>
          <div id="pmPinned"></div><div class="pm-tree" id="pmTree" aria-live="polite"></div>
        </section>
        <section class="pm-card pm-progress">
          <header class="pm-section-head"><h3>进度记录</h3><span class="pm-hint">自动记录日期</span></header>
          <textarea class="input" id="pmNoteInput" rows="3" maxlength="600" aria-label="记录进度" placeholder="做了什么？下次先做什么？"></textarea>
          <div class="pm-note-actions"><button class="btn btn-primary" data-act="save-note">记一句</button><span id="pmNoteStatus" role="status"></span></div>
          <div class="pm-notes" id="pmNotes"></div>
        </section>
      </div>`;
    const draft = this.draft(item.key);
    this.noteInput().value = draft;
    this.el('pmNoteStatus').textContent = draft ? '已恢复草稿' : '';
    this.setPane(this.pane || 'files');
    this.renderNotes();
    this.renderPinned();
    this.renderShortcuts();
    this.renderTree();
    void this.refreshShortcuts();
    if (item.folder) void this.loadFolder(this.treeRoot || item.folder);
  },

  setPane(pane) {
    this.pane = pane;
    this.el('pmDetail').dataset.pane = pane;
    this.el('pmDetail').querySelectorAll('[data-act^="pane-"]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.act === 'pane-' + pane));
    });
  },

  async loadFolder(folder) {
    const cache = this.folders;
    const key = this.activeKey;
    if (cache.has(folder)) return;
    cache.set(folder, { loading: true });
    this.renderTree();
    let result;
    try { result = await window.api.pm.readFolder(key, folder); }
    catch (error) { result = { ok: false, error: error.message }; }
    if (cache !== this.folders || key !== this.activeKey || App.state.activePage !== 'pm') return;
    cache.set(folder, result);
    if (!this.fileQuery) this.renderTree();
    if (result.ok) {
      for (const child of result.children) {
        if (child.type === 'dir' && this.openDirs.has(child.path)) void this.loadFolder(child.path);
      }
    }
  },

  fileRow(file, subtitle = '') {
    const e = this.esc;
    const item = this.current();
    const pinned = (item.raw.pinnedResearchFiles || []).find(pin => pin.path === file.path);
    const path = e(file.path);
    return `<div class="pm-file-row">
      <button class="pm-file" data-act="open-file" data-path="${path}" title="${path}">
        <span class="pm-file-name">${e(file.name)}</span>
        <small>${e(subtitle || this.stamp(file.mtime))}</small>
      </button>
      <button class="pm-mini" data-act="pin" data-path="${path}" aria-label="${pinned ? '取消置顶' : '置顶文件'}" title="${pinned ? '取消置顶' : '置顶文件'}">${pinned ? '★' : '☆'}</button>
      <button class="pm-mini" data-act="reveal" data-path="${path}" aria-label="在资源管理器中定位" title="在资源管理器中定位">↗</button>
    </div>`;
  },

  renderPinned() {
    const item = this.current();
    const pins = item.raw.pinnedResearchFiles || [];
    const recent = (item.raw.recentResearchFiles || []).filter(file => !pins.some(pin => pin.path === file.path));
    this.el('pmPinned').innerHTML = [
      ['常用文件', pins], ['最近打开', recent]
    ].filter(([, files]) => files.length).map(([label, files]) => `<details class="pm-files-section" ${label === '常用文件' ? 'open' : ''}>
      <summary>${label}</summary>${files.map(file => this.fileRow(file, file.label || '') +
        (label === '常用文件' ? `<select class="input pm-file-label" data-pin-label="${this.esc(file.path)}" aria-label="设置常用文件标记">
          ${['', '当前稿', '导师意见', '回复信', '原始数据', '计算结果'].map(tag =>
            `<option value="${tag}" ${tag === (file.label || '') ? 'selected' : ''}>${tag || '文件标记'}</option>`).join('')}
        </select>` : '')).join('')}</details>`).join('');
  },

  /* ---------- 快捷入口：只登记条目内的子目录位置，不复制、不移动任何内容 ---------- */

  shortcutList() {
    const raw = this.current()?.raw.shortcuts;
    return (Array.isArray(raw) ? raw : []).filter(sc => sc && sc.rel).map(sc => ({ ...sc }));
  },

  shortcutRels() {
    return new Set(this.shortcutList().map(sc => sc.rel));
  },

  /** 相对条目根目录的子路径；不在根内返回 '' */
  relOf(root, full) {
    const parts = value => String(value == null ? '' : value).replace(/[\\/]+/g, '/').split('/').filter(Boolean);
    const base = parts(root);
    const target = parts(full);
    if (!base.length || target.length <= base.length) return '';
    for (let i = 0; i < base.length; i++) {
      if (base[i].toLowerCase() !== target[i].toLowerCase()) return '';
    }
    return target.slice(base.length).join('\\');
  },

  dirStar(node) {
    const rels = this.shortcutRelSet || (this.shortcutRelSet = this.shortcutRels());
    const rel = this.relOf(this.current()?.folder, node.path);
    const on = Boolean(rel) && rels.has(rel);
    const label = on ? '取消快捷入口' : '设为快捷入口';
    return `<button class="pm-dir-star${on ? ' is-on' : ''}" data-act="shortcut-toggle" data-path="${this.esc(node.path)}" aria-pressed="${on}" title="${label}" aria-label="${label}">${on ? '★' : '☆'}</button>`;
  },

  renderShortcuts() {
    const e = this.esc;
    const box = this.el('pmShortcuts');
    const item = this.current();
    if (!box || !item) return;
    const list = this.shortcutList();
    this.shortcutRelSet = new Set(list.map(sc => sc.rel));
    const rows = list.map(sc => {
      const state = this.shortcutState.get(sc.id);
      const stale = state ? state.ok === false : false;
      const shown = state?.path || sc.path || '';
      const active = Boolean(this.treeRoot) && Boolean(shown) && this.treeRoot === shown;
      return `<div class="pm-shortcut${stale ? ' is-stale' : ''}${active ? ' is-active' : ''}" data-id="${e(sc.id)}">
        <div class="pm-shortcut-head">
          <span class="pm-shortcut-ico" aria-hidden="true">▣</span>
          <span class="pm-shortcut-name" title="${e(sc.rel)}">${e(sc.name || sc.rel)}</span>
          ${stale ? '<span class="pm-chip red">已失效</span>' : ''}
          ${!stale && state?.relocated ? '<span class="pm-chip">已自动接上</span>' : ''}
        </div>
        <div class="pm-shortcut-path" title="${e(shown)}">${stale ? '原路径已找不到' : e('\\' + sc.rel)}</div>
        <div class="pm-shortcut-actions">
          ${stale
            ? `<button class="btn" data-act="shortcut-relocate" data-id="${e(sc.id)}">重新定位</button>`
            : `<button class="btn" data-act="shortcut-focus" data-id="${e(sc.id)}">浏览</button>
               <button class="btn" data-act="shortcut-open" data-id="${e(sc.id)}">打开</button>`}
          <button class="btn pm-mini danger" data-act="shortcut-remove" data-id="${e(sc.id)}" title="移除快捷入口，不删除文件夹">移除</button>
        </div>
      </div>`;
    }).join('');
    box.innerHTML = `<section class="pm-card pm-shortcuts" aria-label="快捷入口">
      <header class="pm-section-head"><h3>快捷入口</h3><span class="pm-hint">只记录位置，不复制、不移动文件</span>
        <button class="btn" data-act="shortcut-add" style="margin-left:auto"
          title="${item.folder ? (list.length >= 12 ? '最多 12 个，先移除不用的' : '从条目文件夹里选一个子目录') : '先给条目关联文件夹'}"
          ${(!item.folder || list.length >= 12) ? 'disabled' : ''}>＋ 添加快捷入口</button>
      </header>
      ${list.length
        ? `<div class="pm-shortcut-grid">${rows}</div>`
        : `<div class="pm-empty"><b>${item.folder ? '还没有快捷入口' : '先关联文件夹'}</b>${item.folder
          ? '把常去的子文件夹加到这里，进条目点一下就到。文件夹和文件都留在原处。'
          : '关联文件夹之后，就能把里面的子目录设成快捷入口。'}</div>`}
    </section>`;
  },

  async refreshShortcuts() {
    const item = this.current();
    if (!item) return;
    let result;
    try { result = await window.api.pm.shortcutStatus(item.key); }
    catch { return; }
    if (this.activeKey !== item.key || App.state.activePage !== 'pm') return;
    this.shortcutState = new Map((result.shortcuts || []).map(row => [row.id, row]));
    this.renderShortcuts();
    if (!this.fileQuery) this.renderTree();
  },

  async removeShortcutEntry(id) {
    const item = this.current();
    if (!item) return;
    const target = this.shortcutList().find(sc => sc.id === id);
    const state = this.shortcutState.get(id);
    const record = await window.api.pm.removeShortcut(item.key, id);
    this.replaceItem(item, record);
    this.shortcutState.delete(id);
    this.shortcutRelSet = null;
    this.renderShortcuts();
    if (!this.fileQuery) this.renderTree();
    App.toast('已移除快捷入口「' + (target?.name || state?.name || '') + '」，文件夹和里面的文件仍在原处');
  },

  async toggleShortcut(path) {
    const item = this.current();
    if (!item || !path) return;
    const rel = this.relOf(item.folder, path);
    if (!rel) throw new Error('只能把条目文件夹内的目录设为快捷入口');
    const existing = this.shortcutList().find(sc => sc.rel === rel);
    if (existing) return this.removeShortcutEntry(existing.id);
    const record = await window.api.pm.addShortcut(item.key, path);
    this.replaceItem(item, record);
    this.shortcutRelSet = null;
    this.renderShortcuts();
    await this.refreshShortcuts();
    if (!this.fileQuery) this.renderTree();
    App.toast('已添加快捷入口「' + (path.split(/[\\/]/).filter(Boolean).pop() || '') + '」· 仅记录位置，未复制或移动任何文件');
  },

  focusShortcut(id) {
    const item = this.current();
    if (!item) return;
    const state = this.shortcutState.get(id);
    const target = state?.path || this.shortcutList().find(sc => sc.id === id)?.path;
    if (!target) throw new Error('这个快捷入口没有可用路径，先重新定位');
    this.treeRoot = target;
    this.openDirs.add(target);
    localStorage.setItem('research-workbench.open-folders.' + item.key, JSON.stringify([...this.openDirs]));
    if (this.fileQuery) {
      this.fileQuery = '';
      const input = this.el('pmFindFile');
      if (input) input.value = '';
    }
    this.renderTree();
    this.renderShortcuts();
    void this.loadFolder(target);
  },

  treeHtml(folder) {
    const e = this.esc;
    const state = this.folders.get(folder);
    if (!state || state.loading) return '<p class="pm-hint">正在读取目录…</p>';
    if (!state.ok) return `<p class="pm-alert">${e(state.error)} <button class="btn" data-act="retry-folder" data-path="${e(folder)}">重试</button></p>`;
    if (!state.children.length) return '<p class="pm-hint">此文件夹为空。</p>';
    return state.children.map(node => node.type === 'file' ? this.fileRow(node) : `<div class="pm-node">
      <div class="pm-dir-row">
        <button class="pm-dir" data-act="toggle-dir" data-path="${e(node.path)}" aria-expanded="${this.openDirs.has(node.path)}">
          <span class="pm-caret">${this.openDirs.has(node.path) ? '▾' : '▸'}</span><span class="pm-file-name">${e(node.name)}</span>
        </button>
        ${this.dirStar(node)}
      </div>
      ${this.openDirs.has(node.path) ? `<div class="pm-tree-children">${this.treeHtml(node.path)}</div>` : ''}
    </div>`).join('');
  },

  renderTree() {
    const box = this.el('pmTree');
    const item = this.current();
    if (!box || !item) return;
    this.fileQuery = '';
    this.shortcutRelSet = this.shortcutRels();
    const root = item.folder || '';
    const here = root && this.treeRoot && this.relOf(root, this.treeRoot) ? this.treeRoot : root;
    this.renderCrumb(root, here);
    box.innerHTML = here ? this.treeHtml(here) : '<div class="pm-empty">关联文件夹后可以浏览其中的文件。</div>';
  },

  renderCrumb(root, here) {
    const crumb = this.el('pmTreeCrumb');
    if (!crumb) return;
    const rel = root ? this.relOf(root, here) : '';
    if (!root) { crumb.innerHTML = ''; return; }
    crumb.innerHTML = rel
      ? `<button class="pm-mini" data-act="tree-home" title="回到条目根目录">根目录</button><span class="pm-crumb-sep">›</span><span class="pm-crumb-here" title="${this.esc(rel)}">${this.esc(rel)}</span>`
      : '<span class="pm-hint">根目录</span>';
  },

  async findFiles(query) {
    const run = ++this.searchRun;
    const key = this.activeKey;
    const box = this.el('pmTree');
    this.fileQuery = query;
    if (!query) return this.renderTree();
    box.textContent = '正在搜索文件…';
    let result;
    try { result = await window.api.pm.findFiles(key, query); }
    catch (error) { result = { ok: false, error: error.message }; }
    if (run !== this.searchRun || this.activeKey !== key || this.el('pmTree') !== box) return;
    if (!result.ok) { box.textContent = result.error; return; }
    const status = (result.limited ? '达到搜索上限，可缩小范围或继续浏览。' : '') +
      (result.skipped ? '有 ' + result.skipped + ' 个目录无法读取。' : '');
    box.innerHTML = `<p class="pm-hint">${result.files.length} 个匹配文件。 ${status} <button class="btn" data-act="clear-file-search">返回文件树</button></p>` +
      result.files.map(file => this.fileRow(file, file.relative)).join('');
  },

  renderNotes() {
    const e = this.esc;
    const item = this.current();
    const notes = ResearchRecords.visibleNotes(item);
    const trash = item.notes.filter(note => note.deletedAt);
    this.el('pmNotes').innerHTML = notes.slice(0, this.noteLimit).map(note => `
      <article class="pm-note" data-note-id="${e(note.id)}" tabindex="-1">
        <time class="pm-note-time">${e(this.stamp(note.at))}</time>
        ${this.editingNote === note.id ? `
          <textarea class="input pm-edit-note" aria-label="编辑进度" maxlength="600" rows="3">${e(note.text)}</textarea>
          <div class="pm-note-menu"><button class="btn btn-primary" data-act="apply-note" data-id="${e(note.id)}">保存修改</button><button class="btn" data-act="cancel-note">取消</button></div>
        ` : `
          <div class="pm-note-text">${e(note.text)}</div>
          <div class="pm-note-menu"><button class="pm-mini" data-act="edit-note" data-id="${e(note.id)}">编辑</button>
          <button class="pm-mini" data-act="task-note" data-id="${e(note.id)}">转为待办</button>
          <button class="pm-mini" data-act="trash-note" data-id="${e(note.id)}">移到回收站</button></div>
        `}
        ${note.revisions?.length ? `<details class="pm-history"><summary>修改历史</summary>${note.revisions.map((revision, index) => `<p>${e(this.stamp(revision.at))} · ${e(revision.text)}
          <button class="pm-mini" data-act="restore-revision" data-id="${e(note.id)}" data-index="${index}">恢复此版本</button></p>`).join('')}</details>` : ''}
      </article>`).join('') +
      (notes.length ? '' : '<div class="pm-empty">还没记进度。可以写“图4已更新，下次核对回复信”。</div>') +
      (notes.length > this.noteLimit ? '<button class="btn" data-act="more-notes">查看更多</button>' : '') +
      (trash.length ? `<details class="pm-history"><summary>回收站（${trash.length}）</summary>${trash.map(note =>
        `<p>${e(note.text)} <button class="pm-mini" data-act="restore-note" data-id="${e(note.id)}">恢复</button></p>`).join('')}</details>` : '');
  },

  revealNote(id) {
    const notes = ResearchRecords.visibleNotes(this.current());
    const index = notes.findIndex(note => note.id === id);
    if (index < 0) return;
    this.noteLimit = Math.max(this.noteLimit, index + 1);
    this.renderNotes();
    const row = [...this.el('pmNotes').querySelectorAll('[data-note-id]')].find(node => node.dataset.noteId === id);
    row?.focus();
  },

  async changeNote(action, id, revisionText) {
    const item = this.current();
    if (!item || this.saving.has(item.key)) return;
    const input = this.noteInput();
    const status = this.el('pmNoteStatus');
    const note = item.notes.find(entry => entry.id === id);
    const content = action === 'add' ? input.value.trim() : action === 'edit' ?
      (revisionText ?? this.el('pmNotes').querySelector('.pm-edit-note').value).trim() : '';
    if (['add', 'edit'].includes(action) && !content) { status.textContent = '请先填写内容'; return; }
    this.saving.add(item.key);
    status.textContent = '保存中…';
    try {
      const change = { action, id: id || crypto.randomUUID(), text: content, previous: note?.text };
      const record = await window.api.pm.saveNote(item.key, change);
      this.replaceItem(item, record);
      if (action === 'add' && this.draft(item.key).trim() === content) localStorage.removeItem(this.draftKey(item.key));
      if (this.activeKey === item.key && this.noteInput() === input) {
        if (action === 'add' && input.value.trim() === content) input.value = '';
        this.editingNote = null;
        status.textContent = action === 'delete' ? '已移到回收站' : '已保存';
        this.renderNotes();
      }
      this.renderList();
    } catch (error) {
      status.textContent = '保存失败。' + error.message;
      App.toast(status.textContent, 'error');
    } finally { this.saving.delete(item.key); }
  },

  replaceItem(item, record) {
    if (!record) throw new Error('科研条目已不存在');
    this.items = this.sortItems(this.items.map(value => value.key === item.key ? ResearchRecords.entry(record, item.source) : value));
  },

  async updateItem(item, patch) {
    const record = await window.api.store.update(this.domain(item), item.id, patch);
    this.replaceItem(item, record);
  },

  openDialog(item) {
    const e = this.esc;
    this.editingKey = item?.key || null;
    this.el('pmProjectDialogTitle').textContent = item ? '编辑条目' : '新建条目';
    this.el('pmProjectFields').innerHTML = `
      <p class="pm-error" id="pmProjectError" role="alert" hidden></p>
      <label class="pm-field">名称<input class="input" id="pmEntryName" maxlength="80" required value="${e(item?.name || '')}"></label>
      <label class="pm-field">关联文件夹</label>
      <div class="pm-folder-pick"><input class="input" id="pmEntryFolder" maxlength="900" aria-label="关联文件夹" value="${e(item?.folder || '')}"><button type="button" class="btn" data-act="pick-folder">选择…</button></div>`;
    this.el('pmProjectDialog').showModal();
  },

  async saveItem(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = event.submitter || form.querySelector('[type="submit"]');
    if (submit?.disabled) return;
    if (submit) submit.disabled = true;
    const show = this.el('pmProjectError');
    try {
      const item = this.items.find(value => value.key === this.editingKey);
      const name = this.el('pmEntryName').value.trim();
      const folder = this.el('pmEntryFolder').value.trim();
      if (!name || !folder && !item) throw new Error('请填写名称并选择一个文件夹');
      if (folder && folder !== item?.folder) {
        const info = await window.api.fs.pathInfo(folder);
        if (!(info?.ok && info.isDir) && !String(info?.error || '').includes('浏览器预览')) throw new Error('这个位置不是有效的文件夹');
      }
      if (item) {
        await this.updateItem(item, { name, [item.source === 'pm' ? 'folder' : 'path']: folder });
        this.activeKey = item.key;
      } else {
        const record = await window.api.store.create('pmProjects', { name, folder, notes: [] });
        this.activeKey = 'pm:' + record.id;
      }
      this.el('pmProjectDialog').close();
      await this.render();
    } catch (error) {
      show.textContent = error.message;
      show.hidden = false;
    } finally { if (submit) submit.disabled = false; }
  },

  bind() {
    if (this.bound) return;
    this.bound = true;
    const root = this.el('page-pm');
    root.addEventListener('click', event => {
      const close = event.target.closest('[data-close]');
      if (close) { this.el(close.dataset.close)?.close(); return; }
      const button = event.target.closest('[data-act]');
      if (button) void this.action(button).catch(error => App.toast(this.cleanError(error), 'error'));
    });
    root.addEventListener('input', event => {
      const { id, value } = event.target;
      if (id === 'pmProjectSearch') { this.filterText = value; this.renderList(); }
      if (id === 'pmNoteInput' && this.activeKey) {
        localStorage.setItem(this.draftKey(this.activeKey), value);
        this.el('pmNoteStatus').textContent = value ? '草稿已保留' : '';
      }
    });
    root.addEventListener('keydown', event => {
      if (event.target.id === 'pmNoteInput' && event.key === 'Enter' && event.ctrlKey && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault();
        void this.changeNote('add');
      }
    });
    root.addEventListener('change', event => {
      const path = event.target.dataset.pinLabel;
      if (!path) return;
      const item = this.current();
      const pins = (item.raw.pinnedResearchFiles || []).map(pin => pin.path === path ? { ...pin, label: event.target.value } : pin);
      void this.updateItem(item, { pinnedResearchFiles: pins }).then(() => {
        if (this.activeKey === item.key) this.renderPinned();
      }).catch(error => App.toast(error.message, 'error'));
    });
    root.addEventListener('submit', event => {
      if (event.target.id !== 'pmFindForm') return;
      event.preventDefault();
      void this.findFiles(this.el('pmFindFile').value.trim());
    });
    this.el('pmProjectForm').addEventListener('submit', event => this.saveItem(event));
    this.el('pmNewProjectBtn').addEventListener('click', () => this.openDialog());

    const listBox = this.el('pmProjectList');
    const clearDropMarks = () => {
      listBox.querySelectorAll('.is-drag-before, .is-drag-after, .is-dragging').forEach(el => {
        el.classList.remove('is-drag-before', 'is-drag-after', 'is-dragging');
      });
    };
    listBox.addEventListener('dragstart', event => {
      const row = event.target.closest('.pm-project-row[draggable="true"]');
      if (!row) return;
      this.dragKey = row.dataset.key;
      row.classList.add('is-dragging');
      event.dataTransfer.effectAllowed = 'move';
      try { event.dataTransfer.setData('text/plain', this.dragKey); } catch { /* ignore */ }
    });
    listBox.addEventListener('dragover', event => {
      if (!this.dragKey) return;
      const row = event.target.closest('.pm-project-row[data-key]');
      if (!row || row.dataset.key === this.dragKey) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      const rect = row.getBoundingClientRect();
      const after = (event.clientY - rect.top) > rect.height / 2;
      listBox.querySelectorAll('.is-drag-before, .is-drag-after').forEach(el => {
        if (el !== row) el.classList.remove('is-drag-before', 'is-drag-after');
      });
      row.classList.toggle('is-drag-before', !after);
      row.classList.toggle('is-drag-after', after);
    });
    listBox.addEventListener('drop', event => {
      if (!this.dragKey) return;
      const row = event.target.closest('.pm-project-row[data-key]');
      if (!row) return;
      event.preventDefault();
      const rect = row.getBoundingClientRect();
      const after = (event.clientY - rect.top) > rect.height / 2;
      const src = this.dragKey;
      const dst = row.dataset.key;
      this.dragKey = null;
      clearDropMarks();
      this.reorderItem(src, dst, after);
    });
    listBox.addEventListener('dragend', () => {
      this.dragKey = null;
      clearDropMarks();
    });
  },

  async action(button) {
    const { act, path, key, id } = button.dataset;
    const item = this.current();
    const note = item?.notes.find(entry => entry.id === id);
    switch (act) {
      case 'select': return this.open(key);
      case 'move-up': return this.moveItem(key, -1);
      case 'move-down': return this.moveItem(key, 1);
      case 'list-active': case 'list-archived':
        this.showArchived = act === 'list-archived'; return this.renderList();
      case 'edit': return this.openDialog(item);
      case 'pick-folder': {
        const folder = await window.api.dialog.pickProjectFolder();
        if (folder && this.el('pmProjectDialog').open) this.el('pmEntryFolder').value = folder;
        return;
      }
      case 'archive':
        await this.updateItem(item, { archivedAt: item.archived ? null : new Date().toISOString() });
        return this.render();
      case 'advanced':
        Projects.activeId = item.id;
        return App.navigate('projects');
      case 'advanced-any': return App.navigate('projects');
      case 'pane-files': return this.setPane('files');
      case 'pane-notes': return this.setPane('notes');
      case 'refresh':
        this.el('pmFindFile').value = '';
        this.fileQuery = '';
        ++this.searchRun;
        this.folders = new Map();
        void this.refreshShortcuts();
        return (this.treeRoot || item.folder) ? this.loadFolder(this.treeRoot || item.folder) : this.renderTree();
      case 'shortcut-add': {
        const result = await window.api.pm.pickShortcutFolder(item.key);
        if (!result.ok) {
          if (result.canceled) return;
          throw new Error(result.error || '没能添加快捷入口');
        }
        this.replaceItem(item, result.record);
        this.shortcutRelSet = null;
        this.renderShortcuts();
        await this.refreshShortcuts();
        App.toast('已添加快捷入口「' + (result.name || '') + '」· 仅记录位置，未复制或移动任何文件');
        return;
      }
      case 'shortcut-toggle': return this.toggleShortcut(path);
      case 'shortcut-remove': return this.removeShortcutEntry(id);
      case 'shortcut-focus': return this.focusShortcut(id);
      case 'shortcut-open': {
        const state = this.shortcutState.get(id);
        if (!state?.ok || !state.path) throw new Error('这个快捷入口已失效，先重新定位');
        const result = await window.api.pm.openFolder(item.key, state.path);
        if (!result.ok) throw new Error(result.error);
        return;
      }
      case 'shortcut-relocate': {
        const result = await window.api.pm.relocateShortcut(item.key, id);
        if (!result.ok) {
          if (result.canceled) return;
          throw new Error(result.error || '没能重新定位');
        }
        this.replaceItem(item, result.record);
        this.shortcutRelSet = null;
        this.renderShortcuts();
        await this.refreshShortcuts();
        App.toast('已重新定位「' + (result.name || '') + '」');
        return;
      }
      case 'tree-home':
        this.treeRoot = '';
        this.renderTree();
        this.renderShortcuts();
        return;
      case 'clear-file-search':
        ++this.searchRun;
        this.el('pmFindFile').value = '';
        return this.renderTree();
      case 'toggle-dir':
        if (this.openDirs.has(path)) this.openDirs.delete(path);
        else this.openDirs.add(path);
        localStorage.setItem('research-workbench.open-folders.' + item.key, JSON.stringify([...this.openDirs]));
        this.renderTree();
        if (this.openDirs.has(path)) return this.loadFolder(path);
        return;
      case 'retry-folder': this.folders.delete(path); return this.loadFolder(path);
      case 'open-folder': {
        const result = await window.api.pm.openFolder(item.key);
        if (!result.ok) throw new Error(result.error);
        return;
      }
      case 'reveal': {
        const result = await window.api.pm.revealFile(path);
        if (!result.ok) throw new Error(result.error);
        return;
      }
      case 'open-file': {
        const result = await window.api.pm.openFile(path);
        if (!result.ok) throw new Error(result.error);
        const current = this.items.find(entry => entry.key === item.key);
        const recent = (current?.raw.recentResearchFiles || []).filter(file => file.path !== path);
        await this.updateItem(item, { recentResearchFiles: [{ name: path.split(/[\\/]/).pop(), path }, ...recent].slice(0, 6) });
        if (this.activeKey === item.key) this.renderPinned();
        return;
      }
      case 'pin': {
        const pins = item.raw.pinnedResearchFiles || [];
        const next = pins.some(file => file.path === path) ? pins.filter(file => file.path !== path) : [...pins, { path, name: path.split(/[\\/]/).pop() }];
        await this.updateItem(item, { pinnedResearchFiles: next });
        if (this.activeKey === item.key) {
          this.renderPinned();
          if (this.fileQuery) await this.findFiles(this.fileQuery);
          else this.renderTree();
        }
        return;
      }
      case 'save-note': return this.changeNote('add');
      case 'edit-note':
        this.editingNote = id;
        this.renderNotes();
        this.el('pmNotes').querySelector('.pm-edit-note')?.focus();
        return;
      case 'cancel-note': this.editingNote = null; return this.renderNotes();
      case 'apply-note': return this.changeNote('edit', id);
      case 'trash-note': return this.changeNote('delete', id);
      case 'restore-note': return this.changeNote('restore', id);
      case 'restore-revision': return this.changeNote('edit', id, note?.revisions?.[Number(button.dataset.index)]?.text);
      case 'more-notes': this.noteLimit += 30; return this.renderNotes();
      case 'new-task': case 'task-note':
        return Tasks.openFromPage(null, { projectId: item.taskId, title: (note?.text || '').slice(0, 100) });
      case 'ask': {
        const ready = await Assistant.open(item);
        if (ready && App.state.activePage === 'assistant') {
          const input = this.el('chatInput');
          if (!input.value.trim()) {
            input.value = '回顾当前科研条目的进度，提炼卡点与下一步。';
            input.dispatchEvent(new Event('input'));
          }
          input.focus();
        }
        return;
      }
    }
  }
};

window.ResearchPM = ResearchPM;
