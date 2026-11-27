'use strict';

window.AssetTrends = (() => {
  const metrics = [
    { key: 'fund', name: '天天基金总资产', color: '#3869d8', tint: '#edf3ff' },
    { key: 'cash', name: '活期宝资产', color: '#008678', tint: '#e8f7f2' },
    { key: 'growth', name: '进取定投', color: '#8756b3', tint: '#f4edfc' },
    { key: 'stable', name: '稳健理财', color: '#b4651f', tint: '#fcf1e5' },
  ];
  const day = 86400000;
  const storageKey = 'workbench.assetTrends.preferences';
  const money = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' });
  const percentage = new Intl.NumberFormat('zh-CN', {
    style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero',
  });
  const number = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
  const metricKeys = new Set(metrics.map(metric => metric.key));
  const selectors = new Map();
  const views = new Map();
  let settings;
  let rows = null;
  let loadId = 0;
  let mounted = false;
  let refreshing = false;
  let placeholder = '正在读取资产历史…';

  const el = id => document.getElementById(id);
  const api = () => window.api?.workbenchSync;
  const active = () => App.state.activePage === 'assetTrends';
  const setStatus = message => { el('assetTrendsStatus').textContent = message; };
  const dateKey = timestamp => new Date(timestamp).toISOString().slice(0, 10);

  function readSettings() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(storageKey)); } catch {}
    return {
      days: [0, 7, 30, 90].includes(saved?.days) ? saved.days : 30,
      layout: saved?.layout === 'split' ? 'split' : 'combined',
      unit: saved?.unit === 'change' ? 'change' : 'amount',
      keys: new Set(Array.isArray(saved?.keys) ? saved.keys.filter(key => metricKeys.has(key)) : metricKeys),
    };
  }

  function commitSettings() {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ ...settings, keys: [...settings.keys] }));
    } catch {}
    draw();
  }

  function createView(title, combined) {
    const card = document.createElement('article');
    card.className = combined ? 'asset-trends-card asset-trends-combined' : 'asset-trends-card';
    card.innerHTML = `
      <div class="asset-trends-card-head">
        <h2>${title}</h2>
        <p class="asset-trends-unit"></p>
      </div>
      <div class="asset-trends-plot" role="img" hidden></div>
      <p class="asset-trends-empty"></p>
      <p class="asset-trends-note" hidden></p>`;
    el('assetTrendsGrid').append(card);
    return {
      card, title,
      plot: card.querySelector('.asset-trends-plot'),
      empty: card.querySelector('.asset-trends-empty'),
      unit: card.querySelector('.asset-trends-unit'),
      note: card.querySelector('.asset-trends-note'),
    };
  }

  function mount() {
    if (mounted) return;
    mounted = true;
    settings = readSettings();
    const toolbar = document.querySelector('.asset-trends-toolbar');
    const controls = document.createElement('div');
    controls.className = 'asset-trends-controls';
    controls.innerHTML = `
      <div class="asset-trends-ranges" role="group" aria-label="图表布局">
        <button type="button" data-layout="combined">合并</button>
        <button type="button" data-layout="split">分开</button>
      </div>
      <div class="asset-trends-ranges" role="group" aria-label="纵轴指标">
        <button type="button" data-unit="amount">资产金额</button>
        <button type="button" data-unit="change">较期初变化</button>
      </div>`;
    toolbar.insertBefore(controls, el('assetTrendsStatus'));
    const filter = document.createElement('div');
    filter.className = 'asset-trends-metrics';
    filter.setAttribute('role', 'group');
    filter.setAttribute('aria-label', '选择显示的资产');
    const grid = el('assetTrendsGrid');
    grid.before(filter);
    for (const metric of metrics) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'asset-trends-metric';
      button.style.setProperty('--asset-line', metric.color);
      button.style.setProperty('--asset-tint', metric.tint);
      button.innerHTML = `
        <span class="asset-trends-metric-title"><span class="asset-trends-marker" aria-hidden="true"></span>${metric.name}</span>
        <span class="asset-trends-amount">—</span>
        <span class="asset-trends-date"></span>`;
      button.addEventListener('click', () => {
        if (settings.keys.has(metric.key)) settings.keys.delete(metric.key);
        else settings.keys.add(metric.key);
        commitSettings();
      });
      filter.append(button);
      selectors.set(metric.key, button);
    }
    views.set('combined', createView('资产走势对比', true));
    for (const metric of metrics) views.set(metric.key, createView(metric.name, false));
    const resizeObserver = new ResizeObserver(entries => {
      if (!active()) return;
      for (const { target } of entries) {
        if (target.clientWidth) window.echarts?.getInstanceByDom(target)?.resize();
      }
    });
    for (const view of views.values()) resizeObserver.observe(view.plot);
    toolbar.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button) return;
      const { days, layout, unit } = button.dataset;
      if (days !== undefined) settings.days = Number(days);
      if (layout) settings.layout = layout;
      if (unit) settings.unit = unit;
      commitSettings();
    });
    el('assetTrendsRefresh').addEventListener('click', refresh);
  }

  function getPoints() {
    // Workbench archives observations by the Shanghai calendar.
    const cutoff = settings.days ? Date.parse(dateKey(Date.now() + 8 * 3600000)) - (settings.days - 1) * day : -Infinity;
    const points = new Map(metrics.map(metric => [metric.key, []]));
    for (const row of rows || []) {
      if (row.timestamp >= cutoff) points.get(row.metric).push(row);
    }
    return points;
  }

  function formatAxis(value, change) {
    if (change) return `${number.format(value)}%`;
    if (Math.abs(value) >= 100000000) return `${number.format(value / 100000000)}亿`;
    if (Math.abs(value) >= 10000) return `${number.format(value / 10000)}万`;
    return number.format(value);
  }

  function chartData(series, change) {
    const base = series[0].amount;
    const data = [];
    for (const [index, point] of series.entries()) {
      const previous = series[index - 1];
      const next = series[index + 1];
      const followsPrevious = previous && point.timestamp - previous.timestamp === day;
      const followedByNext = next && next.timestamp - point.timestamp === day;
      if (previous && !followsPrevious) data.push([previous.timestamp + day, null, null]);
      const plotted = change ? (point.amount - base) / Math.abs(base) * 100 : point.amount;
      data.push({
        value: [point.timestamp, plotted, point.amount],
        symbol: followsPrevious || followedByNext ? 'none' : 'circle',
      });
    }
    return data;
  }

  function drawChart(view, series, min, max, change) {
    const single = series.length === 1;
    const usesYear = max - min > 150 * day || dateKey(min).slice(0, 4) !== dateKey(max).slice(0, 4);
    const chart = window.echarts.getInstanceByDom(view.plot) || window.echarts.init(view.plot);
    const tooltipStyles = Object.fromEntries(metrics.map(metric => [metric.key, {
      color: metric.color, fontWeight: 600, padding: [4, 6, 0, 0],
    }]));
    chart.setOption({
      useUTC: true,
      animation: false,
      grid: { top: 18, right: 16, bottom: 10, left: 8, containLabel: true },
      xAxis: {
        type: 'time', min: min === max ? min - day : min, max: min === max ? max + day : max,
        splitNumber: 5, minInterval: day,
        axisLine: { lineStyle: { color: '#e4eaf3' } },
        axisTick: { show: false },
        axisLabel: {
          color: '#64748b', margin: 10, hideOverlap: true,
          formatter: value => dateKey(value).slice(usesYear ? 0 : 5),
        },
      },
      yAxis: {
        type: 'value', scale: true, splitNumber: 4,
        axisLabel: { color: '#64748b', margin: 10, formatter: value => formatAxis(value, change) },
        splitLine: { lineStyle: { color: '#e9eef6', type: 'dashed' } },
      },
      tooltip: {
        trigger: 'axis', renderMode: 'richText', confine: true,
        backgroundColor: '#fff', borderColor: '#dfe6f0', borderWidth: 1, padding: [10, 12],
        textStyle: { color: '#24354c', fontSize: 12, rich: tooltipStyles },
        axisPointer: { type: 'line', lineStyle: { color: '#8d9eb5', type: 'dashed' } },
        formatter: items => {
          // The archive is sparse. Show only values that actually exist on the hovered date.
          const timestamp = Number(items?.[0]?.axisValue);
          const matching = (items || []).filter(item => item.value[0] === timestamp && item.value[1] != null);
          if (!matching.length) return '';
          return [dateKey(timestamp), ...matching.map(item => {
            const amount = money.format(item.value[2]);
            const value = change ? `${amount}  ${percentage.format(item.value[1] / 100)}` : amount;
            return `{${item.seriesId}|● ${item.seriesName}} ${value}`;
          })].join('\n');
        },
      },
      series: series.map(({ metric, points }) => ({
        id: metric.key, name: metric.name, type: 'line',
        data: chartData(points, change), encode: { x: 0, y: 1 },
        connectNulls: false, smooth: 0.22, smoothMonotone: 'x',
        showSymbol: true, symbol: 'none', symbolSize: 6,
        lineStyle: { width: 2.4, color: metric.color, cap: 'round', join: 'round' },
        itemStyle: { color: metric.color },
        emphasis: { focus: single ? 'none' : 'series' },
        areaStyle: single && !change ? {
          origin: 'start',
          color: new window.echarts.graphic.LinearGradient(0, 0, 0, 1, [
            { offset: 0, color: metric.color + '2c' },
            { offset: 1, color: metric.color + '02' },
          ]),
        } : undefined,
      })),
    }, { notMerge: true });
    chart.resize();
  }

  function drawView(view, chosen, change, bounds) {
    const hasPoints = chosen.filter(entry => entry.points.length);
    const series = hasPoints.filter(entry => !change || entry.points[0].amount !== 0);
    const omitted = hasPoints.filter(entry => !series.includes(entry));
    view.unit.textContent = change ? '较各自期初 · %' : '人民币 · 元';
    view.plot.hidden = !series.length;
    view.empty.hidden = Boolean(series.length);
    view.empty.textContent = omitted.length ? '期初金额为 0，无法计算变化率' : placeholder;
    view.note.hidden = !omitted.length || !series.length;
    view.note.textContent = omitted.length ? `${omitted.map(entry => entry.metric.name).join('、')}期初金额为 0，暂无变化率` : '';
    if (!series.length) return;
    view.plot.setAttribute('aria-label', `${view.title}，${view.unit.textContent}，${series.map(entry => entry.metric.name).join('、')}`);
    drawChart(view, series, bounds.min, bounds.max, change);
  }

  function draw() {
    const points = getPoints();
    const chosen = [];
    for (const metric of metrics) {
      const series = points.get(metric.key);
      const latest = series.at(-1);
      const selected = settings.keys.has(metric.key);
      const button = selectors.get(metric.key);
      button.setAttribute('aria-pressed', String(selected));
      button.querySelector('.asset-trends-amount').textContent = latest ? money.format(latest.amount) : '—';
      button.querySelector('.asset-trends-date').textContent = latest?.date || '暂无记录';
      if (selected) chosen.push({ metric, points: series });
    }
    for (const option of document.querySelectorAll('.asset-trends-toolbar .asset-trends-ranges button')) {
      const { days, layout, unit } = option.dataset;
      option.setAttribute('aria-pressed', String(Number(days) === settings.days || layout === settings.layout || unit === settings.unit));
    }
    const plotted = chosen.filter(entry => entry.points.length && (settings.unit === 'amount' || entry.points[0].amount !== 0));
    const bounds = {
      min: Math.min(...plotted.map(entry => entry.points[0].timestamp)),
      max: Math.max(...plotted.map(entry => entry.points.at(-1).timestamp)),
    };
    const combined = settings.layout === 'combined' || !chosen.length;
    const combinedView = views.get('combined');
    combinedView.card.hidden = !combined;
    for (const metric of metrics) views.get(metric.key).card.hidden = combined || !settings.keys.has(metric.key);
    const change = settings.unit === 'change';
    if (combined) {
      drawView(combinedView, chosen, change, bounds);
      if (!chosen.length) combinedView.empty.textContent = '点击上方资产卡片选择要显示的项目';
      return;
    }
    for (const entry of chosen) drawView(views.get(entry.metric.key), [entry], change, bounds);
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
