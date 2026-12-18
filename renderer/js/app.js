'use strict';

/* ============ 核心工具与导航 ============ */

const App = {
  state: {
    settings: null,
    projects: [],
    activePage: 'today'
  },

  /* ---------- 通用工具 ---------- */
  el(id) { return document.getElementById(id); },

  esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  },

  toast(msg, type = 'info', ms = 3200) {
    const root = this.el('toastRoot');
    const t = document.createElement('div');
    t.className = `toast ${type === 'error' ? 'err' : type === 'ok' ? 'ok' : ''}`;
    t.textContent = msg;
    root.appendChild(t);
    setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity .3s'; }, ms - 300);
    setTimeout(() => t.remove(), ms);
  },

  todayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  },

  fmtDate(input) {
    if (!input) return '';
    // 兼容 Date 对象与 YYYY-MM-DD 字符串；非法输入原样返回
    let s = input instanceof Date
      ? `${input.getFullYear()}-${String(input.getMonth() + 1).padStart(2, '0')}-${String(input.getDate()).padStart(2, '0')}`
      : String(input);
    if (!/^\d{4}-\d{2}-\d{2}/.test(s)) return s;
    const d = new Date(s.slice(0, 10) + 'T00:00:00');
    if (Number.isNaN(d.getTime())) return s;
    const w = ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];
    const [, m, day] = s.slice(0, 10).split('-');
    return `${Number(m)}月${Number(day)}日 周${w}`;
  },

  priorityLabel(p) { return { high: '高', medium: '中', low: '低' }[p] || '中'; },

  /* ---------- Markdown 渲染（轻量） ---------- */
  markdown(text) {
    if (!text) return '';
    let s = this.esc(text);
    // 代码块（``` 围栏，优先于行内代码处理；esc 已转义 < > &，lang 为纯标识符）
    s = s.replace(/```([\w+-]*)\s*\n?([\s\S]*?)```/g, (m, lang, code) => `<pre class="code-block">${lang ? `<span class="code-lang">${lang}</span>` : ''}${code}</pre>`);
    // 代码行
    s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
    // 标题
    s = s.replace(/^### (.*)$/gm, '<h3>$1</h3>');
    s = s.replace(/^## (.*)$/gm, '<h2>$1</h2>');
    s = s.replace(/^# (.*)$/gm, '<h1>$1</h1>');
    // 引用
    s = s.replace(/^&gt; (.*)$/gm, '<blockquote>$1</blockquote>');
    // 无序列表
    s = s.replace(/^[-*] (.*)$/gm, '<li>$1</li>');
    // 有序列表
    s = s.replace(/^\d+[.、] (.*)$/gm, '<li>$1</li>');
    // 粗体
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    // 链接
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank">$1</a>');
    // 分割线
    s = s.replace(/^---$/gm, '<hr>');
    // 段落换行
    const lines = s.split('\n');
    let html = '';
    let inList = false;
    let listType = null;
    for (const line of lines) {
      if (line.startsWith('<li>')) {
        const type = /^\d+[.、]/.test(line.replace(/<[^>]+>/g, '')) ? 'ol' : 'ul';
        if (!inList || listType !== type) {
          if (inList) html += `</${listType}>`;
          html += `<${type}>`;
          inList = true;
          listType = type;
        }
        html += line;
      } else {
        if (inList) { html += `</${listType}>`; inList = false; listType = null; }
        if (line === '' || line === '<hr>') html += line;
        else if (/^<(h1|h2|h3|blockquote|hr)>/.test(line)) html += line;
        else html += `<p>${line}</p>`;
      }
    }
    if (inList) html += `</${listType}>`;
    // 提取 li 里的纯文本用于有序/无序判断时已处理，这里修正 ul/ol 标签
    html = html.replace(/<ol><li/g, '<ul><li').replace(/<\/li><\/ol>/g, '</li></ul>');
    return html;
  },

  /* ---------- 导航 ---------- */
  sinkNavItem(item) {
    if (!item) return;
    clearTimeout(item._projectionTimer);
    item.classList.remove('hologram', 'departing');
    void item.offsetWidth;
    item.classList.add('departing');
    item._projectionTimer = setTimeout(() => item.classList.remove('departing'), 360);
  },

  liftNavItem(item) {
    if (!item || this.projectedNavItem === item) return;
    const items = [...document.querySelectorAll('.nav-item')];
    const previous = this.projectedNavItem;

    this.sinkNavItem(previous);
    items.forEach((navItem) => {
      const isMutedActive = navItem.classList.contains('active') && navItem !== item;
      navItem.classList.toggle('projection-muted', isMutedActive);
      if (navItem !== item && navItem !== previous) navItem.classList.remove('hologram');
    });

    clearTimeout(item._projectionTimer);
    item.classList.remove('departing', 'projection-muted');
    void item.offsetWidth;
    item.classList.add('hologram');
    this.projectedNavItem = item;
  },

  resetNavProjection() {
    const items = [...document.querySelectorAll('.nav-item')];
    const active = items.find((item) => item.classList.contains('active'));
    const previous = this.projectedNavItem;

    if (previous && previous !== active) this.sinkNavItem(previous);
    items.forEach((item) => {
      item.classList.remove('projection-muted');
      if (item !== active && item !== previous) item.classList.remove('hologram');
    });
    if (active) {
      clearTimeout(active._projectionTimer);
      active.classList.remove('departing');
      active.classList.add('hologram');
    }
    this.projectedNavItem = active || null;
  },

  initNavProjection() {
    const nav = document.getElementById('nav');
    const items = [...document.querySelectorAll('.nav-item')];
    items.forEach((item) => {
      item.tabIndex = 0;
      const label = (item.querySelector('span:not(.nav-ico)') || {}).textContent?.trim();
      if (label && !item.title) item.title = label;
      item.addEventListener('pointerenter', () => this.liftNavItem(item));
      item.addEventListener('focus', () => this.liftNavItem(item));
      item.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          item.click();
        }
      });
    });
    nav.addEventListener('pointerleave', () => this.resetNavProjection());
    nav.addEventListener('focusout', (event) => {
      if (!nav.contains(event.relatedTarget)) this.resetNavProjection();
    });
    this.resetNavProjection();
  },

  /** 侧边栏可显示的功能项（直接从 DOM 读取，避免维护第二份清单） */
  navPages() {
    return [...document.querySelectorAll('.nav-item:not([hidden])')].map((n) => ({
      page: n.dataset.page,
      key: n.dataset.visibilityKey || n.dataset.page,
      label: (n.querySelector('span:not(.nav-ico)') || {}).textContent || n.dataset.page
    }));
  },

  fixedNavPages: new Set(['today', 'assistant', 'tasks', 'settings']),
  defaultNavPages: new Set(['today', 'pm', 'submissions', 'tasks', 'dailyPlan', 'literature', 'inspirations', 'assetTrends', 'financeRecords', 'power', 'usage', 'watermark', 'settings']),

  navPageVisible(page, key, map) {
    return this.fixedNavPages.has(page) || (map[key] ?? this.defaultNavPages.has(page));
  },

  /* ---------- 侧边栏分组收纳 ----------
   * 置顶项（今日科研 / AI 问答）留在 #nav 顶层，其余按组折叠。
   * 只移动 DOM 节点、不改 data-page 与点击委托，排序仍以 settings.navOrder 为准。
   */
  navPinned: ['today', 'assistant', 'power', 'usage', 'settings'],
  navGroups: [
    { key: 'research', label: '科研', pages: ['pm', 'submissions', 'tasks', 'dailyPlan', 'board', 'projects', 'literature', 'inspirations', 'reader', 'time'] },
    { key: 'money', label: '资产', pages: ['assetTrends', 'financeRecords'] },
    { key: 'more', label: '更多', pages: ['watermark', 'achievements', 'site', 'reports', 'github', 'fitness'], collapsed: true }
  ],
  navGroupCache: null,

  navGroupState() {
    if (this.navGroupCache) return this.navGroupCache;
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem('research-workbench.nav-groups') || '{}') || {}; } catch (error) { saved = {}; }
    this.navGroupCache = saved;
    return saved;
  },

  saveNavGroupState(state) {
    this.navGroupCache = state;
    try { localStorage.setItem('research-workbench.nav-groups', JSON.stringify(state)); } catch (error) { /* ignore */ }
  },

  /** 首次启动把导航项塞进分组容器；重复调用直接返回 */
  initNavGroups() {
    const nav = document.getElementById('nav');
    if (!nav || nav.dataset.grouped === '1') return;
    nav.dataset.grouped = '1';
    const pinned = new Set(this.navPinned);
    const sections = this.navGroups.map((group) => {
      const section = document.createElement('section');
      section.className = 'nav-group';
      section.dataset.group = group.key;
      const head = document.createElement('button');
      head.type = 'button';
      head.className = 'nav-group-head';
      head.innerHTML = `<span>${group.label}</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>`;
      const body = document.createElement('div');
      body.className = 'nav-group-body';
      section.append(head, body);
      head.addEventListener('click', () => {
        const state = this.navGroupState();
        state[group.key] = section.classList.contains('is-collapsed');
        this.saveNavGroupState({ ...state });
        this.applyNavGroupState();
      });
      return { group, section, body };
    });
    const target = new Map();
    sections.forEach((entry) => entry.group.pages.forEach((page) => target.set(page, entry)));
    const fallback = sections[sections.length - 1];
    [...nav.querySelectorAll('.nav-item')].forEach((item) => {
      if (pinned.has(item.dataset.page)) return;
      (target.get(item.dataset.page) || fallback).body.append(item);
    });
    sections.forEach((entry) => nav.append(entry.section));
    this.applyNavGroupState();
  },

  applyNavGroupState() {
    const state = this.navGroupState();
    document.querySelectorAll('#nav .nav-group').forEach((section) => {
      const config = this.navGroups.find((group) => group.key === section.dataset.group) || {};
      const open = state[section.dataset.group] ?? !config.collapsed;
      section.classList.toggle('is-collapsed', !open);
      const head = section.querySelector('.nav-group-head');
      if (head) head.setAttribute('aria-expanded', String(open));
    });
  },

  setNavGroup(key, open) {
    const state = this.navGroupState();
    state[key] = open;
    this.saveNavGroupState({ ...state });
    this.applyNavGroupState();
  },

  /** 切页时把所在分组展开，避免「点了却看不到当前项」 */
  revealNavGroup(page) {
    const item = document.querySelector(`#nav .nav-item[data-page="${page}"]`);
    const section = item && item.closest('.nav-group');
    if (section && section.classList.contains('is-collapsed')) this.setNavGroup(section.dataset.group, true);
  },

  /** 按设置里的 navVisible 隐藏/显示导航项；当前页被隐藏时自动回到首页 */
  applyNavVisibility(visible) {
    const map = visible || (this.state.settings && this.state.settings.navVisible) || {};
    const nav = document.getElementById('nav');
    const order = this.state.settings?.navOrder;
    if (Array.isArray(order) && nav) {
      // 分组后不能把节点 append 到 #nav（会拆散分组）：组内按 navOrder 重排，置顶项留在 #nav 顶层
      const rank = new Map(order.map((page, index) => [page, index]));
      const sorted = [...nav.querySelectorAll('.nav-item')]
        .sort((a, b) => (rank.get(a.dataset.page) ?? 999) - (rank.get(b.dataset.page) ?? 999));
      sorted.filter((item) => !item.closest('.nav-group-body')).forEach((item) => nav.append(item));
      sorted.filter((item) => item.closest('.nav-group-body')).forEach((item) => item.closest('.nav-group-body').append(item));
      const pinned = [...nav.querySelectorAll(':scope > .nav-item')];
      nav.replaceChildren(...pinned, ...nav.querySelectorAll(':scope > .nav-group'));
    }
    document.querySelectorAll('.nav-item').forEach((n) => {
      const page = n.dataset.page;
      const show = this.navPageVisible(page, n.dataset.visibilityKey || page, map);
      n.classList.toggle('nav-hidden', !show);
      if (!show && page === this.state.activePage) this.navigate('today');
    });
    if (nav) {
      nav.querySelectorAll('.nav-group').forEach((section) => {
        const shown = [...section.querySelectorAll('.nav-item')].some((n) => !n.classList.contains('nav-hidden') && !n.hidden);
        section.classList.toggle('is-empty', !shown);
      });
    }
    this.resetNavProjection();
  },

  async init() {
    const settings = await window.api.store.getSettings();
    this.state.settings = settings;
    this.state.projects = await window.api.store.list('projects');
    this.updateAiStatus();

    // nav 点击采用容器级事件委托（见文件底部 bindNav），此处不再逐项绑定，避免双重触发
    this.initSidebarToggle();
    this.initNavProjection();
    this.initNavGroups();
    this.applyNavVisibility();
    if (settings.startupAnimation === true) window.BootSequence.init();
    this.navigate(['tasks', 'pm'].includes(settings.startupPage) ? settings.startupPage : 'today');
  },

  initSidebarToggle() {
    const sidebar = document.getElementById('sidebar');
    const toggle = document.getElementById('sidebarToggle');
    let collapsed = false;
    try { collapsed = localStorage.getItem('research-workbench.sidebar-collapsed') === '1'; } catch (error) { /* ignore */ }
    const apply = () => {
      sidebar.classList.toggle('collapsed', collapsed);
      document.querySelector('.app').classList.toggle('sidebar-collapsed', collapsed);
      toggle.setAttribute('aria-label', collapsed ? '展开侧边栏' : '收起侧边栏');
      toggle.setAttribute('aria-expanded', String(!collapsed));
    };
    apply();
    toggle.addEventListener('click', () => {
      collapsed = !collapsed;
      apply();
      try { localStorage.setItem('research-workbench.sidebar-collapsed', collapsed ? '1' : '0'); } catch (error) { /* ignore */ }
      setTimeout(() => window.dispatchEvent(new Event('resize')), 280);
    });
  },

  animatePage(page) {
    if (!page) return;
    clearTimeout(page._entryTimer);
    page.classList.remove('page-entering');
    void page.offsetWidth;
    page.classList.add('page-entering');
    page._entryTimer = setTimeout(() => page.classList.remove('page-entering'), 760);
  },

  navigate(page) {
    const previousPage = this.state.activePage;
    if (previousPage === 'assistant' && page !== 'assistant') window.Assistant.researchKey = null;
    this.state.activePage = page;
    const main = document.querySelector('.main');
    const lightWorkspaces = new Set(['today', 'assistant', 'tasks', 'projects', 'pm', 'submissions', 'literature', 'inspirations', 'achievements', 'reports', 'github', 'settings', 'time', 'dailyPlan', 'fitness', 'reader', 'site', 'assetTrends', 'financeRecords', 'power', 'usage', 'watermark']);
    main.dataset.workspace = page;
    main.classList.toggle('workspace-light', lightWorkspaces.has(page));
    document.querySelectorAll('.nav-item').forEach((n) => {
      const active = n.dataset.page === page
        || (page === 'financeRecords' && n.dataset.page === 'assetTrends');
      n.classList.toggle('active', active);
    });
    if (page === 'assetTrends' || page === 'financeRecords') {
      try { localStorage.setItem('research-workbench.money-tab', page); } catch (e) { /* ignore */ }
    }
    this.revealNavGroup(page);
    document.querySelectorAll('.page').forEach((p) => p.classList.toggle('active', p.id === `page-${page}`));
    this.pageScroll ||= {};
    if (previousPage !== page) {
      this.pageScroll[previousPage] = main.scrollTop;
      main.scrollTop = 0;
    }
    this.resetNavProjection();
    const routers = { today: 'TodayResearch', assistant: 'Assistant', tasks: 'Tasks', board: 'Board', literature: 'Literature', reader: 'Reader', projects: 'Projects', pm: 'ResearchPM', submissions: 'Submissions', inspirations: 'Inspirations', achievements: 'Achievements', reports: 'Reports', github: 'Github', time: 'Time', dailyPlan: 'DailyPlan', fitness: 'Fitness', assetTrends: 'AssetTrends', financeRecords: 'FinanceRecords', power: 'PowerMonitor', usage: 'UsageMonitor', watermark: 'WatermarkTool', settings: 'Settings', site: 'Site' };
    const fn = window[routers[page]];
    const activePage = document.getElementById(`page-${page}`);
    if (fn && typeof fn.render === 'function') {
      return Promise.resolve().then(() => fn.render())
        .then(() => {
          if (this.state.activePage === page) {
            if (previousPage !== page) main.scrollTop = this.pageScroll[page] || 0;
            this.animatePage(activePage);
            window.Assistant?.refreshResearchScope();
          }
          return true;
        })
        .catch((error) => {
          console.error(`页面加载失败 (${page}):`, error);
          this.toast(`页面加载失败：${error.message}`, 'error');
          return false;
        });
    } else {
      this.animatePage(activePage);
    }
  },

  updateAiStatus() {
    return window.Assistant?.refreshModelLabel();
  },

  projectName(id) {
    const p = this.state.projectChoices?.find((x) => x.taskId === id) || this.state.projects.find((x) => x.id === id);
    return p ? p.name : null;
  }
};

