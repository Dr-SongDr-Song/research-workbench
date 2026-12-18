'use strict';

/*
 * 科研工作台 · 界面图标体系
 * ------------------------------------------------------------------
 * 1) 在 body 内注入一个隐藏的 <svg> sprite，内含 37 个 <symbol>，
 *    统一 viewBox="0 0 24 24"、fill=none / stroke=currentColor /
 *    stroke-width=1.75 / stroke-linecap=round / stroke-linejoin=round。
 * 2) DOMContentLoaded 后：
 *    a. 把 .nav-item[data-page] > .nav-ico 内的两位数字编号替换为 SVG 图标；
 *       只改 .nav-ico 的 innerHTML（子节点），保留该元素本身与 nav-item 的
 *       全部 class / data-* / href，事件绑定不受影响。
 *    b. 按「确定静态」白名单替换按钮里的 Unicode 符号；只在按钮内插入一个
 *       <svg class="ico"> 子节点，不写 id / class / data-*、不改 dataset、
 *       不改按钮的属性与事件目标结构，中文文案原样保留。
 *       注意：所有会被 JS 动态改写文案的按钮一律不进入白名单，
 *       宁可少换，也不让后续 textContent 重设把图标擦掉。
 * 3) 暴露 window.AppIcons = { icon(name, cls), refresh(), has(), names() }。
 *    refresh() 可重复调用且幂等。
 *
 * 约束：仅使用 document.createElementNS / setAttribute 构建 DOM，
 *      不使用 innerHTML 插入任何内容（更不会插入 <script>）；
 *      不依赖任何框架或构建工具；兼容 CSP: script-src 'self'。
 *      图标实例不写内联 style 尺寸，尺寸由 theme-unified.css 的 .ico 控制。
 */

