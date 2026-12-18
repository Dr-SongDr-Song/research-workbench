'use strict';

window.AssetTrends = (() => {
  const metrics = [
    { key: 'fund', name: '天天基金总资产', color: '#3869d8', tint: '#edf3ff', isDca: false },
    { key: 'cash', name: '活期宝资产', color: '#008678', tint: '#e8f7f2', isDca: false },
    { key: 'growth', name: '进取定投', color: '#8756b3', tint: '#f4edfc', isDca: true },
    { key: 'stable', name: '稳健理财', color: '#b4651f', tint: '#fcf1e5', isDca: true },
  ];
  const day = 86400000;
  const storageKey = 'workbench.assetTrends.preferences';
  const money = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' });
  const moneySigned = new Intl.NumberFormat('zh-CN', {
    style: 'currency', currency: 'CNY', signDisplay: 'exceptZero',
  });
  const moneyCompactSigned = new Intl.NumberFormat('zh-CN', {
    style: 'currency', currency: 'CNY', maximumFractionDigits: 0, signDisplay: 'exceptZero',
  });
  const percentage = new Intl.NumberFormat('zh-CN', {
    style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero',
  });
  const number = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
  const intNumber = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 });
  const shortSignedNum = v => `${v > 0 ? '+' : v < 0 ? '-' : ''}${intNumber.format(Math.round(Math.abs(v)))}`;
  const metricKeys = new Set(metrics.map(metric => metric.key));
  const weekdayNames = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const dcaSchedules = [
    { value: 'workday', label: '每交易日', short: '交易日' },
    { value: 'daily', label: '每天', short: '天' },
    { value: 'w1', label: '每周一', short: '每周一' },
    { value: 'w2', label: '每周二', short: '每周二' },
    { value: 'w3', label: '每周三', short: '每周三' },
    { value: 'w4', label: '每周四', short: '每周四' },
    { value: 'w5', label: '每周五', short: '每周五' },
    { value: 'w6', label: '每周六', short: '每周六' },
    { value: 'w0', label: '每周日', short: '每周日' },
  ];
  const validSchedules = new Set(dcaSchedules.map(s => s.value));
  const scheduleShort = value => dcaSchedules.find(s => s.value === value)?.short || '期';

  const selectors = new Map();
  const views = new Map();
  let settings;
  let rows = null;
  let loadId = 0;
  let mounted = false;
  let refreshing = false;
  let placeholder = '正在读取资产历史…';
  let anchorKey = null;
  let showAllCalMonths = false;
  let editingGoalInline = false;

  let anchorChipBtn;
  let anchorChipText;
  let grainSelectEl;
  let unitSelectEl;
  let forecastSelectEl;
  let dcaToggleBtn;
  let dcaPanelEl;
  let dcaConfigEl;
  let dcaDraft = null;
  let filterStripEl;
  let calendarViewEl;
  let calTipEl;

  const el = id => document.getElementById(id);
  const api = () => window.api?.workbenchSync;
  const active = () => App.state.activePage === 'assetTrends';
  let statusMessage = '', timeInfo = '', statusVersion = 0;
  function formatFundTime(value) {
    if (!value) return '';
    let t = String(value);
    if (/^\d{10}$|^\d{13}$/.test(t)) t = Number(t) * (t.length === 10 ? 1000 : 1);
    else {
      t = t.replace(' ', 'T');
      if (!t.includes('T')) return '';
      if (!/(Z|[+-]\d{2}:\d{2})$/i.test(t)) t += '+08:00';
    }
    const date = new Date(t);
    return Number.isFinite(date.getTime()) ? new Date(date.getTime() + 28800000).toISOString().slice(0,19).replace('T',' ') : '';
  }
  function paintStatus() {
    el('assetTrendsStatus').textContent = [statusMessage, timeInfo].filter(Boolean).join(' · ');
  }
  function setStatus(message) {
    statusMessage = message;
    paintStatus();
    const version = ++statusVersion;
    if (!api()?.status) return;
    api().status().then(data => {
      if (version !== statusVersion) return;
      const reported = formatFundTime(data.fundReportedAt);
      const fetched = formatFundTime(data.fetchedAt);
      timeInfo = [reported ? '天天基金上报时间（北京时间）' + reported : '天天基金上报时间暂不可用',
        !reported && data.dailyProfitDate && '收益日期 ' + data.dailyProfitDate,
        !reported && fetched && '上次成功获取（北京时间）' + fetched].filter(Boolean).join(' · ');
      paintStatus();
    }).catch(() => {});
  }
  const dateKey = timestamp => new Date(timestamp).toISOString().slice(0, 10);
  const dirClass = v => (v > 0.005 ? 'is-up' : v < -0.005 ? 'is-down' : 'is-flat');
  const dirColor = v => (v > 0.005 ? '#dc2626' : v < -0.005 ? '#059669' : '#64748b');

  function dcaRuleFires(schedule, dow) {
    if (schedule === 'daily') return true;
    if (schedule === 'workday') return dow >= 1 && dow <= 5;
    if (schedule.startsWith('w')) return Number(schedule.slice(1)) === dow;
    return false;
  }

  function sumRulesForDow(rules, dow) {
    let sum = 0;
    for (const r of rules || []) {
      if (r.amount > 0 && dcaRuleFires(r.schedule, dow)) sum += r.amount;
    }
    return sum;
  }

  function readSettings() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(storageKey)); } catch {}
    const validUnits = ['amount', 'delta', 'change', 'step'];
    const validGrains = ['day', 'week', 'month'];
    const validLayouts = ['combined', 'split', 'calendar'];
    const validForecasts = [0, 3, 6, 12];
    const legacyDay = Number.isInteger(saved?.dcaWeekday) && saved.dcaWeekday >= 0 && saved.dcaWeekday <= 6
      ? `w${saved.dcaWeekday}` : 'w2';
    const normalizeRules = key => {
      const savedRules = saved?.dcaRules?.[key];
      if (Array.isArray(savedRules) && savedRules.length) {
        return savedRules.map(r => ({
          amount: Math.max(0, Number(r?.amount) || 0),
          schedule: validSchedules.has(r?.schedule) ? r.schedule : 'workday',
        }));
      }
      const oldPlan = saved?.dca?.[key];
      const oldAmt = Math.max(0, Number(oldPlan ? oldPlan.amount : saved?.dcaWeekly?.[key]) || 0);
      const oldSched = validSchedules.has(oldPlan?.schedule) ? oldPlan.schedule : legacyDay;
      if (oldAmt > 0 && (oldSched === 'workday' || oldSched === 'daily')) {
        return [{ amount: oldAmt, schedule: oldSched }, { amount: 0, schedule: 'w2' }];
      }
      return [{ amount: 0, schedule: 'workday' }, { amount: oldAmt, schedule: oldSched }];
    };
    const rawTarget = saved?.targetStablePct;
    const targetStablePct = rawTarget === undefined || rawTarget === null || rawTarget === ''
      ? 70
      : Math.min(100, Math.max(0, Math.round(Number(rawTarget) || 0)));

    let goals;
    if (Array.isArray(saved?.goals)) {
      goals = [...new Set(saved.goals.map(Number).filter(v => Number.isFinite(v) && v > 0).map(Math.round))].sort((a, b) => a - b);
    } else {
      const legacyGoal = saved?.goalAmount === undefined ? 20000 : Math.max(0, Math.round(Number(saved.goalAmount) || 0));
      goals = legacyGoal > 0
        ? [...new Set([legacyGoal, legacyGoal + 10000, legacyGoal + 30000])].sort((a, b) => a - b)
        : [20000, 30000, 50000];
    }

    const rawIncome = Number(saved?.monthlyIncome);
    const monthlyIncome = Number.isFinite(rawIncome) && rawIncome >= 0 ? rawIncome : 3000;
    const rawExpense = Number(saved?.monthlyExpense);
    const monthlyExpense = Number.isFinite(rawExpense) && rawExpense >= 0 ? rawExpense : 1500;

    const rawRateS = Number(saved?.rateStable);
    const rawRateG = Number(saved?.rateGrowth);
    return {
      days: [0, 7, 30, 90].includes(saved?.days) ? saved.days : 30,
      grain: validGrains.includes(saved?.grain) ? saved.grain : 'day',
      layout: validLayouts.includes(saved?.layout) ? saved.layout : 'split',
      unit: validUnits.includes(saved?.unit) ? saved.unit : 'amount',
      forecastMonths: validForecasts.includes(saved?.forecastMonths) ? saved.forecastMonths : 0,
      calendarMetric: metricKeys.has(saved?.calendarMetric) ? saved.calendarMetric : 'fund',
      keys: new Set(Array.isArray(saved?.keys) ? saved.keys.filter(key => metricKeys.has(key)) : metricKeys),
      dcaRules: {
        growth: normalizeRules('growth'),
        stable: normalizeRules('stable'),
      },
      cashReserve: Math.max(0, Number(saved?.cashReserve) || 0),
      targetStablePct,
      goals,
      monthlyIncome,
      monthlyExpense,
      rateStable: Number.isFinite(rawRateS) && rawRateS >= 0 && rawRateS <= 50 ? rawRateS : 3.0,
      rateGrowth: Number.isFinite(rawRateG) && rawRateG >= 0 && rawRateG <= 50 ? rawRateG : 6.0,
    };
  }

  function syncConfigToMain() {
    try {
      api()?.saveTrendsConfig?.({
        dcaRules: settings.dcaRules,
        goals: settings.goals,
        monthlyIncome: settings.monthlyIncome,
        monthlyExpense: settings.monthlyExpense,
        cashReserve: settings.cashReserve,
        targetStablePct: settings.targetStablePct,
        rateStable: settings.rateStable,
        rateGrowth: settings.rateGrowth,
      });
    } catch {}
  }

  function commitSettings() {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ ...settings, keys: [...settings.keys] }));
    } catch {}
    syncConfigToMain();
    draw();
  }

  function createView(title, metric, combined) {
    const card = document.createElement('article');
    card.className = combined ? 'asset-trends-card asset-trends-combined' : 'asset-trends-card asset-trends-integrated';
    if (metric) card.style.setProperty('--asset-line', metric.color);
    card.innerHTML = `
      <div class="asset-trends-card-head">
        <div class="asset-trends-head-left">
          <div class="asset-trends-card-title">
            ${metric ? `<span class="asset-trends-dot" style="background:${metric.color}" aria-hidden="true"></span>` : ''}
            <h2>${title}</h2>
            ${metric?.isDca ? '<span class="asset-trends-dca-tag">定投理财</span>' : ''}
          </div>
          <div class="asset-trends-big-amount"></div>
        </div>
        <div class="asset-trends-head-right">
          <span class="asset-trends-sub-badge" hidden></span>
          <span class="asset-trends-head-badge" hidden></span>
          <p class="asset-trends-unit"></p>
        </div>
      </div>
      <div class="asset-trends-plot" role="img" hidden></div>
      <p class="asset-trends-empty"></p>
      <p class="asset-trends-note" hidden></p>
      <div class="asset-trends-foot" hidden></div>`;
    el('assetTrendsGrid').append(card);
    return {
      card, title, metric, combined,
      plot: card.querySelector('.asset-trends-plot'),
      empty: card.querySelector('.asset-trends-empty'),
      unit: card.querySelector('.asset-trends-unit'),
      bigAmount: card.querySelector('.asset-trends-big-amount'),
      subBadge: card.querySelector('.asset-trends-sub-badge'),
      headBadge: card.querySelector('.asset-trends-head-badge'),
      note: card.querySelector('.asset-trends-note'),
      foot: card.querySelector('.asset-trends-foot'),
    };
  }

  function parseGoalsText(text) {
    return [...new Set(
      String(text || '')
        .split(/[,，\s、;；]+/)
        .map(s => Math.round(Number(s)))
        .filter(v => Number.isFinite(v) && v > 0),
    )].sort((a, b) => a - b);
  }

  function openDcaDrawer(focusId) {
    dcaDraft = {
      rules: {
        growth: settings.dcaRules.growth.map(r => ({ ...r })),
        stable: settings.dcaRules.stable.map(r => ({ ...r })),
      },
      cashReserve: settings.cashReserve,
      targetStablePct: settings.targetStablePct,
      goalsText: (settings.goals || []).join(', '),
      monthlyIncome: settings.monthlyIncome,
      monthlyExpense: settings.monthlyExpense,
      rateStable: settings.rateStable,
      rateGrowth: settings.rateGrowth,
    };
    renderDcaConfig();
    dcaPanelEl.hidden = false;
    dcaToggleBtn.setAttribute('aria-expanded', 'true');
    if (focusId) {
      const target = el(focusId);
      if (target) { target.focus(); target.select?.(); }
    }
  }

  function renderDcaConfig() {
    if (!dcaDraft) return;
    const dcaMetrics = metrics.filter(m => m.isDca);
    const rulesRows = dcaMetrics.map(m => {
      const rules = dcaDraft.rules[m.key];
      const itemsHtml = rules.map((rule, idx) => `
        <span class="asset-trends-dca-rule" data-dca-key="${m.key}" data-dca-idx="${idx}">
          <input type="number" min="0" step="10" value="${rule.amount || ''}" placeholder="0" aria-label="${m.name}第${idx + 1}笔定投金额">
          <span>元/</span>
          <select aria-label="${m.name}第${idx + 1}笔定投周期">
            ${dcaSchedules.map(s => `<option value="${s.value}"${s.value === rule.schedule ? ' selected' : ''}>${s.label}</option>`).join('')}
          </select>
          ${rules.length > 1 ? `<button type="button" class="asset-trends-dca-del" title="删除此笔定投" aria-label="删除此笔定投">×</button>` : ''}
        </span>`).join('');
      return `
        <div class="asset-trends-dca-row">
          <span class="asset-trends-dca-name">
            <span class="asset-trends-dot" style="background:${m.color}"></span>${m.name}：
          </span>
          <div class="asset-trends-dca-rules">
            ${itemsHtml}
            <button type="button" class="asset-trends-dca-add" data-dca-add="${m.key}">＋ 加一笔</button>
          </div>
        </div>`;
    }).join('');

    const targetGrowth = dcaDraft.targetStablePct > 0 ? 100 - dcaDraft.targetStablePct : 0;
    const netMonthly = (Number(dcaDraft.monthlyIncome) || 0) - (Number(dcaDraft.monthlyExpense) || 0);
    const extraRows = `
      <div class="asset-trends-dca-row asset-trends-dca-extra">
        <span class="asset-trends-dca-name">收支与推演源：</span>
        <div class="asset-trends-dca-rules">
          <label class="asset-trends-dca-rule">
            <span>固定月收入</span>
            <input type="number" min="0" step="50" id="assetTrendsMonthlyIncome" value="${dcaDraft.monthlyIncome}" style="width:72px">
            <span>元</span>
          </label>
          <label class="asset-trends-dca-rule">
            <span>每月花销</span>
            <input type="number" min="0" step="50" id="assetTrendsMonthlyExpense" value="${dcaDraft.monthlyExpense}" style="width:72px">
            <span>元</span>
          </label>
          <span class="asset-trends-meta-hint" id="assetTrendsNetSurplusHint">
            每月结余 <strong>${moneySigned.format(netMonthly)}</strong> 归入活期宝，定投从中扣款、未投留存活期宝
          </span>
        </div>
      </div>
      <div class="asset-trends-dca-row asset-trends-dca-extra">
        <span class="asset-trends-dca-name">多目标与预警：</span>
        <div class="asset-trends-dca-rules">
          <label class="asset-trends-dca-rule">
            <span>🎯 多目标(逗号分隔)</span>
            <input type="text" id="assetTrendsGoalsText" value="${dcaDraft.goalsText}" placeholder="20000, 30000, 50000" style="width:168px">
            <span>元</span>
          </label>
          <label class="asset-trends-dca-rule">
            <span>活期宝留底</span>
            <input type="number" min="0" step="100" id="assetTrendsCashReserve" value="${dcaDraft.cashReserve || ''}" placeholder="0">
            <span>元</span>
          </label>
          <label class="asset-trends-dca-rule">
            <span>目标稳健占比</span>
            <input type="number" min="0" max="100" step="5" id="assetTrendsTargetStable" value="${dcaDraft.targetStablePct}" placeholder="70">
            <span>%${dcaDraft.targetStablePct > 0 ? `（进取 ${targetGrowth}%）` : '（已关闭）'}</span>
          </label>
        </div>
      </div>
      <div class="asset-trends-dca-row asset-trends-dca-extra">
        <span class="asset-trends-dca-name">推演年化假设：</span>
        <div class="asset-trends-dca-rules">
          <label class="asset-trends-dca-rule">
            <span>稳健理财</span>
            <input type="number" min="0" max="50" step="0.5" id="assetTrendsRateStable" value="${dcaDraft.rateStable}">
            <span>%</span>
          </label>
          <label class="asset-trends-dca-rule">
            <span>进取定投</span>
            <input type="number" min="0" max="50" step="0.5" id="assetTrendsRateGrowth" value="${dcaDraft.rateGrowth}">
            <span>%</span>
          </label>
          <span class="asset-trends-meta-hint">推演仅聚焦「定投理财」与「总资产」两条主线</span>
        </div>
      </div>`;

    dcaConfigEl.innerHTML = rulesRows + extraRows;
  }

  function updateDcaBtnTooltip() {
    const parts = metrics.filter(m => m.isDca).map(m => {
      const activeRules = (settings.dcaRules[m.key] || []).filter(r => r.amount > 0);
      if (!activeRules.length) return '';
      const shortName = m.key === 'growth' ? '进取' : '稳健';
      const desc = activeRules.map(r => `${r.amount}元/${scheduleShort(r.schedule)}`).join('+');
      return `${shortName} ${desc}`;
    }).filter(Boolean);
    dcaToggleBtn.title = parts.length ? `当前定投：${parts.join(' · ')}` : '点击设置定投规则与攒钱目标';
  }

  function mount() {
    if (mounted) return;
    mounted = true;
    settings = readSettings();
    const toolbar = document.querySelector('.asset-trends-toolbar');

    // 仅在选了自定义基准点时浮现的小胶囊（默认期初完全隐藏）
    anchorChipBtn = document.createElement('button');
    anchorChipBtn.type = 'button';
    anchorChipBtn.className = 'asset-trends-anchor-chip';
    anchorChipBtn.hidden = true;
    anchorChipBtn.title = '点击恢复为期初基准';
    anchorChipBtn.innerHTML = '<span id="assetTrendsAnchorText"></span><span aria-hidden="true">×</span>';

    const controls = document.createElement('div');
    controls.className = 'asset-trends-controls';
    controls.innerHTML = `
      <div class="asset-trends-ranges" role="group" aria-label="图表布局">
        <button type="button" data-layout="split">分开</button>
        <button type="button" data-layout="combined">合并</button>
        <button type="button" data-layout="calendar">日历</button>
      </div>
      <select class="asset-trends-select" id="assetTrendsGrainSelect" aria-label="时间粒度">
        <option value="day">粒度：按日</option>
        <option value="week">粒度：按周</option>
        <option value="month">粒度：按月</option>
      </select>
      <select class="asset-trends-select" id="assetTrendsUnitSelect" aria-label="纵轴指标">
        <option value="amount">指标：资产金额</option>
        <option value="delta">指标：较基准变动</option>
        <option value="change">指标：较基准(%)</option>
        <option value="step">指标：逐期柱图</option>
      </select>
      <select class="asset-trends-select" id="assetTrendsForecastSelect" aria-label="未来推演">
        <option value="0">推演：关闭</option>
        <option value="3">推演：+3个月</option>
        <option value="6">推演：+6个月</option>
        <option value="12">推演：+1年</option>
      </select>
      <button type="button" class="asset-trends-dca-toggle" id="assetTrendsDcaToggle" aria-expanded="false">⚙ 定投 / 目标</button>`;

    const statusNode = el('assetTrendsStatus');
    toolbar.insertBefore(anchorChipBtn, statusNode);
    toolbar.insertBefore(controls, statusNode);

    anchorChipText = el('assetTrendsAnchorText');
    grainSelectEl = el('assetTrendsGrainSelect');
    unitSelectEl = el('assetTrendsUnitSelect');
    forecastSelectEl = el('assetTrendsForecastSelect');
    dcaToggleBtn = el('assetTrendsDcaToggle');

    // 可折叠设置抽屉（平时收起不占空间）
    dcaPanelEl = document.createElement('div');
    dcaPanelEl.className = 'asset-trends-dca-drawer';
    dcaPanelEl.hidden = true;
    dcaPanelEl.innerHTML = `
      <div id="assetTrendsDcaConfig"></div>
      <div class="asset-trends-dca-actions">
        <span class="asset-trends-meta-hint">修改后点击「保存并收起」生效，平时收起防误触</span>
        <div class="asset-trends-dca-btns">
          <button type="button" class="asset-trends-dca-cancel" id="assetTrendsDcaCancel">取消</button>
          <button type="button" class="asset-trends-dca-save" id="assetTrendsDcaSave">保存并收起</button>
        </div>
      </div>`;

    // 仅在「合并」视图下显示的紧凑项目开关条（「分开」四宫格二合一时自动隐藏！）
    filterStripEl = document.createElement('div');
    filterStripEl.className = 'asset-trends-chip-strip';
    filterStripEl.setAttribute('role', 'group');
    filterStripEl.setAttribute('aria-label', '选择合并显示的资产');
    filterStripEl.hidden = true;

    const grid = el('assetTrendsGrid');
    grid.before(dcaPanelEl, filterStripEl);

    // 月历热力格子图容器
    calendarViewEl = document.createElement('article');
    calendarViewEl.className = 'asset-trends-card asset-trends-calendar-card';
    calendarViewEl.hidden = true;
    grid.append(calendarViewEl);

    calTipEl = document.createElement('div');
    calTipEl.className = 'asset-trends-cal-tip';
    calTipEl.hidden = true;
    document.body.append(calTipEl);

    dcaConfigEl = el('assetTrendsDcaConfig');

    anchorChipBtn.addEventListener('click', () => {
      anchorKey = null;
      draw();
    });

    grainSelectEl.addEventListener('change', () => {
      settings.grain = grainSelectEl.value;
      anchorKey = null;
      commitSettings();
    });
    unitSelectEl.addEventListener('change', () => {
      settings.unit = unitSelectEl.value;
      commitSettings();
    });
    forecastSelectEl.addEventListener('change', () => {
      settings.forecastMonths = Number(forecastSelectEl.value);
      commitSettings();
    });

    function closeDcaPanel() {
      dcaDraft = null;
      dcaPanelEl.hidden = true;
      dcaToggleBtn.setAttribute('aria-expanded', 'false');
    }

    dcaToggleBtn.addEventListener('click', () => {
      if (!dcaPanelEl.hidden) closeDcaPanel();
      else openDcaDrawer();
    });

    el('assetTrendsDcaCancel').addEventListener('click', closeDcaPanel);
    el('assetTrendsDcaSave').addEventListener('click', () => {
      if (dcaDraft) {
        settings.dcaRules = {
          growth: dcaDraft.rules.growth.map(r => ({ ...r })),
          stable: dcaDraft.rules.stable.map(r => ({ ...r })),
        };
        settings.cashReserve = Math.max(0, Number(dcaDraft.cashReserve) || 0);
        settings.targetStablePct = Math.min(100, Math.max(0, Math.round(Number(dcaDraft.targetStablePct) || 0)));
        settings.goals = parseGoalsText(dcaDraft.goalsText);
        settings.monthlyIncome = Math.max(0, Number(dcaDraft.monthlyIncome) || 0);
        settings.monthlyExpense = Math.max(0, Number(dcaDraft.monthlyExpense) || 0);
        settings.rateStable = Math.min(50, Math.max(0, Number(dcaDraft.rateStable) || 0));
        settings.rateGrowth = Math.min(50, Math.max(0, Number(dcaDraft.rateGrowth) || 0));
        updateDcaBtnTooltip();
        commitSettings();
      }
      closeDcaPanel();
    });

    dcaConfigEl.addEventListener('input', event => {
      if (!dcaDraft) return;
      const { id, value } = event.target;
      if (id === 'assetTrendsCashReserve') { dcaDraft.cashReserve = Math.max(0, Number(value) || 0); return; }
      if (id === 'assetTrendsTargetStable') { dcaDraft.targetStablePct = Math.min(100, Math.max(0, Math.round(Number(value) || 0))); return; }
      if (id === 'assetTrendsGoalsText') { dcaDraft.goalsText = value; return; }
      if (id === 'assetTrendsMonthlyIncome' || id === 'assetTrendsMonthlyExpense') {
        if (id === 'assetTrendsMonthlyIncome') dcaDraft.monthlyIncome = Math.max(0, Number(value) || 0);
        else dcaDraft.monthlyExpense = Math.max(0, Number(value) || 0);
        const hint = el('assetTrendsNetSurplusHint');
        if (hint) {
          const net = (Number(dcaDraft.monthlyIncome) || 0) - (Number(dcaDraft.monthlyExpense) || 0);
          hint.innerHTML = `每月结余 <strong>${moneySigned.format(net)}</strong> 归入活期宝，定投从中扣款、未投留存活期宝`;
        }
        return;
      }
      if (id === 'assetTrendsRateStable') { dcaDraft.rateStable = Math.min(50, Math.max(0, Number(value) || 0)); return; }
      if (id === 'assetTrendsRateGrowth') { dcaDraft.rateGrowth = Math.min(50, Math.max(0, Number(value) || 0)); return; }
      const wrap = event.target.closest('.asset-trends-dca-rule');
      if (!wrap || event.target.tagName !== 'INPUT' || !wrap.dataset.dcaKey) return;
      dcaDraft.rules[wrap.dataset.dcaKey][Number(wrap.dataset.dcaIdx)].amount = Math.max(0, Number(value) || 0);
    });
    dcaConfigEl.addEventListener('change', event => {
      const wrap = event.target.closest('.asset-trends-dca-rule');
      if (!wrap || event.target.tagName !== 'SELECT' || !dcaDraft || !wrap.dataset.dcaKey) return;
      dcaDraft.rules[wrap.dataset.dcaKey][Number(wrap.dataset.dcaIdx)].schedule = event.target.value;
    });
    dcaConfigEl.addEventListener('click', event => {
      if (!dcaDraft) return;
      const addBtn = event.target.closest('[data-dca-add]');
      if (addBtn) {
        dcaDraft.rules[addBtn.dataset.dcaAdd].push({ amount: 0, schedule: 'w4' });
        renderDcaConfig();
        return;
      }
      const delBtn = event.target.closest('.asset-trends-dca-del');
      if (delBtn) {
        const wrap = delBtn.closest('.asset-trends-dca-rule');
        const key = wrap.dataset.dcaKey;
        const idx = Number(wrap.dataset.dcaIdx);
        if (dcaDraft.rules[key].length > 1) {
          dcaDraft.rules[key].splice(idx, 1);
          renderDcaConfig();
        }
      }
    });
    updateDcaBtnTooltip();

    // 合并视图专用的轻量胶囊开关
    for (const metric of metrics) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'asset-trends-chip';
      chip.style.setProperty('--asset-line', metric.color);
      chip.innerHTML = `
        <span class="asset-trends-dot" style="background:${metric.color}"></span>
        <span>${metric.name}</span>
        <strong class="asset-trends-chip-val">—</strong>`;
      chip.addEventListener('click', () => {
        if (settings.keys.has(metric.key) && settings.keys.size > 1) settings.keys.delete(metric.key);
        else settings.keys.add(metric.key);
        commitSettings();
      });
      filterStripEl.append(chip);
      selectors.set(metric.key, chip);
    }

    views.set('combined', createView('资产走势对比', null, true));
    for (const metric of metrics) views.set(metric.key, createView(metric.name, metric, false));

    // 总资产卡片底部「多目标共同显示 + 就地增删目标」事件委托
    const fundFoot = views.get('fund').foot;
    fundFoot.addEventListener('click', event => {
      if (event.target.closest('[data-goal-open]')) {
        editingGoalInline = true;
        draw();
        const inp = el('assetTrendsInlineGoalInput');
        if (inp) inp.focus();
        return;
      }
      if (event.target.closest('[data-goal-close]')) {
        editingGoalInline = false;
        draw();
        return;
      }
      const removeBtn = event.target.closest('[data-goal-remove]');
      if (removeBtn) {
        const val = Number(removeBtn.dataset.goalRemove);
        settings.goals = (settings.goals || []).filter(g => g !== val);
        commitSettings();
        return;
      }
      if (event.target.closest('[data-goal-add]')) {
        const inp = el('assetTrendsInlineGoalInput');
        const val = Math.round(Number(inp?.value) || 0);
        if (val > 0) {
          settings.goals = [...new Set([...(settings.goals || []), val])].sort((a, b) => a - b);
          commitSettings();
          const nextInp = el('assetTrendsInlineGoalInput');
          if (nextInp) { nextInp.value = ''; nextInp.focus(); }
        }
      }
    });
    fundFoot.addEventListener('keydown', event => {
      if (event.target.id !== 'assetTrendsInlineGoalInput') return;
      if (event.key === 'Enter') {
        const val = Math.round(Number(event.target.value) || 0);
        if (val > 0) {
          settings.goals = [...new Set([...(settings.goals || []), val])].sort((a, b) => a - b);
          commitSettings();
          const nextInp = el('assetTrendsInlineGoalInput');
          if (nextInp) { nextInp.value = ''; nextInp.focus(); }
        }
      } else if (event.key === 'Escape') {
        editingGoalInline = false;
        draw();
      }
    });

    const resizeObserver = new ResizeObserver(entries => {
      if (!active()) return;
      for (const { target } of entries) {
        if (target.clientWidth) window.echarts?.getInstanceByDom(target)?.resize();
      }
    });
    for (const view of views.values()) resizeObserver.observe(view.plot);

    toolbar.addEventListener('click', event => {
      const button = event.target.closest('button[data-days], button[data-layout]');
      if (!button) return;
      const { days, layout } = button.dataset;
      if (days !== undefined) { settings.days = Number(days); anchorKey = null; showAllCalMonths = false; }
      if (layout) settings.layout = layout;
      commitSettings();
    });

    calendarViewEl.addEventListener('click', event => {
      const metricBtn = event.target.closest('[data-cal-metric]');
      if (metricBtn) {
        settings.calendarMetric = metricBtn.dataset.calMetric;
        commitSettings();
        return;
      }
      if (event.target.closest('[data-cal-more]')) {
        showAllCalMonths = true;
        draw();
        return;
      }
      const cell = event.target.closest('.asset-trends-cal-cell.has-data');
      if (cell) {
        const dKey = cell.dataset.date;
        if (dKey) {
          if (settings.grain !== 'day') settings.grain = 'day';
          anchorKey = anchorKey === dKey ? null : dKey;
          commitSettings();
        }
      }
    });

    calendarViewEl.addEventListener('mousemove', event => {
      const cell = event.target.closest('.asset-trends-cal-cell.has-data');
      if (!cell) {
        calTipEl.hidden = true;
        return;
      }
      calTipEl.innerHTML = cell.dataset.tip || '';
      calTipEl.hidden = false;
      const pad = 14;
      let left = event.clientX + pad;
      let top = event.clientY - calTipEl.offsetHeight / 2;
      if (left + calTipEl.offsetWidth > window.innerWidth - 12) left = event.clientX - calTipEl.offsetWidth - pad;
      if (top < 10) top = 10;
      if (top + calTipEl.offsetHeight > window.innerHeight - 10) top = window.innerHeight - calTipEl.offsetHeight - 10;
      calTipEl.style.left = `${left}px`;
      calTipEl.style.top = `${top}px`;
    });

    calendarViewEl.addEventListener('mouseleave', () => {
      calTipEl.hidden = true;
    });

    el('assetTrendsRefresh').addEventListener('click', refresh);
    syncConfigToMain();
  }

  function getPoints() {
    const cutoff = settings.days ? Date.parse(dateKey(Date.now() + 8 * 3600000)) - (settings.days - 1) * day : -Infinity;
    const points = new Map(metrics.map(metric => [metric.key, []]));
    for (const row of rows || []) {
      if (row.timestamp >= cutoff) points.get(row.metric).push(row);
    }
    return points;
  }

  function getAllPointsByMetric() {
    const points = new Map(metrics.map(metric => [metric.key, []]));
    for (const row of rows || []) points.get(row.metric).push(row);
    return points;
  }

  function bucketOf(row, grain) {
    if (grain === 'day') {
      return { key: row.date, label: row.date.slice(5), fullLabel: row.date };
    }
    if (grain === 'week') {
      const dt = new Date(row.timestamp);
      const dayOfWeek = (dt.getUTCDay() + 6) % 7;
      const monday = new Date(row.timestamp - dayOfWeek * day);
      const mondayStr = monday.toISOString().slice(0, 10);
      return {
        key: mondayStr,
        label: row.date.slice(5),
        fullLabel: `${mondayStr.slice(5)}~${row.date.slice(5)} (周终)`,
      };
    }
    const ym = row.date.slice(0, 7);
    return {
      key: ym,
      label: ym,
      fullLabel: `${ym} 月末 (${row.date})`,
    };
  }

  function aggregateSeries(series, grain, forceYear = false) {
    if (!series.length) return [];
    const usesYear = forceYear || (grain === 'day'
      && (series.at(-1).timestamp - series[0].timestamp > 150 * day
        || series[0].date.slice(0, 4) !== series.at(-1).date.slice(0, 4)));
    const map = new Map();
    for (const row of series) {
      const b = bucketOf(row, grain);
      map.set(b.key, {
        key: b.key,
        label: usesYear && grain === 'day' ? row.date : b.label,
        fullLabel: b.fullLabel,
        date: row.date,
        timestamp: row.timestamp,
        amount: row.amount,
        principalOnly: row.principalOnly,
        newInvest: row.newInvest,
        isForecast: Boolean(row.isForecast),
      });
    }
    return [...map.values()].sort((a, b) => a.timestamp - b.timestamp);
  }

  function countDcaEvents(fromTs, toTs, schedule) {
    if (fromTs === toTs) return 0;
    const sign = toTs > fromTs ? 1 : -1;
    const start = Math.min(fromTs, toTs);
    const end = Math.max(fromTs, toTs);
    let count = 0;
    for (let t = start + day; t <= end; t += day) {
      if (dcaRuleFires(schedule, new Date(t).getUTCDay())) count++;
    }
    return count * sign;
  }

  function analyzeSeries(metric, buckets) {
    if (!buckets.length) return null;
    let aIdx = anchorKey ? buckets.findIndex(b => b.key === anchorKey) : 0;
    if (aIdx < 0) aIdx = 0;
    const anchor = buckets[aIdx];
    const latest = buckets.at(-1);
    const prev = buckets.length > 1 ? buckets.at(-2) : latest;

    const totalDelta = latest.amount - anchor.amount;
    const totalPct = anchor.amount !== 0 ? totalDelta / Math.abs(anchor.amount) : null;
    const stepDelta = latest.amount - prev.amount;

    const stepDeltas = buckets.map((b, i) => (i === 0 ? 0 : b.amount - buckets[i - 1].amount));
    let maxPt = buckets[0];
    let minPt = buckets[0];
    for (const b of buckets) {
      if (b.amount > maxPt.amount) maxPt = b;
      if (b.amount < minPt.amount) minPt = b;
    }

    const activeRules = metric.isDca
      ? (settings.dcaRules[metric.key] || []).filter(r => r.amount > 0)
      : [];
    const hasDcaEstimate = activeRules.length > 0;
    const sumDcaBetween = (fromTs, toTs) => activeRules.reduce(
      (acc, r) => acc + countDcaEvents(fromTs, toTs, r.schedule) * r.amount,
      0,
    );
    const estPrincipal = hasDcaEstimate
      ? buckets.map(b => anchor.amount + sumDcaBetween(anchor.timestamp, b.timestamp))
      : null;
    const estNewInvest = hasDcaEstimate ? sumDcaBetween(anchor.timestamp, latest.timestamp) : 0;
    const estProfit = hasDcaEstimate ? totalDelta - estNewInvest : null;

    const callouts = stepDeltas
      .map((d, i) => ({ i, d, abs: Math.abs(d), bucket: buckets[i] }))
      .filter(x => x.i > 0 && x.abs > 100);

    return {
      buckets, anchorIdx: aIdx, anchor, latest,
      totalDelta, totalPct, stepDelta, stepDeltas,
      maxPt, minPt, activeRules, hasDcaEstimate, estPrincipal, estNewInvest, estProfit,
      callouts,
    };
  }

  // 统一的收支守恒推演器：月收入 - 月花销 净流入活期宝，定投从活期宝扣款，未投全部留存活期宝
  function createSimulator(analyses) {
    const fundLat = analyses.get('fund')?.latest;
    const cashLat = analyses.get('cash')?.latest;
    const growthLat = analyses.get('growth')?.latest;
    const stableLat = analyses.get('stable')?.latest;
    const baseTs = Math.max(
      fundLat?.timestamp || 0,
      cashLat?.timestamp || 0,
      growthLat?.timestamp || 0,
      stableLat?.timestamp || 0,
    );
    if (!baseTs) return null;

    const gStart = growthLat?.amount || 0;
    const sStart = stableLat?.amount || 0;
    const cStart = cashLat?.amount || 0;
    const fStart = fundLat?.amount || (gStart + sStart + cStart);
    const otherFixed = fStart - (gStart + sStart + cStart);

    const gRules = (settings.dcaRules.growth || []).filter(r => r.amount > 0);
    const sRules = (settings.dcaRules.stable || []).filter(r => r.amount > 0);
    const dailyRG = (settings.rateGrowth || 0) / 100 / 365;
    const dailyRS = (settings.rateStable || 0) / 100 / 365;
    const dailyRC = 0.015 / 365;
    const dailySurplus = ((settings.monthlyIncome || 0) - (settings.monthlyExpense || 0)) / 30.4375;
    const reserve = settings.cashReserve || 0;

    const state = {
      baseTs,
      fStart,
      gComp: gStart, gPrin: gStart, gInvest: 0,
      sComp: sStart, sPrin: sStart, sInvest: 0,
      cComp: cStart,
      fComp: fStart, fPrin: fStart, netSaved: 0,
    };

    function stepOneDay(stepIndex) {
      const ts = baseTs + stepIndex * day;
      const dow = new Date(ts).getUTCDay();
      // 1. 活期宝计息 + 接收当日净储蓄结余（月收入 - 月花销）
      state.cComp = state.cComp * (1 + dailyRC) + dailySurplus;
      state.netSaved += dailySurplus;

      // 2. 定投从活期宝可用余额扣款，未投部分全部留存活期宝
      const wantG = sumRulesForDow(gRules, dow);
      const wantS = sumRulesForDow(sRules, dow);
      const wantTotal = wantG + wantS;
      const avail = Math.max(0, state.cComp - reserve);
      const scale = (wantTotal > 0 && wantTotal > avail) ? (avail / wantTotal) : 1;
      const addG = wantG * scale;
      const addS = wantS * scale;
      state.cComp -= (addG + addS);

      // 3. 定投账户复利计息 + 转入定投本金
      state.gComp = state.gComp * (1 + dailyRG) + addG;
      state.gPrin += addG;
      state.gInvest += addG;

      state.sComp = state.sComp * (1 + dailyRS) + addS;
      state.sPrin += addS;
      state.sInvest += addS;

      // 4. 总资产严格守恒 = 进取 + 稳健 + 活期宝(未投余钱) + 固定尾差
      state.fComp = state.gComp + state.sComp + state.cComp + otherFixed;
      state.fPrin = fStart + state.netSaved;
      return ts;
    }

    return { state, stepOneDay };
  }

  function formatShortGoal(g) {
    if (g >= 10000 && g % 100 === 0) return `${number.format(g / 10000)}万`;
    return `¥${intNumber.format(g)}`;
  }

  // 计算总资产卡片底部的「多目标共同显示 + 就地管理 + 稳进配比提示」HTML
  function buildFundGoalFooterHtml(analyses) {
    const goals = settings.goals || [];
    if (editingGoalInline) {
      const tags = goals.map(g => `
        <span class="goal-edit-tag">
          ¥${intNumber.format(g)}
          <button type="button" data-goal-remove="${g}" aria-label="删除目标${g}">×</button>
        </span>`).join('');
      return `
        <div class="asset-trends-goal-inline-editor">
          <span>🎯 目标列表：</span>
          ${tags || '<span class="asset-trends-meta-hint">暂无目标</span>'}
          <input type="number" min="500" step="1000" id="assetTrendsInlineGoalInput" placeholder="输入金额">
          <button type="button" class="goal-chip-btn" data-goal-add="1">＋添加</button>
          <button type="button" class="goal-save-btn" data-goal-close="1">完成</button>
        </div>`;
    }

    const gVal = Math.max(0, analyses.get('growth')?.latest?.amount || 0);
    const sVal = Math.max(0, analyses.get('stable')?.latest?.amount || 0);
    const investSum = gVal + sVal;
    const targetS = settings.targetStablePct;
    let ratioHtml = '';
    if (investSum > 0 && targetS > 0) {
      const sPct = (sVal / investSum) * 100;
      const gPct = 100 - sPct;
      const diff = sPct - targetS;
      if (Math.abs(diff) <= 5) {
        ratioHtml = `<span class="foot-ratio is-ok" title="目标稳健:进取 = ${targetS}:${100 - targetS}">稳:进 ${sPct.toFixed(0)}:${gPct.toFixed(0)} ✓</span>`;
      } else {
        const side = diff > 0 ? '偏稳健' : '偏进取';
        ratioHtml = `<span class="foot-ratio is-warn" title="目标稳健:进取 = ${targetS}:${100 - targetS}">稳:进 ${sPct.toFixed(0)}:${gPct.toFixed(0)} (${side})</span>`;
      }
    }

    const fundAnalysis = analyses.get('fund');
    if (!goals.length || !fundAnalysis) {
      return `
        <button type="button" class="goal-trigger-btn" data-goal-open="1">🎯 ＋添加攒钱目标</button>
        ${ratioHtml}`;
    }

    const latestFund = fundAnalysis.latest.amount;
    const unreached = goals.filter(g => g > latestFund);
    const etaMap = new Map();

    if (unreached.length) {
      const sim = createSimulator(analyses);
      if (sim) {
        let nextIdx = 0;
        for (let step = 1; step <= 5475 && nextIdx < unreached.length; step++) {
          const ts = sim.stepOneDay(step);
          while (nextIdx < unreached.length && sim.state.fComp >= unreached[nextIdx]) {
            etaMap.set(unreached[nextIdx], dateKey(ts));
            nextIdx++;
          }
        }
      }
    }

    const pillsHtml = goals.map(g => {
      const shortG = formatShortGoal(g);
      if (latestFund >= g) {
        return `<span class="goal-multi-pill is-reached" title="目标 ${money.format(g)} 已达成！">✓ ${shortG}</span>`;
      }
      const pct = Math.min(100, Math.max(0, (latestFund / g) * 100));
      const gap = g - latestFund;
      const eta = etaMap.get(g);
      const etaShort = eta ? ` · ${eta.slice(2, 7)}` : '';
      const tip = `目标 ${money.format(g)} · 已完成 ${pct.toFixed(1)}% · 还差 ${money.format(gap)}${eta ? ` · 预计 ${eta} 达成` : ''}`;
      return `
        <span class="goal-multi-pill" title="${tip}">
          <span>🎯 ${shortG} <b>${pct.toFixed(0)}%</b>${etaShort}</span>
          <i style="width:${pct.toFixed(1)}%"></i>
        </span>`;
    }).join('');

    return `
      <div class="goal-inline-bar">
        ${pillsHtml}
        <button type="button" class="goal-trigger-btn" data-goal-open="1" title="添加或删除攒钱目标">✎</button>
      </div>
      ${ratioHtml}`;
  }

  // 各账户与总资产共用同一次推演
  function buildForecastMap(analyses, months, grain) {
    const result = new Map();
    if (!months || months <= 0) return result;
    const sim = createSimulator(analyses);
    if (!sim) return result;

    const totalDays = Math.round(months * 30.4375);
    const dailyLists = { fund: [], growth: [], stable: [] };
    const dayStride = grain === 'day' ? Math.max(7, Math.round(totalDays / 12)) : 1;

    for (let step = 1; step <= totalDays; step++) {
      const ts = sim.stepOneDay(step);
      if (grain !== 'day' || step % dayStride === 0 || step === totalDays) {
        const dStr = dateKey(ts);
        const s = sim.state;
        dailyLists.growth.push({ date: dStr, timestamp: ts, amount: s.gComp, principalOnly: s.gPrin, newInvest: s.gInvest, isForecast: true });
        dailyLists.stable.push({ date: dStr, timestamp: ts, amount: s.sComp, principalOnly: s.sPrin, newInvest: s.sInvest, isForecast: true });
        dailyLists.fund.push({ date: dStr, timestamp: ts, amount: s.fComp, principalOnly: s.fPrin, newInvest: s.netSaved, isForecast: true });
      }
    }

    const crossesYear = dateKey(sim.state.baseTs).slice(0, 4) !== dateKey(sim.state.baseTs + totalDays * day).slice(0, 4);
    for (const key of ['fund', 'growth', 'stable']) {
      if (!analyses.get(key)) continue;
      const agg = aggregateSeries(dailyLists[key], grain, crossesYear);
      const lastRealKey = analyses.get(key).latest.key;
      result.set(key, agg.filter(b => b.key > lastRealKey));
    }
    return result;
  }

  function computeCashRunway(cashLatest) {
    if (!cashLatest) return null;
    const allRules = [
      ...(settings.dcaRules.growth || []),
      ...(settings.dcaRules.stable || []),
    ].filter(r => r.amount > 0);
    if (!allRules.length) return null;

    const weeklyBurn = allRules.reduce((sum, r) => {
      if (r.schedule === 'daily') return sum + r.amount * 7;
      if (r.schedule === 'workday') return sum + r.amount * 5;
      return sum + r.amount;
    }, 0);
    if (weeklyBurn <= 0) return null;

    const reserve = settings.cashReserve || 0;
    let remaining = cashLatest.amount - reserve;
    if (remaining <= 0) {
      return {
        weeklyBurn, reserve, weeks: 0, exhaustDate: cashLatest.date, level: 'danger',
        shortText: reserve > 0 ? `⚠ 已达或低于留底线 ¥${intNumber.format(reserve)}` : '⚠ 余额不足下次定投',
      };
    }

    let daysCovered = 0;
    let lastTs = cashLatest.timestamp;
    const maxDays = 1095;
    for (let step = 1; step <= maxDays; step++) {
      const ts = cashLatest.timestamp + step * day;
      const dayCost = sumRulesForDow(allRules, new Date(ts).getUTCDay());
      if (dayCost > 0 && remaining < dayCost) break;
      remaining -= dayCost;
      daysCovered = step;
      lastTs = ts;
    }

    const weeks = remaining > 0 && daysCovered >= maxDays
      ? (cashLatest.amount - reserve) / weeklyBurn
      : daysCovered / 7;
    const exhaustDate = daysCovered >= maxDays ? '3年以上' : dateKey(lastTs);
    const shortDate = exhaustDate.length === 10 ? exhaustDate.slice(5) : exhaustDate;
    const level = weeks < 1.2 ? 'danger' : weeks < 3 ? 'warn' : 'ok';
    const prefix = level === 'danger' ? '⚠ 定投不足1周' : level === 'warn' ? `⚠ 定投仅够 ${weeks.toFixed(1)} 周` : `定投续航 ~${weeks.toFixed(1)} 周`;

    return {
      weeklyBurn, reserve, weeks, exhaustDate, level,
      shortText: `${prefix}（约至 ${shortDate}）`,
    };
  }

  function formatAxis(value, unit, useWan) {
    if (unit === 'change') return `${number.format(value)}%`;
    const sign = value < 0 ? '-' : '';
    const abs = Math.abs(value);
    if (abs >= 100000000) return `${sign}¥${number.format(abs / 100000000)}亿`;
    if (useWan && abs >= 10000) return `${sign}¥${number.format(abs / 10000)}万`;
    return `${sign}¥${intNumber.format(Math.round(abs))}`;
  }

  function buildUnifiedBuckets(entries, forecastMap) {
    const map = new Map();
    for (const { metric, analysis } of entries) {
      for (const b of analysis.buckets) {
        if (!map.has(b.key)) map.set(b.key, b);
      }
      for (const fb of forecastMap.get(metric.key) || []) {
        if (!map.has(fb.key)) map.set(fb.key, fb);
      }
    }
    return [...map.values()].sort((a, b) => a.timestamp - b.timestamp);
  }

  function drawChart(view, entries, unit, forecastMap) {
    const single = entries.length === 1;
    const reserveLine = single && entries[0].metric.key === 'cash' && unit === 'amount'
      ? settings.cashReserve : 0;
    const isStep = unit === 'step';
    const isDelta = unit === 'delta';
    const isChange = unit === 'change';
    const activeForecast = !isStep && settings.forecastMonths > 0 ? forecastMap : new Map();
    const unified = buildUnifiedBuckets(entries, activeForecast);
    const labels = unified.map(b => b.label);
    const customAnchorActive = Boolean(anchorKey);

    let maxAbs = 0;
    let anyForecast = false;
    const chartSeries = [];

    for (const { metric, analysis } of entries) {
      const bucketMap = new Map(analysis.buckets.map((b, i) => [b.key, { b, i }]));
      const calloutIdxSet = new Set(single && !isStep ? analysis.callouts.map(c => c.i) : []);
      const lastLocalIdx = analysis.buckets.length - 1;
      const fBuckets = activeForecast.get(metric.key) || [];
      const hasForecast = fBuckets.length > 0;
      if (hasForecast) anyForecast = true;
      const anchorAmt = analysis.anchor.amount;

      const toPlotted = (amt, stepVal) => {
        if (isStep) return stepVal;
        if (isDelta) return amt - anchorAmt;
        if (isChange) return anchorAmt !== 0 ? ((amt - anchorAmt) / Math.abs(anchorAmt)) * 100 : null;
        return amt;
      };

      const data = unified.map(ub => {
        const hit = bucketMap.get(ub.key);
        if (!hit) return null;
        const { b, i } = hit;
        const stepD = analysis.stepDeltas[i];
        const plotted = toPlotted(b.amount, stepD);
        if (plotted != null) maxAbs = Math.max(maxAbs, Math.abs(plotted));

        const isAnchor = customAnchorActive && i === analysis.anchorIdx;
        const isLast = i === lastLocalIdx;
        const estP = analysis.estPrincipal ? analysis.estPrincipal[i] : null;

        const pointObj = {
          value: plotted,
          bucketKey: b.key,
          fullLabel: b.fullLabel,
          amount: b.amount,
          stepDelta: stepD,
          anchorAmount: anchorAmt,
          anchorLabel: analysis.anchor.label,
          estPrincipal: estP,
          isFirst: i === 0,
          isAnchor,
          isForecast: false,
        };

        if (isStep) {
          const barColor = metric.isDca ? metric.color : dirColor(stepD);
          pointObj.itemStyle = {
            color: barColor,
            borderRadius: plotted >= 0 ? [4, 4, 0, 0] : [0, 0, 4, 4],
            opacity: isAnchor ? 1 : 0.85,
            borderColor: isAnchor ? '#d97706' : 'transparent',
            borderWidth: isAnchor ? 2 : 0,
          };
        } else {
          if (isAnchor) {
            pointObj.symbolSize = 10;
            pointObj.itemStyle = { color: '#f59e0b', borderColor: '#fff', borderWidth: 2 };
          } else if (isLast) {
            pointObj.symbolSize = 8;
            pointObj.itemStyle = { color: metric.color, borderColor: '#fff', borderWidth: 2 };
          } else if (calloutIdxSet.has(i)) {
            pointObj.symbolSize = 7;
            pointObj.itemStyle = { color: '#fff', borderColor: metric.color, borderWidth: 2 };
          } else {
            pointObj.symbolSize = unified.length > 35 ? 3.5 : 5;
            pointObj.itemStyle = { color: '#fff', borderColor: metric.color, borderWidth: 1.6 };
          }

          // >100 元异动标注：精简为纯数字（如 -1,913 / +115），不再重复写日期和末端现值气泡
          if (calloutIdxSet.has(i)) {
            pointObj.label = {
              show: true,
              position: stepD >= 0 ? 'top' : 'bottom',
              distance: 6,
              formatter: shortSignedNum(stepD),
              color: metric.isDca ? metric.color : dirColor(stepD),
              fontSize: 10.5,
              fontWeight: 620,
            };
          }
        }
        return pointObj;
      });

      const markLineData = [];
      if (single) {
        if (reserveLine > 0) {
          maxAbs = Math.max(maxAbs, reserveLine);
          markLineData.push({
            yAxis: reserveLine,
            lineStyle: { color: '#dc2626', type: 'dashed', width: 1.5 },
            label: { show: false },
          });
        }
        // 仅在用户主动选了自定义基准日时画橙色锚线（默认期初零噪音！）
        if (customAnchorActive && analysis.anchorIdx > 0) {
          const anchorBucket = analysis.anchor;
          const anchorUnifiedIdx = unified.findIndex(u => u.key === anchorBucket.key);
          if (anchorUnifiedIdx >= 0) {
            markLineData.push({
              xAxis: anchorUnifiedIdx,
              lineStyle: { color: '#f59e0b', type: 'dashed', width: 1.3 },
              label: { show: false },
            });
          }
          if (!isStep && !isDelta && !isChange) {
            markLineData.push({
              yAxis: anchorBucket.amount,
              lineStyle: { color: '#f59e0b', type: 'dashed', width: 1.1, opacity: 0.7 },
              label: { show: false },
            });
          }
        }
        if (isStep || isDelta || isChange) {
          markLineData.push({
            yAxis: 0,
            lineStyle: { color: '#cbd5e1', type: 'dashed', width: 1.1 },
            label: { show: false },
          });
        }
      }

      chartSeries.push({
        id: metric.key,
        name: metric.name,
        type: isStep ? 'bar' : 'line',
        barMaxWidth: 26,
        data,
        connectNulls: false,
        smooth: false,
        showSymbol: !isStep,
        symbol: 'circle',
        labelLayout: { hideOverlap: true },
        lineStyle: { width: 2.3, color: metric.color, cap: 'round', join: 'round' },
        itemStyle: { color: metric.color },
        emphasis: { focus: single ? 'none' : 'series' },
        markLine: markLineData.length ? { silent: true, symbol: ['none', 'none'], data: markLineData } : undefined,
        areaStyle: single && !isStep && !isChange ? {
          origin: 'start',
          color: new window.echarts.graphic.LinearGradient(0, 0, 0, 1, [
            { offset: 0, color: metric.color + '24' },
            { offset: 1, color: metric.color + '02' },
          ]),
        } : undefined,
      });

      if (single && !isStep && !isChange && analysis.estPrincipal) {
        const principalData = unified.map(ub => {
          const hit = bucketMap.get(ub.key);
          if (!hit) return null;
          const pVal = analysis.estPrincipal[hit.i];
          const val = isDelta ? pVal - anchorAmt : pVal;
          maxAbs = Math.max(maxAbs, Math.abs(val));
          return val;
        });
        chartSeries.push({
          id: `${metric.key}_principal`,
          name: '估算本金',
          type: 'line',
          data: principalData,
          showSymbol: false,
          silent: true,
          lineStyle: { width: 1.4, color: '#94a3b8', type: 'dashed', cap: 'round', join: 'round' },
          itemStyle: { color: '#94a3b8' },
        });
      }

      if (hasForecast) {
        const fMap = new Map(fBuckets.map(fb => [fb.key, fb]));
        const lastRealKey = analysis.latest.key;
        const lastForecastKey = fBuckets.at(-1).key;

        const forecastData = unified.map(ub => {
          if (ub.key === lastRealKey) {
            return { value: toPlotted(analysis.latest.amount, 0), symbolSize: 0 };
          }
          const fb = fMap.get(ub.key);
          if (!fb) return null;
          const plotted = toPlotted(fb.amount, 0);
          if (plotted != null) maxAbs = Math.max(maxAbs, Math.abs(plotted));
          const isEnd = fb.key === lastForecastKey;
          const fObj = {
            value: plotted,
            fullLabel: `${fb.fullLabel}（推演）`,
            amount: fb.amount,
            principalOnly: fb.principalOnly,
            newInvest: fb.newInvest,
            anchorAmount: anchorAmt,
            anchorLabel: analysis.anchor.label,
            isForecast: true,
            symbolSize: isEnd ? 7 : 3.5,
            itemStyle: { color: '#fff', borderColor: metric.color, borderWidth: isEnd ? 2 : 1.4 },
          };
          if (isEnd && single) {
            const endForecastText = isChange
              ? `预 ${percentage.format((plotted || 0) / 100)}`
              : isDelta
                ? `预 ${moneyCompactSigned.format(plotted || 0)}`
                : `预 ${money.format(fb.amount)}`;
            fObj.label = {
              show: true,
              position: 'right',
              distance: 6,
              formatter: endForecastText,
              backgroundColor: metric.color,
              color: '#fff',
              padding: [3, 6],
              borderRadius: 5,
              fontSize: 10.5,
              fontWeight: 600,
            };
          }
          return fObj;
        });

        chartSeries.push({
          id: `${metric.key}_forecast`,
          name: `${metric.name}(推演)`,
          type: 'line',
          data: forecastData,
          connectNulls: false,
          smooth: false,
          showSymbol: true,
          symbol: 'circle',
          lineStyle: { width: 2, color: metric.color, type: 'dashed' },
          itemStyle: { color: metric.color },
        });
      }
    }

    const useWan = !isChange && maxAbs >= 100000;
    const chart = window.echarts.getInstanceByDom(view.plot) || window.echarts.init(view.plot);

    chart.setOption({
      animation: false,
      grid: {
        top: 30,
        right: single && anyForecast ? 104 : 36,
        bottom: 8,
        left: 8,
        containLabel: true,
      },
      xAxis: {
        type: 'category',
        data: labels,
        boundaryGap: isStep,
        axisLine: { lineStyle: { color: '#e4eaf3' } },
        axisTick: { show: false },
        splitLine: { show: false },
        axisLabel: {
          color: '#7c8da6',
          margin: 30,
          fontSize: 11,
          showMinLabel: true,
          showMaxLabel: true,
          hideOverlap: true,
        },
      },
      yAxis: {
        type: 'value',
        scale: !isStep,
        splitNumber: 3,
        ...(reserveLine > 0 ? {
          min: ({ min }) => Math.min(min, reserveLine) - Math.max(1, reserveLine * 0.005),
          max: ({ max }) => Math.max(max, reserveLine) + Math.max(1, reserveLine * 0.005),
        } : {}),
        axisLabel: {
          color: '#7c8da6',
          margin: 8,
          fontSize: 11,
          formatter: value => formatAxis(value, unit, useWan),
        },
        splitLine: { lineStyle: { color: '#eef2f8', type: 'dashed' } },
      },
      tooltip: {
        trigger: 'axis',
        confine: true,
        backgroundColor: '#ffffff',
        borderColor: '#dfe6f0',
        borderWidth: 1,
        padding: [9, 11],
        textStyle: { color: '#1e293b', fontSize: 12 },
        axisPointer: {
          type: isStep ? 'shadow' : 'line',
          lineStyle: { color: '#94a3b8', type: 'dashed' },
        },
        formatter: items => {
          const valid = (items || []).filter(item => item.data && typeof item.data === 'object' && item.data.amount != null);
          if (!valid.length) return '';
          const head = valid[0].data.fullLabel || valid[0].axisValue;
          const isForecastHover = Boolean(valid[0].data.isForecast);
          const rowsHtml = valid.map(item => {
            const d = item.data;
            const rawKey = String(item.seriesId).replace(/_forecast$/, '');
            const metric = metrics.find(m => m.key === rawKey);

            if (d.isForecast) {
              const compoundGain = d.amount - d.principalOnly;
              const inflowLabel = rawKey === 'fund' ? '累计结余流入' : '期间定投转入';
              return `
                <div style="margin-top:5px;padding-top:5px;border-top:1px solid #eef2f7;">
                  <div style="display:flex;justify-content:space-between;gap:14px;align-items:center;">
                    <span style="font-weight:600;color:${metric?.color || '#334155'}">◌ ${metric?.name || item.seriesName}</span>
                    <strong style="font-variant-numeric:tabular-nums">${money.format(d.amount)}</strong>
                  </div>
                  <div style="display:flex;justify-content:space-between;gap:14px;margin-top:2px;">
                    <span style="color:#64748b">${inflowLabel} / 预计复利</span>
                    <span style="font-variant-numeric:tabular-nums">${moneyCompactSigned.format(d.newInvest || 0)} / <strong style="color:${dirColor(compoundGain)}">${moneySigned.format(compoundGain)}</strong></span>
                  </div>
                </div>`;
            }

            const anchorD = d.amount - d.anchorAmount;
            const anchorPct = d.anchorAmount !== 0 ? anchorD / Math.abs(d.anchorAmount) : null;
            const stepText = d.isFirst ? '—' : moneySigned.format(d.stepDelta);
            const stepCol = metric?.isDca ? '#334155' : dirColor(d.stepDelta);
            const anchorCol = metric?.isDca ? '#334155' : dirColor(anchorD);
            const anchorText = d.isAnchor
              ? '当前基准点'
              : `${moneySigned.format(anchorD)}${anchorPct != null ? ` (${percentage.format(anchorPct)})` : ''}`;

            let dcaExtra = '';
            if (metric?.isDca && d.estPrincipal != null) {
              const estProf = d.amount - d.estPrincipal;
              dcaExtra = `
                <div style="display:flex;justify-content:space-between;gap:14px;margin-top:2px;">
                  <span style="color:#64748b">估算盈亏</span>
                  <span style="font-weight:600;color:${dirColor(estProf)};font-variant-numeric:tabular-nums">${moneySigned.format(estProf)}</span>
                </div>`;
            }

            return `
              <div style="margin-top:5px;padding-top:5px;border-top:1px solid #eef2f7;">
                <div style="display:flex;justify-content:space-between;gap:14px;align-items:center;">
                  <span style="font-weight:600;color:${metric?.color || '#334155'}">● ${item.seriesName}</span>
                  <strong style="font-variant-numeric:tabular-nums">${money.format(d.amount)}</strong>
                </div>
                <div style="display:flex;justify-content:space-between;gap:14px;margin-top:2px;">
                  <span style="color:#64748b">较上期</span>
                  <span style="font-weight:600;color:${stepCol};font-variant-numeric:tabular-nums">${stepText}</span>
                </div>
                <div style="display:flex;justify-content:space-between;gap:14px;margin-top:2px;">
                  <span style="color:#64748b">较基准(${d.anchorLabel})</span>
                  <span style="font-weight:600;color:${anchorCol};font-variant-numeric:tabular-nums">${anchorText}</span>
                </div>
                ${dcaExtra}
              </div>`;
          }).join('');
          const footHint = isForecastHover ? '' : '<div style="margin-top:5px;font-size:11px;color:#94a3b8;">点击该列切换基准点</div>';
          return `
            <div style="min-width:195px;">
              <div style="font-weight:650;color:#0f172a;font-variant-numeric:tabular-nums">${head}</div>
              ${rowsHtml}
              ${footHint}
            </div>`;
        },
      },
      series: chartSeries,
    }, { notMerge: true });

    chart.off('click');
    const zr = chart.getZr();
    if (view._zrClick) zr.off('click', view._zrClick);
    view._zrClick = params => {
      const pointInPixel = [params.offsetX, params.offsetY];
      if (!chart.containPixel('grid', pointInPixel)) return;
      const coord = chart.convertFromPixel({ seriesIndex: 0 }, pointInPixel);
      const idx = Math.round(coord?.[0]);
      const targetBucket = unified[idx];
      if (!targetBucket || targetBucket.isForecast) return;
      anchorKey = anchorKey === targetBucket.key ? null : targetBucket.key;
      draw();
    };
    zr.on('click', view._zrClick);
    chart.resize();
  }

  function drawView(view, chosenEntries, unit, forecastMap, analyses) {
    const hasPoints = chosenEntries.filter(entry => entry.analysis);
    const valid = hasPoints.filter(entry => unit !== 'change' || entry.analysis.anchor.amount !== 0);
    const omitted = hasPoints.filter(entry => !valid.includes(entry));

    const unitTextMap = {
      amount: '',
      delta: '较基准 · 元',
      change: '较基准 · %',
      step: '逐期变动 · 元',
    };

    const latestFund = analyses.get('fund')?.latest?.amount || 0;

    if (!view.combined && valid.length === 1) {
      const { metric, analysis } = valid[0];
      // 二合一卡片头：左标题 + 大字号现值，右徽章（全页只出现这一次！）
      view.bigAmount.textContent = money.format(analysis.latest.amount);
      view.headBadge.hidden = false;
      if (metric.isDca) {
        if (latestFund > 0) {
          view.subBadge.hidden = false;
          view.subBadge.className = 'asset-trends-head-badge is-neutral';
          view.subBadge.textContent = `占 ${((analysis.latest.amount / latestFund) * 100).toFixed(1)}%`;
        } else {
          view.subBadge.hidden = true;
        }
        if (analysis.hasDcaEstimate && analysis.estProfit != null) {
          view.headBadge.className = `asset-trends-head-badge ${dirClass(analysis.estProfit)}`;
          view.headBadge.textContent = `估盈 ${moneySigned.format(analysis.estProfit)}`;
        } else {
          view.headBadge.className = 'asset-trends-head-badge is-flat';
          view.headBadge.textContent = `规模 ${moneySigned.format(analysis.totalDelta)}`;
        }
      } else {
        view.subBadge.hidden = true;
        view.headBadge.className = `asset-trends-head-badge ${dirClass(analysis.totalDelta)}`;
        const pctStr = analysis.totalPct != null ? ` (${percentage.format(analysis.totalPct)})` : '';
        view.headBadge.textContent = `${moneySigned.format(analysis.totalDelta)}${pctStr}`;
      }
      view.unit.textContent = unitTextMap[unit];
    } else {
      view.bigAmount.textContent = '';
      view.subBadge.hidden = true;
      view.headBadge.hidden = true;
      view.unit.textContent = unitTextMap[unit] || '人民币 · 元';
    }

    view.plot.hidden = !valid.length;
    view.empty.hidden = Boolean(valid.length);
    view.empty.textContent = omitted.length ? '基准金额为 0，无法计算变化率' : placeholder;
    view.note.hidden = !omitted.length || !valid.length;
    view.note.textContent = omitted.length ? `${omitted.map(entry => entry.metric.name).join('、')}基准金额为 0，暂无变化率` : '';

    if (!valid.length) {
      view.foot.hidden = true;
      return;
    }

    // 二合一卡片单行轻量底栏
    if (!view.combined && valid.length === 1) {
      const { metric, analysis } = valid[0];
      view.foot.hidden = false;
      if (metric.key === 'fund') {
        view.foot.innerHTML = buildFundGoalFooterHtml(analyses);
      } else if (metric.key === 'cash') {
        const runway = computeCashRunway(analysis.latest);
        const leftText = runway
          ? `<span class="asset-trends-foot-runway is-${runway.level}">${runway.shortText}</span>`
          : `<span>最新记录 ${analysis.latest.date}</span>`;
        view.foot.innerHTML = `
          ${leftText}
          ${settings.cashReserve > 0 && unit === 'amount' ? `<span style="color:#dc2626">红色虚线 · 留底 ${money.format(settings.cashReserve)}</span>` : ''}
          <span>区间 ¥${intNumber.format(Math.round(analysis.minPt.amount))} ~ ¥${intNumber.format(Math.round(analysis.maxPt.amount))}</span>`;
      } else if (analysis.hasDcaEstimate && analysis.estProfit != null) {
        view.foot.innerHTML = `
          <span>虚线 = 估算本金</span>
          <span>规模 <strong>${moneySigned.format(analysis.totalDelta)}</strong>（新投 ${moneyCompactSigned.format(analysis.estNewInvest)}）</span>`;
      } else {
        view.foot.innerHTML = `
          <span>规模变化 <strong>${moneySigned.format(analysis.totalDelta)}</strong></span>
          <span>含定期定投，点右上「⚙ 定投/目标」可拆分本金</span>`;
      }
    } else {
      view.foot.hidden = true;
    }

    view.plot.setAttribute('aria-label', `${view.title}，${valid.map(entry => entry.metric.name).join('、')}`);
    drawChart(view, valid, unit, forecastMap);
  }

  function renderCalendar(rangePoints) {
    const metric = metrics.find(m => m.key === settings.calendarMetric) || metrics[0];
    const allMetricRows = getAllPointsByMetric().get(metric.key) || [];
    const visibleRows = rangePoints.get(metric.key) || [];

    const tabsHtml = metrics.map(m => `
      <button type="button" class="asset-trends-cal-tab" data-cal-metric="${m.key}" aria-pressed="${m.key === metric.key}">
        <span class="asset-trends-dot" style="background:${m.color}"></span>${m.name}
      </button>`).join('');

    if (!visibleRows.length) {
      calendarViewEl.innerHTML = `
        <div class="asset-trends-cal-head">
          <div class="asset-trends-cal-tabs">${tabsHtml}</div>
        </div>
        <p class="asset-trends-empty">${placeholder}</p>`;
      return;
    }

    const rowByDate = new Map();
    const deltaByDate = new Map();
    for (let i = 0; i < allMetricRows.length; i++) {
      const r = allMetricRows[i];
      rowByDate.set(r.date, r);
      deltaByDate.set(r.date, i > 0 ? r.amount - allMetricRows[i - 1].amount : 0);
    }

    const anchorRow = (anchorKey && rowByDate.get(anchorKey)) || visibleRows[0];
    const absDeltas = visibleRows.map(r => Math.abs(deltaByDate.get(r.date) || 0)).filter(v => v > 0.01).sort((a, b) => a - b);
    const refScale = absDeltas.length ? (absDeltas[Math.floor(absDeltas.length * 0.88)] || absDeltas.at(-1)) : 100;

    const monthSet = new Set(visibleRows.map(r => r.date.slice(0, 7)));
    let monthsList = [...monthSet].sort();
    let hiddenCount = 0;
    if (!showAllCalMonths && monthsList.length > 6) {
      hiddenCount = monthsList.length - 6;
      monthsList = monthsList.slice(-6);
    }

    const heatStyle = delta => {
      if (Math.abs(delta) < 0.01) return 'background:#f8fafc;border-color:#e2e8f0;';
      const ratio = Math.min(1, Math.sqrt(Math.abs(delta) / Math.max(1, refScale)));
      if (delta > 0) {
        return `background:rgba(220,38,38,${(0.08 + ratio * 0.28).toFixed(3)});border-color:rgba(220,38,38,${(0.20 + ratio * 0.35).toFixed(3)});`;
      }
      return `background:rgba(5,150,105,${(0.08 + ratio * 0.28).toFixed(3)});border-color:rgba(5,150,105,${(0.20 + ratio * 0.35).toFixed(3)});`;
    };

    const escapeAttr = str => str.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

    const monthsHtml = monthsList.map(ym => {
      const [yearStr, monthStr] = ym.split('-');
      const year = Number(yearStr);
      const monthIdx = Number(monthStr) - 1;
      const daysInMonth = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
      const firstDow = (new Date(Date.UTC(year, monthIdx, 1)).getUTCDay() + 6) % 7;

      let monthSumDelta = 0;
      let upDays = 0;
      let downDays = 0;
      let monthLastAmt = null;

      const cells = [];
      for (let pad = 0; pad < firstDow; pad++) cells.push('<div class="asset-trends-cal-empty"></div>');

      for (let d = 1; d <= daysInMonth; d++) {
        const dateStr = `${ym}-${String(d).padStart(2, '0')}`;
        const row = rowByDate.get(dateStr);
        if (!row) {
          cells.push(`
            <div class="asset-trends-cal-cell is-missing">
              <span class="cal-day">${d}</span>
              <span class="cal-val">—</span>
            </div>`);
          continue;
        }
        const delta = deltaByDate.get(dateStr) || 0;
        monthSumDelta += delta;
        if (delta > 0.5) upDays++;
        else if (delta < -0.5) downDays++;
        monthLastAmt = row.amount;

        const isAnchor = anchorKey === dateStr;
        const deltaStr = Math.abs(delta) < 0.5 ? '0' : shortSignedNum(delta);
        const valColor = delta > 0.5 ? '#b91c1c' : delta < -0.5 ? '#047857' : '#64748b';
        const shortBal = row.amount >= 10000
          ? `${(row.amount / 10000).toFixed(2)}万`
          : `¥${intNumber.format(Math.round(row.amount))}`;

        const dowName = weekdayNames[new Date(row.timestamp).getUTCDay()];
        const anchorD = row.amount - anchorRow.amount;
        const tipHtml = `
          <div style="font-weight:650;color:#0f172a;margin-bottom:5px;font-variant-numeric:tabular-nums">${dateStr} ${dowName}</div>
          <div style="display:flex;justify-content:space-between;gap:14px;">
            <span style="color:#64748b">当日余额</span>
            <strong style="font-variant-numeric:tabular-nums">${money.format(row.amount)}</strong>
          </div>
          <div style="display:flex;justify-content:space-between;gap:14px;margin-top:2px;">
            <span style="color:#64748b">较前次变动</span>
            <span style="font-weight:600;color:${dirColor(delta)};font-variant-numeric:tabular-nums">${moneySigned.format(delta)}</span>
          </div>
          <div style="display:flex;justify-content:space-between;gap:14px;margin-top:2px;">
            <span style="color:#64748b">较基准(${anchorRow.date.slice(5)})</span>
            <span style="font-weight:600;color:${dirColor(anchorD)};font-variant-numeric:tabular-nums">${moneySigned.format(anchorD)}</span>
          </div>`;

        cells.push(`
          <button type="button" class="asset-trends-cal-cell has-data${isAnchor ? ' is-anchor' : ''}"
            data-date="${dateStr}" data-tip="${escapeAttr(tipHtml)}" style="${heatStyle(delta)}">
            <div class="cal-top">
              <span class="cal-day">${d}</span>
              ${isAnchor ? '<span class="cal-pin">基准</span>' : ''}
            </div>
            <span class="cal-delta" style="color:${valColor}">${deltaStr}</span>
            <span class="cal-bal">${shortBal}</span>
          </button>`);
      }

      return `
        <section class="asset-trends-cal-month">
          <header class="asset-trends-cal-mhead">
            <h3>${year}年${Number(monthStr)}月</h3>
            <div class="asset-trends-cal-mstats">
              ${monthLastAmt != null ? `<span>月末 <strong>${money.format(monthLastAmt)}</strong></span>` : ''}
              <span>净变动 <strong class="${dirClass(monthSumDelta)}">${moneyCompactSigned.format(monthSumDelta)}</strong></span>
              <span>红 ${upDays} / 绿 ${downDays} 天</span>
            </div>
          </header>
          <div class="asset-trends-cal-weekdays">
            <span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span><span>日</span>
          </div>
          <div class="asset-trends-cal-days">${cells.join('')}</div>
        </section>`;
    }).join('');

    calendarViewEl.innerHTML = `
      <div class="asset-trends-cal-head">
        <div class="asset-trends-cal-tabs" role="tablist" aria-label="日历指标选择">${tabsHtml}</div>
        <div class="asset-trends-cal-legend">
          <span>减少</span>
          <i style="background:rgba(5,150,105,0.34)"></i>
          <i style="background:rgba(5,150,105,0.16)"></i>
          <i style="background:#f1f5f9"></i>
          <i style="background:rgba(220,38,38,0.16)"></i>
          <i style="background:rgba(220,38,38,0.34)"></i>
          <span>增加</span>
        </div>
      </div>
      ${hiddenCount > 0 ? `<div style="margin-bottom:10px;"><button type="button" class="asset-trends-reset-btn" data-cal-more="1">展开更早的 ${hiddenCount} 个月</button></div>` : ''}
      <div class="asset-trends-cal-months">${monthsHtml}</div>`;
  }

  function draw() {
    const rawPoints = getPoints();
    const aggregated = new Map();
    const analyses = new Map();

    for (const metric of metrics) {
      const buckets = aggregateSeries(rawPoints.get(metric.key), settings.grain);
      aggregated.set(metric.key, buckets);
      analyses.set(metric.key, analyzeSeries(metric, buckets));
    }

    const refBuckets = aggregated.get('fund')?.length
      ? aggregated.get('fund')
      : [...aggregated.values()].find(b => b.length) || [];
    const activeAnchor = anchorKey ? refBuckets.find(b => b.key === anchorKey) : null;
    if (activeAnchor && refBuckets.length && activeAnchor.key !== refBuckets[0].key) {
      anchorChipText.textContent = `基准: ${activeAnchor.fullLabel}`;
      anchorChipBtn.hidden = false;
    } else {
      anchorKey = null;
      anchorChipBtn.hidden = true;
    }

    grainSelectEl.value = settings.grain;
    unitSelectEl.value = settings.unit;
    forecastSelectEl.value = String(settings.forecastMonths);

    for (const option of document.querySelectorAll('.asset-trends-toolbar .asset-trends-ranges button')) {
      const { days, layout } = option.dataset;
      option.setAttribute('aria-pressed', String(
        (days !== undefined && Number(days) === settings.days)
        || layout === settings.layout,
      ));
    }

    const isCalendar = settings.layout === 'calendar';
    const isCombined = settings.layout === 'combined';

    // 更新合并模式下的顶部小胶囊开关（「分开」四宫格时直接隐藏！）
    filterStripEl.hidden = !isCombined;
    for (const metric of metrics) {
      const analysis = analyses.get(metric.key);
      const chip = selectors.get(metric.key);
      chip.setAttribute('aria-pressed', String(settings.keys.has(metric.key)));
      chip.querySelector('.asset-trends-chip-val').textContent = analysis ? money.format(analysis.latest.amount) : '—';
    }

    const combinedView = views.get('combined');
    if (isCalendar) {
      combinedView.card.hidden = true;
      for (const metric of metrics) views.get(metric.key).card.hidden = true;
      calendarViewEl.hidden = false;
      renderCalendar(rawPoints);
      return;
    }

    calendarViewEl.hidden = true;
    calTipEl.hidden = true;
    const forecastMap = buildForecastMap(analyses, settings.forecastMonths, settings.grain);

    if (isCombined) {
      const chosen = metrics
        .filter(m => settings.keys.has(m.key))
        .map(m => ({ metric: m, analysis: analyses.get(m.key) }));
      combinedView.card.hidden = false;
      for (const metric of metrics) views.get(metric.key).card.hidden = true;
      drawView(combinedView, chosen, settings.unit, forecastMap, analyses);
      if (!chosen.length) combinedView.empty.textContent = '点击上方标签选择要合并显示的资产';
      return;
    }

    // 方案 A 默认「分开」四宫格：4 张二合一卡片固定完整展示，一屏全览
    combinedView.card.hidden = true;
    for (const metric of metrics) {
      const view = views.get(metric.key);
      view.card.hidden = false;
      drawView(view, [{ metric, analysis: analyses.get(metric.key) }], settings.unit, forecastMap, analyses);
    }
  }

  async function load() {
    const id = ++loadId;
    const history = await api().trends();
    if (id !== loadId) return;
    rows = history.filter(row => /^\d{4}-\d{2}-\d{2}$/.test(row.date)
      && Number.isFinite(Date.parse(row.date)) && metricKeys.has(row.metric)
      && row.amount !== '' && row.amount != null && Number.isFinite(Number(row.amount)))
      .map(row => ({ ...row, amount: Number(row.amount), timestamp: Date.parse(row.date) }))
      .sort((a, b) => a.timestamp - b.timestamp);
    placeholder = '所选范围内暂无记录';
    if (active()) draw();
  }

  async function render() {
    mount();
    if (!api()?.trends) {
      el('assetTrendsRefresh').disabled = true;
      placeholder = '请在桌面版查看资产历史';
      draw();
      return;
    }
    draw();
    if (refreshing) return;
    setStatus('');
    try {
      await load();
    } catch {
      if (!active()) return;
      if (rows === null) {
        placeholder = '资产历史读取失败，请重试';
        draw();
      } else {
        setStatus('暂时无法读取新记录，已保留上次显示');
      }
    }
  }

  async function refresh() {
    if (refreshing) return;
    refreshing = true;
    const button = el('assetTrendsRefresh');
    button.disabled = true;
    setStatus('正在刷新天天基金…');
    let message = '天天基金已更新';
    try {
      const result = await api().refresh();
      if (result.refreshStatus !== '天天基金已更新并归档') {
        message = result.refreshStatus || '天天基金暂未更新';
      }
    } catch {
      message = '天天基金暂未更新，仍可查看已归档记录';
    }
    try {
      await load();
    } catch {
      message = '资产历史读取失败，请重试';
      if (rows === null && active()) {
        placeholder = message;
        draw();
      }
    } finally {
      setStatus(message);
      button.disabled = false;
      refreshing = false;
    }
  }

  return { render };
})();