/* ---------- 弹窗通用 ---------- */
const Modal = {
  open(elId) { document.getElementById(elId).classList.remove('hidden'); },
  close(elId) { document.getElementById(elId).classList.add('hidden'); }
};

/* 挂载到 window，供各模块使用 */
window.App = App;
window.Modal = Modal;

/*
 * 导航容器级事件委托
 * 脚本加载即绑定，不依赖 App.init() 完成（前置 await/异步失败不影响导航可用）。
 * 通过 closest() 命中 .nav-item，preventDefault 阻止 <a> 默认导航/刷新，
 * 再调用 App.navigate 切换功能区域。
 */
(function bindNav() {
  const nav = document.getElementById('nav');
  if (!nav) return;
  nav.addEventListener('click', (event) => {
    const item = event.target.closest('.nav-item');
    if (!item) return;
    event.preventDefault();
    let targetPage = item.dataset.page;
    if (targetPage === 'assetTrends') {
      try {
        const last = localStorage.getItem('research-workbench.money-tab');
        if (last === 'financeRecords' || last === 'assetTrends') targetPage = last;
      } catch (e) { /* ignore */ }
    }
    App.navigate(targetPage);
  });
  document.addEventListener('click', (event) => {
    const tab = event.target.closest('[data-money-tab]');
    if (!tab) return;
    const target = tab.dataset.moneyTab;
    if (target === 'assetTrends' || target === 'financeRecords') App.navigate(target);
  });
})();

/*
 * 手机端改动同步回桌面
 * 手机勾选任务后主进程广播 mobile:data-changed，这里让当前页静默重渲染。
 * 有弹窗/正在编辑时不打断（避免清掉未保存的输入）。
 */
(function bindMobileSync() {
  if (!window.api || !window.api.workbenchSync || typeof window.api.workbenchSync.onDataChanged !== 'function') return;
  const SYNC_PAGES = new Set(['today', 'tasks', 'board', 'dailyPlan', 'projects', 'inspirations', 'financeRecords']);
  // 两套弹窗并存：任务类用 .modal-mask，科研项目用原生 <dialog>。只判其中一种，
  // 另一次就会在用户填表时整页重渲染、清掉未保存的输入。
  const hasOpenOverlay = () => !!document.querySelector('.modal-mask:not(.hidden)') || !!document.querySelector('dialog[open]');
  let timer = null;
  window.api.workbenchSync.onDataChanged(() => {
    if (hasOpenOverlay()) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (hasOpenOverlay()) return;
      const page = App.state.activePage;
      if (SYNC_PAGES.has(page)) App.navigate(page);
      if (window.App && App.toast) App.toast('手机端的改动已同步', 'info', 2000);
    }, 500);
  });
})();