(function (global) {
  var NS = 'http://www.w3.org/2000/svg';
  var XLINK = 'http://www.w3.org/1999/xlink';
  var SPRITE_ID = 'app-icons-sprite';

  /* 所有 <symbol> 内图形的统一笔触属性 */
  var STROKE = {
    'fill': 'none',
    'stroke': 'currentColor',
    'stroke-width': '1.75',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round'
  };

  /* ---------------------------------------------------------------- *
   * 图标注册表：name -> [ [tag, attrs], ... ]
   * 每个图标均使用 24x24 网格，主要笔画落在 x/y = 3..21 的安全区内。
   * ---------------------------------------------------------------- */
  var ICONS = {
    /* ===== 导航图标（16 个） ===== */
    'today': [ // 日晷 / 太阳升起于地平线
      ['path', { d: 'M3 19.5h18' }],
      ['circle', { cx: 12, cy: 11, r: 3.5 }],
      ['path', { d: 'M12 3.5v2' }],
      ['path', { d: 'M4.6 6.6l1.4 1.4' }],
      ['path', { d: 'M19.4 6.6l-1.4 1.4' }],
      ['path', { d: 'M2.5 11h2' }],
      ['path', { d: 'M19.5 11h2' }]
    ],
    'thesis': [ // 论文稿 + 实验标记（论文 / 实验模块）
      ['path', { d: 'M6 3.5h8l4 4V20a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1z' }],
      ['path', { d: 'M14 3.5V8h4' }],
      ['path', { d: 'M8 12h5' }],
      ['path', { d: 'M8 16h3' }],
      ['circle', { cx: 16.5, cy: 16.5, r: 2.5 }]
    ],
    'tasks': [ // 勾选清单
      ['rect', { x: 3, y: 3, width: 18, height: 18, rx: 3 }],
      ['path', { d: 'M7 8.5l1.5 1.5L11 7.5' }],
      ['path', { d: 'M13 8.75h4' }],
      ['path', { d: 'M7 15l1.5 1.5L11 14' }],
      ['path', { d: 'M13 15.25h4' }]
    ],
    'literature': [ // 打开的书
      ['path', { d: 'M12 6.2C9.9 4.6 7 3.9 3.5 4v13.5c3.5-.1 6.4.6 8.5 2.1 2.1-1.5 5-2.2 8.5-2.1V4c-3.5-.1-6.4.6-8.5 2.2z' }],
      ['path', { d: 'M12 6.2v13.4' }]
    ],
    'board': [ // 看板列
      ['rect', { x: 3, y: 4, width: 5, height: 16, rx: 1.5 }],
      ['rect', { x: 9.5, y: 4, width: 5, height: 16, rx: 1.5 }],
      ['rect', { x: 16, y: 4, width: 5, height: 16, rx: 1.5 }],
      ['path', { d: 'M4.5 8h2' }],
      ['path', { d: 'M4.5 11.5h2' }],
      ['path', { d: 'M11 8h2' }],
      ['path', { d: 'M11 11.5h2' }],
      ['path', { d: 'M17.5 8h2' }]
    ],
    'reader': [ // 放大镜 + 文档
      ['rect', { x: 3, y: 3.5, width: 9.5, height: 17, rx: 2 }],
      ['path', { d: 'M6 8h3.5' }],
      ['path', { d: 'M6 11.5h3.5' }],
      ['path', { d: 'M6 15h2' }],
      ['circle', { cx: 16.5, cy: 15, r: 3.5 }],
      ['path', { d: 'M19 17.5L21.5 20' }]
    ],
    'projects': [ // 文件夹 + 流程箭头
      ['path', { d: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z' }],
      ['path', { d: 'M7 13.5h4' }],
      ['path', { d: 'M13.5 11.5l2.5 2-2.5 2' }]
    ],
    'ideas': [ // 灯泡
      ['path', { d: 'M9 18h6' }],
      ['path', { d: 'M10 21h4' }],
      ['path', { d: 'M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1.1 1.9l.1.3h4.8l.1-.3c.1-.7.5-1.4 1.1-1.9A6 6 0 0 0 12 3z' }]
    ],
    'reports': [ // 文档（折角）
      ['path', { d: 'M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z' }],
      ['path', { d: 'M14 3v6h6' }],
      ['path', { d: 'M8 13h8' }],
      ['path', { d: 'M8 16.5h5' }]
    ],
    'github': [ // 代码分支
      ['circle', { cx: 6, cy: 5, r: 2 }],
      ['circle', { cx: 6, cy: 19, r: 2 }],
      ['circle', { cx: 18, cy: 6, r: 2 }],
      ['path', { d: 'M6 7v10' }],
      ['path', { d: 'M18 8v1.5a4 4 0 0 1-4 4H9' }]
    ],
    'time': [ // 时钟
      ['circle', { cx: 12, cy: 12, r: 8.5 }],
      ['path', { d: 'M12 7v5l3.5 2' }]
    ],
    'schedule': [ // 日历 + 日程条
      ['rect', { x: 3.5, y: 5, width: 17, height: 15.5, rx: 2 }],
      ['path', { d: 'M3.5 9.5h17' }],
      ['path', { d: 'M8 3v4' }],
      ['path', { d: 'M16 3v4' }],
      ['path', { d: 'M7.5 13h3' }],
      ['path', { d: 'M13.5 13h3' }],
      ['path', { d: 'M7.5 16.5h3' }]
    ],
    'fitness': [ // 活动 / 心跳
      ['path', { d: 'M3 12h4l2.5-6 4 12 2.5-6h5' }]
    ],
    'achievements': [ // 奖章
      ['path', { d: 'M8.5 9.5L6 3.5h12l-2.5 6' }],
      ['circle', { cx: 12, cy: 14.5, r: 5.5 }],
      ['path', { d: 'M9.8 14.3l1.7 1.7 3.2-3.4' }]
    ],
    'site': [ // 地球
      ['circle', { cx: 12, cy: 12, r: 8.5 }],
      ['path', { d: 'M3.5 12h17' }],
      ['path', { d: 'M12 3.5c2.3 2.3 3.5 5.2 3.5 8.5s-1.2 6.2-3.5 8.5c-2.3-2.3-3.5-5.2-3.5-8.5S9.7 5.8 12 3.5z' }]
    ],
    'finance-records': [
      ['path', { d: 'M3.5 3.5v17h17M7.5 16v-4M12 16V7m4.5 9V9.5' }]
    ],
    'asset-trends': [
      ['path', { d: 'M3.5 3.5v17h17' }],
      ['path', { d: 'm6.5 15.5 4-4 3 2 6-6M16.5 7.5h3v3' }]
    ],
    'settings': [ // 齿轮（8 齿 + 轴心）
      ['circle', { cx: 12, cy: 12, r: 7.5 }],
      ['circle', { cx: 12, cy: 12, r: 2.8 }],
      ['path', { d: 'M12 4.5v-2' }],
      ['path', { d: 'M12 19.5v2' }],
      ['path', { d: 'M4.5 12h-2' }],
      ['path', { d: 'M19.5 12h2' }],
      ['path', { d: 'M6.7 6.7L5.3 5.3' }],
      ['path', { d: 'M17.3 6.7l1.4-1.4' }],
      ['path', { d: 'M6.7 17.3l-1.4 1.4' }],
      ['path', { d: 'M17.3 17.3l1.4 1.4' }]
    ],
    'assistant': [ // 星 / 智能助理
      ['path', { d: 'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z' }],
      ['path', { d: 'M18.5 16.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z' }]
    ],

    /* ===== 通用操作图标（15 个，需求清单） ===== */
    'plus': [
      ['path', { d: 'M12 5v14' }],
      ['path', { d: 'M5 12h14' }]
    ],
    'refresh': [
      ['path', { d: 'M20 11a8 8 0 0 0-13.7-5.7L4 7.5' }],
      ['path', { d: 'M4 4v3.5h3.5' }],
      ['path', { d: 'M4 13a8 8 0 0 0 13.7 5.7l2.3-2.2' }],
      ['path', { d: 'M20 20v-3.5h-3.5' }]
    ],
    'chevron-left': [
      ['path', { d: 'M14.5 5.5L8 12l6.5 6.5' }]
    ],
    'chevron-right': [
      ['path', { d: 'M9.5 5.5L16 12l-6.5 6.5' }]
    ],
    'close': [
      ['path', { d: 'M6 6l12 12' }],
      ['path', { d: 'M18 6L6 18' }]
    ],
    'download': [
      ['path', { d: 'M12 3.5v11' }],
      ['path', { d: 'M7.5 10.5l4.5 4.5 4.5-4.5' }],
      ['path', { d: 'M4.5 18.5h15' }]
    ],
    'menu': [
      ['path', { d: 'M4 7h16' }],
      ['path', { d: 'M4 12h16' }],
      ['path', { d: 'M4 17h16' }]
    ],
    'check': [
      ['path', { d: 'M5 12.5l4.5 4.5L19 7' }]
    ],
    'edit': [
      ['path', { d: 'M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7' }],
      ['path', { d: 'M18.5 2.5a2.1 2.1 0 0 1 3 3L12 15l-4 1 1-4z' }]
    ],
    'trash': [
      ['path', { d: 'M4 7h16' }],
      ['path', { d: 'M9 7V4.5h6V7' }],
      ['path', { d: 'M6 7l1 13h10l1-13' }],
      ['path', { d: 'M10 11v5' }],
      ['path', { d: 'M14 11v5' }]
    ],
    'calendar': [
      ['rect', { x: 3.5, y: 5, width: 17, height: 15.5, rx: 2 }],
      ['path', { d: 'M3.5 9.5h17' }],
      ['path', { d: 'M8 3v4' }],
      ['path', { d: 'M16 3v4' }]
    ],
    'list': [
      ['path', { d: 'M8 6h12' }],
      ['path', { d: 'M8 12h12' }],
      ['path', { d: 'M8 18h12' }],
      ['path', { d: 'M4 6h.01' }],
      ['path', { d: 'M4 12h.01' }],
      ['path', { d: 'M4 18h.01' }]
    ],
    'grid': [
      ['rect', { x: 3.5, y: 3.5, width: 7, height: 7, rx: 1.5 }],
      ['rect', { x: 13.5, y: 3.5, width: 7, height: 7, rx: 1.5 }],
      ['rect', { x: 3.5, y: 13.5, width: 7, height: 7, rx: 1.5 }],
      ['rect', { x: 13.5, y: 13.5, width: 7, height: 7, rx: 1.5 }]
    ],
    'week': [
      ['rect', { x: 3.5, y: 5, width: 17, height: 15.5, rx: 2 }],
      ['path', { d: 'M3.5 9.5h17' }],
      ['path', { d: 'M8 3v4' }],
      ['path', { d: 'M16 3v4' }],
      ['path', { d: 'M3.5 13h17' }],
      ['path', { d: 'M7 16h2' }],
      ['path', { d: 'M11 16h2' }],
      ['path', { d: 'M15 16h2' }]
    ],
    'day': [
      ['rect', { x: 3.5, y: 5, width: 17, height: 15.5, rx: 2 }],
      ['path', { d: 'M3.5 9.5h17' }],
      ['path', { d: 'M8 3v4' }],
      ['path', { d: 'M16 3v4' }],
      ['rect', { x: 8, y: 12.5, width: 8, height: 6, rx: 1.2 }]
    ],

    /* ===== 补充图标（6 个，供后续代码复用） ===== */
    'arrow-left': [
      ['path', { d: 'M20 12H4' }],
      ['path', { d: 'M10 6l-6 6 6 6' }]
    ],
    'arrow-right': [
      ['path', { d: 'M4 12h16' }],
      ['path', { d: 'M14 6l6 6-6 6' }]
    ],
    'search': [
      ['circle', { cx: 10.8, cy: 10.8, r: 6 }],
      ['path', { d: 'M15.2 15.2L20 20' }]
    ],
    'folder': [
      ['path', { d: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z' }]
    ],
    'upload': [
      ['path', { d: 'M12 16V4' }],
      ['path', { d: 'M7.5 8.5L12 4l4.5 4.5' }],
      ['path', { d: 'M4.5 17v2.5h15V17' }]
    ],
    'back': [
      ['path', { d: 'M10 5l-7 7 7 7' }],
      ['path', { d: 'M3 12h11a7 7 0 0 1 7 7' }]
    ],
    'power': [
      ['path', { d: 'M13 2.5L4.5 13.5H12L11 21.5L19.5 10.5H12L13 2.5Z' }]
    ],
    'usage': [
      ['rect', { x: 3, y: 4, width: 18, height: 12, rx: 2 }],
      ['path', { d: 'M8 20h8' }],
      ['path', { d: 'M12 16v4' }],
      ['path', { d: 'M7 11l3-3 2.5 2.5L16.5 7' }]
    ],
    'watermark': [
      ['path', { d: 'M4 7V5a2 2 0 0 1 2-2h2' }],
      ['path', { d: 'M16 3h2a2 2 0 0 1 2 2v2' }],
      ['path', { d: 'M20 17v2a2 2 0 0 1-2 2h-2' }],
      ['path', { d: 'M8 21H6a2 2 0 0 1-2-2v-2' }],
      ['path', { d: 'M7.5 8.8h5' }],
      ['path', { d: 'M7.5 15.2h4.5' }],
      ['path', { d: 'M3.5 12h17' }],
      ['path', { d: 'M15.2 6.8h2.2c.6 0 1 .4 1 .9 0 .4-.2.7-.7 1L15.2 10h3.2' }]
    ],
    'submissions': [
      ['path', { d: 'M21 3L10 14' }],
      ['path', { d: 'M21 3l-6.5 18-3.5-7-7-3.5L21 3z' }]
    ]
  };

  /* ---------------------------------------------------------------- *
   * 侧边栏 data-page -> 图标名
   * ---------------------------------------------------------------- */
  var NAV_MAP = {
    'today': 'today',
    'assistant': 'assistant',
    'tasks': 'tasks',
    'literature': 'literature',
    'board': 'board',
    'reader': 'reader',
    'projects': 'projects',
    'pm': 'thesis',
    'submissions': 'submissions',
    'inspirations': 'ideas',
    'reports': 'reports',
    'github': 'github',
    'time': 'time',
    'dailyPlan': 'schedule',
    'fitness': 'fitness',
    'achievements': 'achievements',
    'site': 'site',
    'assetTrends': 'asset-trends',
    'financeRecords': 'finance-records',
    'power': 'power',
    'usage': 'usage',
    'watermark': 'watermark',
    'settings': 'settings'
  };

  /* Unicode 符号表（用码位转义，避免源文件编码差异） */
  var G = {
    PLUS: ['\uFF0B', '+'],              // ＋ / +
    REFRESH: ['\u27F3', '\u21BB'],       // ⟳ / ↻
    CHEV_L: ['\u2039'],                 // ‹
    CHEV_R: ['\u203A'],                 // ›
    ARROW_L: ['\u2190'],                // ←
    ARROW_R: ['\u2192'],                // →
    CLOSE: ['\u2715', '\u2716', '\u00D7'], // ✕ / ✖ / ×
    MENU: ['\u2630'],                   // ☰
    DOWNLOAD: ['\u21E9']                // ⇩
  };

  /* ---------------------------------------------------------------- *
   * 按钮白名单（保守版）：只按 id 定位，只处理「确定静态」的按钮。
   *
   * 排除原则（主理人追加约束）：任何会被 JS 动态改写文案的
   * 按钮一律不进入白名单，宁可少换，也不让后续 textContent 重设把图标
   * 擦掉或破坏事件目标结构。tasks.js 正在重写，#tcPrev / #tcNext /
   * #tcToday / #tcClear 会随「月/周/日/列表」视图改成「‹ 上一周」等；
   * #planWeekPrev / #planWeekNext / #reportGenerate 等也可能被重设。
   *
   * 明确排除（原 30 条中移除 22 条）：
   *   视图切换/可能被重写：tcPrev, tcNext, planWeekPrev, planWeekNext,
   *     openTaskModal, splitAddStep, planAddBtn, timeLogBtn, fitAddPlanBtn,
   *     fitLogBtn, addProjectBtn, addMilestoneBtn, addProjectTaskBtn,
   *     addProjectAssetBtn, achAddFiles, ghKeywordAdd, ghRepoAdd,
   *     ghFetchTrending, ghRefreshReleases, openLitModal, litAddCollection
   *   非白名单确认项：agentTaskClose（未列入主理人确认清单，暂不处理）
   *   另有 literature-layout.js:45 的 .lit-collapse-btn 用 textContent
   *     覆写「◀/▶」、tasks.js:350 的 #naturalAddBtn、site.js:86/99 的
   *     #siteSyncNow 用 textContent 做状态切换，均始终排除。
   *
   * 现存 7 条均为纯静态按钮：js/ 中只绑定 click，无 textContent /
   * innerHTML 覆写；其中 #boardRefresh 无 Unicode 符号，采用前置图标。
   * ---------------------------------------------------------------- */
  var BUTTON_RULES = [
    { id: 'boardRefresh',        icon: 'refresh',     glyph: G.REFRESH },
    { id: 'litGraphBack',        icon: 'arrow-left',  glyph: G.ARROW_L },
    { id: 'assistantNew',        icon: 'plus',        glyph: G.PLUS },
    { id: 'assistantSessionsBtn', icon: 'menu',       glyph: G.MENU },
    { id: 'assistantExport',     icon: 'download',    glyph: G.DOWNLOAD },
    { id: 'petChatClose',        icon: 'close',       glyph: G.CLOSE }
  ];

  /* ---------------------------------------------------------------- *
   * 基础工具
   * ---------------------------------------------------------------- */
  function svgEl(tag, attrs) {
    var node = document.createElementNS(NS, tag);
    if (attrs) {
      for (var key in attrs) {
        if (Object.prototype.hasOwnProperty.call(attrs, key)) {
          node.setAttribute(key, String(attrs[key]));
        }
      }
    }
    return node;
  }

  function normalize(name) {
    var n = String(name == null ? '' : name).trim();
    return n.indexOf('ico-') === 0 ? n : 'ico-' + n;
  }

  /* 创建一个图标实例：class="ico[ cls]"，不写内联 style 尺寸 */
  function icon(name, cls) {
    var id = normalize(name);
    var node = svgEl('svg', {
      'class': cls ? ('ico ' + String(cls).trim()) : 'ico',
      'aria-hidden': 'true',
      'focusable': 'false',
      'pointer-events': 'none'
    });
    var use = svgEl('use', { 'href': '#' + id });
    /* 同时写 xlink:href，兼容旧版 WebKit；Chromium/Electron 走 href 即可 */
    use.setAttributeNS(XLINK, 'xlink:href', '#' + id);
    node.appendChild(use);
    return node;
  }

  /* 幂等创建 sprite：已存在则直接返回 */
  function ensureSprite() {
    if (!document.body) return false;
    if (document.getElementById(SPRITE_ID)) return true;

    /* 仅 sprite 容器用内联样式隐藏；图标实例本身不带任何内联 style */
    var sprite = svgEl('svg', {
      'id': SPRITE_ID,
      'class': 'ico-sprite',
      'aria-hidden': 'true',
      'focusable': 'false',
      'width': '0',
      'height': '0',
      'style': 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none'
    });
    var defs = svgEl('defs');
    var keys = Object.keys(ICONS);

    for (var i = 0; i < keys.length; i++) {
      var name = keys[i];
      var symbol = svgEl('symbol', { 'id': 'ico-' + name, 'viewBox': '0 0 24 24' });
      for (var sk in STROKE) {
        if (Object.prototype.hasOwnProperty.call(STROKE, sk)) {
          symbol.setAttribute(sk, STROKE[sk]);
        }
      }
      var shapes = ICONS[name];
      for (var j = 0; j < shapes.length; j++) {
        var attrs = {};
        for (var ak in STROKE) {
          if (Object.prototype.hasOwnProperty.call(STROKE, ak)) attrs[ak] = STROKE[ak];
        }
        var own = shapes[j][1];
        for (var ok in own) {
          if (Object.prototype.hasOwnProperty.call(own, ok)) attrs[ok] = own[ok];
        }
        symbol.appendChild(svgEl(shapes[j][0], attrs));
      }
      defs.appendChild(symbol);
    }
    sprite.appendChild(defs);
    document.body.appendChild(sprite);
    return true;
  }

  /* (a) 导航图标：只替换 .nav-ico 的子节点，元素本身与 nav-item 属性不动 */
  function replaceNavIcons() {
    var items = document.querySelectorAll('.nav-item[data-page]');
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      var holder = item.querySelector('.nav-ico');
      if (!holder) continue;
      /* 已处理过 -> 跳过（幂等） */
      if (holder.getElementsByTagNameNS(NS, 'svg').length) continue;
      var name = NAV_MAP[item.getAttribute('data-page')];
      if (!name) continue; /* 未映射的页面保持原样，绝不猜测 */
      while (holder.firstChild) holder.removeChild(holder.firstChild);
      holder.appendChild(icon(name, 'nav-ico-svg'));
    }
  }

  /* 在按钮的文本节点里把某个符号替换为 SVG；保留其余文本与所有元素子节点 */
  function replaceGlyph(btn, glyphs, iconName) {
    var walker = document.createTreeWalker(btn, NodeFilter.SHOW_TEXT);
    var textNodes = [];
    var node;
    while ((node = walker.nextNode())) textNodes.push(node);

    for (var i = 0; i < textNodes.length; i++) {
      var tn = textNodes[i];
      var value = tn.nodeValue || '';
      var hit = null;
      for (var g = 0; g < glyphs.length; g++) {
        if (value.indexOf(glyphs[g]) !== -1) { hit = glyphs[g]; break; }
      }
      if (hit === null) continue;

      var parts = value.split(hit);
      var frag = document.createDocumentFragment();
      for (var p = 0; p < parts.length; p++) {
        if (p > 0) frag.appendChild(icon(iconName));
        if (parts[p]) frag.appendChild(document.createTextNode(parts[p]));
      }
      tn.parentNode.replaceChild(frag, tn);
      return true;
    }
    return false; /* 符号不存在：按钮保持原样 */
  }

  /* (b) 按钮图标：白名单 + 幂等；不改按钮的任何属性 / dataset / 事件目标 */
  function replaceButtonIcons() {
    for (var i = 0; i < BUTTON_RULES.length; i++) {
      var rule = BUTTON_RULES[i];
      var btn = document.getElementById(rule.id);
      if (!btn) continue;
      /* 已含 svg 图标 -> 跳过（幂等）；不写 data-* 标记 */
      if (btn.getElementsByTagNameNS(NS, 'svg').length) continue;

      if (rule.prepend) {
        btn.insertBefore(icon(rule.icon), btn.firstChild);
      } else if (rule.glyph && rule.glyph.length) {
        replaceGlyph(btn, rule.glyph, rule.icon);
      }
    }
  }

  /* refresh()：可重复调用，幂等 */
  function refresh() {
    if (!ensureSprite()) return false;
    replaceNavIcons();
    replaceButtonIcons();
    return true;
  }

  function has(name) {
    return Object.prototype.hasOwnProperty.call(ICONS, normalize(name).slice(4));
  }

  function names() {
    return Object.keys(ICONS).map(function (n) { return 'ico-' + n; });
  }

  /* 对外 API */
  global.AppIcons = {
    icon: icon,
    refresh: refresh,
    has: has,
    names: names
  };

  /* DOM 就绪后注入；若脚本在 DOMContentLoaded 之后才加载则立即执行 */
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', refresh, { once: true });
  } else {
    refresh();
  }

})(typeof window !== 'undefined' ? window : this);
