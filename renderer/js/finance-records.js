(() => {
  'use strict';

  const DAY = 86400000;
  const metrics = [
    { key: 'income', name: '收入', color: '#087e73' },
    { key: 'overspending', name: '超支', color: '#c25f2f' },
  ];
  const spans = ['day', 'week', 'month', 'custom'];
  const storageKey = 'research-workbench.finance-range';
  const integerFormatter = new Intl.NumberFormat('zh-CN');
  const compactFormatter = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 });
  const el = id => document.getElementById(id);
  const dayId = day => new Date(day * DAY).toISOString().slice(0, 10);
  const today = () => Math.floor((Date.now() + 8 * 3600000) / DAY);

  let settings;
  let daily = [];
  let rawDaily = new Map();
  let editingId = null;
  let chart;
  let canvasObserver;
  let shownRecords = 40;
  let loadId = 0;
  let loading = '正在读取记录…';

  function parseDay(id) {
    if (typeof id !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(id)) return null;
    const day = Date.parse(id + 'T00:00:00Z') / DAY;
    return Number.isInteger(day) && dayId(day) === id ? day : null;
  }

  function cents(amount) {
    if (typeof amount !== 'string' || !/^\d{1,12}(\.\d{1,2})?$/.test(amount)) return null;
    const [units, decimal = ''] = amount.split('.');
    return BigInt(units) * 100n + BigInt(decimal.padEnd(2, '0'));
  }

  function yuan(amount) {
    if (amount === null || amount === undefined) return '—';
    const negative = amount < 0n;
    const abs = negative ? -amount : amount;
    return (negative ? '-¥' : '¥') + integerFormatter.format(abs / 100n) + '.' + String(abs % 100n).padStart(2, '0');
  }

  function daysInUtcMonth(year, monthIndex) {
    return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  }

  const budgetUnits = ['week', 'month', 'day'];
  const unitLabels = { week: '元/周', month: '元/月', day: '元/日' };
  const aiCacheKey = 'research-workbench.finance-ai-cache.v1';

  function readAiCache() {
    try {
      const raw = JSON.parse(localStorage.getItem(aiCacheKey) || '{}');
      return {
        categories: raw && typeof raw.categories === 'object' && raw.categories ? raw.categories : {},
        insights: raw && typeof raw.insights === 'object' && raw.insights ? raw.insights : {},
      };
    } catch { return { categories: {}, insights: {} }; }
  }
  let aiCache = readAiCache();
  function saveAiCache() {
    try { localStorage.setItem(aiCacheKey, JSON.stringify(aiCache)); } catch {}
  }

  function normalizeBudgetHistory(rawList, fallbackAmount, fallbackUnit) {
    const unit = budgetUnits.includes(fallbackUnit) ? fallbackUnit : 'week';
    const clean = [];
    if (Array.isArray(rawList)) {
      for (const item of rawList) {
        const d = parseDay(item?.from);
        const amt = Number(item?.amount);
        if (d === null || !Number.isFinite(amt) || amt < 0 || amt > 999999) continue;
        clean.push({
          from: item.from,
          fromDay: d,
          amount: Math.round(amt * 100) / 100,
          unit: budgetUnits.includes(item?.unit) ? item.unit : unit,
        });
      }
    }
    const byDate = new Map();
    for (const item of clean) byDate.set(item.from, item);
    const sorted = [...byDate.values()].sort((a, b) => a.fromDay - b.fromDay);
    if (!sorted.length && Number.isFinite(fallbackAmount) && fallbackAmount > 0) {
      sorted.push({ from: '1970-01-01', fromDay: parseDay('1970-01-01'), amount: Math.round(fallbackAmount * 100) / 100, unit });
    }
    return sorted;
  }

  function hasAnyBudget() {
    return Array.isArray(settings?.budgetHistory) && settings.budgetHistory.some(r => r.amount > 0);
  }

  function currentBudgetRule() {
    const list = settings?.budgetHistory || [];
    if (!list.length) return { from: '1970-01-01', amount: 0, unit: settings?.budgetUnit || 'week' };
    return list[list.length - 1];
  }

  function singleRuleBaselineCents(startDay, endDay, budgetYuan, unit) {
    const budget = Number(budgetYuan);
    if (!Number.isFinite(budget) || budget <= 0 || startDay > endDay) return 0n;
    const days = endDay - startDay + 1;
    if (unit === 'day') return BigInt(Math.round(budget * days * 100));
    if (unit === 'week') return BigInt(Math.round(budget * (days / 7) * 100));
    let total = 0;
    let cursor = startDay;
    while (cursor <= endDay) {
      const d = new Date(cursor * DAY);
      const y = d.getUTCFullYear();
      const m = d.getUTCMonth();
      const dim = daysInUtcMonth(y, m);
      const monthEnd = Date.UTC(y, m, dim) / DAY;
      const segEnd = Math.min(endDay, monthEnd);
      const segDays = segEnd - cursor + 1;
      total += budget * (segDays / dim);
      cursor = segEnd + 1;
    }
    return BigInt(Math.round(total * 100));
  }

  /** 按生效日期分段精确折算区间 [startDay, endDay] 内的日常额定支出（分） */
  function baselineCentsForRange(startDay, endDay) {
    const list = settings?.budgetHistory || [];
    if (!list.length || startDay > endDay) return 0n;
    let sum = 0n;
    for (let i = 0; i < list.length; i++) {
      const rule = list[i];
      if (rule.amount <= 0) continue;
      const rStart = rule.fromDay;
      const rEnd = i + 1 < list.length ? list[i + 1].fromDay - 1 : endDay;
      const s = Math.max(startDay, rStart);
      const e = Math.min(endDay, rEnd);
      if (s <= e) sum += singleRuleBaselineCents(s, e, rule.amount, rule.unit);
    }
    return sum;
  }

  function normalize(rows, monthly) {
    if (!Array.isArray(rows)) return [];
    const normalized = [];
    for (const row of rows) {
      const date = monthly ? row?.month : row?.date;
      if (typeof date !== 'string' || (monthly && !/^\d{4}-\d{2}$/.test(date))) continue;
      const day = parseDay(monthly ? date + '-01' : date);
      if (day === null) continue;
      const columns = metrics.map(({ key }) => ({
        cents: cents(row[key]?.amount),
        matter: typeof row[key]?.matter === 'string' ? row[key].matter : '',
      }));
      if (columns.some(column => column.cents !== null || column.matter)) {
        normalized.push({ id: typeof row.id === 'string' ? row.id : date, day, date, columns });
      }
    }
    return normalized.sort((a, b) => a.day - b.day);
  }

  function readSettings() {
    let saved;
    try { saved = JSON.parse(localStorage.getItem(storageKey)); } catch {}
    const start = parseDay(saved?.start);
    const end = parseDay(saved?.end);
    const customDays = Number(saved?.customDays);
    const monthlyBudget = Number(saved?.monthlyBudget);
    const savedRange = start !== null && end !== null && start <= end;
    const validBudget = Number.isFinite(monthlyBudget) && monthlyBudget >= 0 && monthlyBudget <= 999999 ? monthlyBudget : 0;
    const validUnit = budgetUnits.includes(saved?.budgetUnit) ? saved.budgetUnit : 'week';
    const budgetHistory = normalizeBudgetHistory(saved?.budgetHistory, validBudget, validUnit);
    const latestRule = budgetHistory.at(-1);
    return {
      start: savedRange ? saved.start : dayId(today() - 29),
      end: savedRange ? saved.end : dayId(today()),
      span: spans.includes(saved?.span) ? saved.span : 'day',
      customDays: Number.isInteger(customDays) && customDays >= 1 && customDays <= 366 ? customDays : 7,
      preset: savedRange && [0, 7, 30, null].includes(saved.preset) ? saved.preset : 30,
      monthlyBudget: latestRule ? latestRule.amount : validBudget,
      budgetUnit: latestRule ? latestRule.unit : validUnit,
      budgetHistory,
    };
  }

  function updatePreset() {
    if (settings.preset === null) return;
    const now = today();
    if (settings.preset === 0) {
      settings.start = dayId(daily[0]?.day ?? now);
      settings.end = dayId(daily.at(-1)?.day ?? now);
      return;
    }
    settings.start = dayId(now - settings.preset + 1);
    settings.end = dayId(now);
  }

  function writeControls() {
    el('financeFrom').value = settings.start;
    el('financeTo').value = settings.end;
    el('financeInterval').value = settings.span;
    el('financeCustomDays').value = settings.customDays;
    const curRule = currentBudgetRule();
    const budgetEl = el('financeMonthlyBudget');
    if (budgetEl) budgetEl.value = curRule.amount > 0 ? String(curRule.amount) : '';
    const unitEl = el('financeBudgetUnit');
    if (unitEl) unitEl.value = curRule.unit;
    const histBtn = el('financeBudgetHistBtn');
    if (histBtn) {
      const n = (settings.budgetHistory || []).length;
      histBtn.textContent = n > 1 ? `分段(${n})` : '分段';
      histBtn.classList.toggle('is-multi', n > 1);
    }
    showFilterState();
  }

  function showFilterState() {
    el('financeCustomLabel').hidden = settings.span !== 'custom';
    for (const button of document.querySelectorAll('[data-finance-days]')) {
      button.setAttribute('aria-pressed', String(Number(button.dataset.financeDays) === settings.preset));
    }
  }

  function mount() {
    if (settings) return;
    settings = readSettings();
    writeControls();
    for (const id of ['financeFrom', 'financeTo']) {
      el(id).addEventListener('change', () => {
        settings.start = el('financeFrom').value;
        settings.end = el('financeTo').value;
        settings.preset = null;
        filterChanged();
      });
    }
    el('financeInterval').addEventListener('change', event => {
      settings.span = event.target.value;
      filterChanged();
    });
    el('financeCustomDays').addEventListener('change', event => {
      settings.customDays = Number(event.target.value);
      filterChanged();
    });
    const updateLatestRule = (nextAmt, nextUnit) => {
      const list = [...(settings.budgetHistory || [])];
      if (!list.length) {
        if (nextAmt > 0) list.push({ from: '1970-01-01', fromDay: parseDay('1970-01-01'), amount: nextAmt, unit: nextUnit });
      } else {
        const last = list[list.length - 1];
        list[list.length - 1] = { ...last, amount: nextAmt, unit: nextUnit };
      }
      settings.budgetHistory = list;
      settings.monthlyBudget = nextAmt;
      settings.budgetUnit = nextUnit;
      writeControls();
      filterChanged();
    };
    const budgetInput = el('financeMonthlyBudget');
    if (budgetInput) {
      const onBudgetChange = () => {
        const raw = budgetInput.value.trim();
        const val = raw === '' ? 0 : Number(raw);
        if (!Number.isFinite(val) || val < 0 || val > 999999) return;
        updateLatestRule(Math.round(val * 100) / 100, currentBudgetRule().unit);
      };
      budgetInput.addEventListener('change', onBudgetChange);
      budgetInput.addEventListener('input', onBudgetChange);
    }
    const unitSelect = el('financeBudgetUnit');
    if (unitSelect) {
      unitSelect.addEventListener('change', event => {
        if (!budgetUnits.includes(event.target.value)) return;
        updateLatestRule(currentBudgetRule().amount, event.target.value);
      });
    }
    const histBtn = el('financeBudgetHistBtn');
    const histDialog = el('financeBudgetDialog');
    const renderBudgetDialog = () => {
      const box = el('financeBudgetHistList');
      if (!box) return;
      const list = settings.budgetHistory || [];
      if (!list.length) {
        box.innerHTML = '<p class="finance-empty">尚未设置日常额定，在下方添加第一条即可生效。</p>';
      } else {
        box.innerHTML = list.map((r, idx) => `
          <div class="finance-bhist-row">
            <span class="finance-bhist-date">${r.from === '1970-01-01' ? '初始默认' : `${r.from} 起`}</span>
            <strong class="finance-bhist-amt">¥${r.amount} ${unitLabels[r.unit] || '元/周'}</strong>
            <button type="button" class="pm-mini danger" data-del-bhist="${idx}" title="删除该段">删除</button>
          </div>
        `).join('');
      }
      const fromEl = el('financeNewBudgetFrom');
      if (fromEl && !fromEl.value) fromEl.value = dayId(today());
      const unitEl = el('financeNewBudgetUnit');
      if (unitEl) unitEl.value = currentBudgetRule().unit;
    };
    if (histBtn && histDialog) {
      histBtn.addEventListener('click', () => {
        el('financeNewBudgetFrom').value = dayId(today());
        el('financeNewBudgetAmt').value = '';
        renderBudgetDialog();
        histDialog.showModal();
      });
      el('financeBudgetClose')?.addEventListener('click', () => histDialog.close());
      el('financeBudgetCancel')?.addEventListener('click', () => histDialog.close());
      el('financeBudgetHistList')?.addEventListener('click', event => {
        const delBtn = event.target.closest('[data-del-bhist]');
        if (!delBtn) return;
        const idx = Number(delBtn.dataset.delBhist);
        if (!Number.isInteger(idx) || idx < 0 || idx >= settings.budgetHistory.length) return;
        settings.budgetHistory.splice(idx, 1);
        const last = settings.budgetHistory.at(-1);
        settings.monthlyBudget = last ? last.amount : 0;
        settings.budgetUnit = last ? last.unit : settings.budgetUnit;
        writeControls();
        filterChanged();
        renderBudgetDialog();
      });
      el('financeBudgetForm')?.addEventListener('submit', event => {
        event.preventDefault();
        const from = el('financeNewBudgetFrom').value;
        const amt = Number(el('financeNewBudgetAmt').value);
        const unit = el('financeNewBudgetUnit').value;
        const fromDay = parseDay(from);
        if (fromDay === null || !Number.isFinite(amt) || amt < 0 || amt > 999999) {
          App.toast('请输入有效的生效日期与金额', 'error');
          return;
        }
        const next = settings.budgetHistory.filter(r => r.from !== from);
        next.push({ from, fromDay, amount: Math.round(amt * 100) / 100, unit: budgetUnits.includes(unit) ? unit : 'week' });
        next.sort((a, b) => a.fromDay - b.fromDay);
        settings.budgetHistory = next;
        const last = next.at(-1);
        settings.monthlyBudget = last ? last.amount : 0;
        settings.budgetUnit = last ? last.unit : 'week';
        el('financeNewBudgetAmt').value = '';
        writeControls();
        filterChanged();
        renderBudgetDialog();
        App.toast(`已添加 ${from} 起的日常额定，历史数据不受影响`, 'ok');
      });
    }
    for (const button of document.querySelectorAll('[data-finance-days]')) {
      button.addEventListener('click', () => {
        settings.preset = Number(button.dataset.financeDays);
        updatePreset();
        writeControls();
        filterChanged();
      });
    }
    for (const button of document.querySelectorAll('[data-finance-bal]')) {
      button.addEventListener('click', () => {
        const next = button.dataset.financeBal;
        if (next !== 'month' && next !== 'year') return;
        balanceMode = next;
        renderBalanceSection();
      });
    }
    const balYearEl = el('financeBalanceYear');
    if (balYearEl) {
      balYearEl.addEventListener('change', event => {
        balanceYear = event.target.value;
        renderBalanceSection();
      });
    }
    const balGrid = el('financeBalanceGrid');
    if (balGrid) {
      balGrid.addEventListener('click', event => {
        const card = event.target.closest('[data-bal-year], [data-bal-start]');
        if (!card) return;
        if (card.dataset.balYear) {
          balanceYear = card.dataset.balYear;
          balanceMode = 'month';
          renderBalanceSection();
          return;
        }
        if (card.dataset.balStart && card.dataset.balEnd) {
          settings.start = card.dataset.balStart;
          settings.end = card.dataset.balEnd;
          settings.preset = null;
          writeControls();
          filterChanged();
        }
      });
    }
    for (const button of document.querySelectorAll('[data-finance-sum]')) {
      button.addEventListener('click', () => {
        const next = button.dataset.financeSum;
        if (next !== 'month' && next !== 'week') return;
        summaryMode = next;
        summaryLimit = next === 'month' ? 6 : 8;
        renderSummary();
      });
    }
    const sumMore = el('financeSummaryMore');
    if (sumMore) {
      sumMore.addEventListener('click', () => {
        summaryLimit += 12;
        renderSummary();
      });
    }
    const sumList = el('financeSummaryList');
    if (sumList) {
      sumList.addEventListener('click', event => {
        const row = event.target.closest('[data-sum-start]');
        if (!row) return;
        settings.start = row.dataset.sumStart;
        settings.end = row.dataset.sumEnd;
        settings.preset = null;
        writeControls();
        filterChanged();
      });
    }
    const topOverList = el('financeTopOverList');
    if (topOverList) {
      topOverList.addEventListener('click', event => {
        const row = event.target.closest('[data-edit-id]');
        if (row) openEditor(row.dataset.editId);
      });
    }
    const aiBtn = el('financeAiClassifyBtn');
    if (aiBtn) aiBtn.addEventListener('click', () => { void runAiAnalysis(); });
    el('financeMore').addEventListener('click', () => {
      const range = selectedRange();
      if (range.error) return;
      shownRecords += 40;
      renderDaily(selectedRows(range));
    });
    el('financeAddBtn').addEventListener('click', () => openEditor(null));
    el('financeDailyList').addEventListener('click', event => {
      const row = event.target.closest('[data-edit-id]');
      if (row) openEditor(row.dataset.editId);
    });
    el('financeDailyList').addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const row = event.target.closest('[data-edit-id]');
      if (!row) return;
      event.preventDefault();
      openEditor(row.dataset.editId);
    });
    el('fmCancel').addEventListener('click', () => Modal.close('financeModal'));
    el('fmSave').addEventListener('click', saveEditor);
    el('fmDelete').addEventListener('click', deleteEditor);
  }

  /* ============ 桌面端补录 / 修改（一天一条，id=日期） ============ */
  function parseEditorAmount(text) {
    const value = String(text || '').trim();
    if (!value) return { ok: true, amount: null };
    if (!/^\d{1,12}(\.\d{1,2})?$/.test(value)) return { ok: false };
    const [units, decimal = ''] = value.split('.');
    return { ok: true, amount: `${units}.${decimal.padEnd(2, '0')}` };
  }

  function newEntryId(date) {
    return date + '#' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function openEditor(recordId) {
    const record = recordId ? rawDaily.get(recordId) : null;
    editingId = record ? record.id : null;
    el('financeModalTitle').textContent = record ? '修改这笔记录' : '新增一笔收支';
    el('fmDate').value = record ? record.date : dayId(today());
    el('fmIncome').value = record?.income?.amount || '';
    el('fmOverspend').value = record?.overspending?.amount || '';
    el('fmIncomeMatter').value = record?.income?.matter || '';
    el('fmOverspendMatter').value = record?.overspending?.matter || '';
    el('fmDelete').hidden = !record;
    el('fmHint').textContent = '同一天可以记多笔，互不覆盖；编辑只改这一笔。';
    Modal.open('financeModal');
    el('fmIncome').focus();
  }

  async function saveEditor() {
    const date = el('fmDate').value;
    if (!parseDay(date)) {
      el('fmDate').focus();
      App.toast('请选择有效日期', 'error');
      return;
    }
    const income = parseEditorAmount(el('fmIncome').value);
    const overspend = parseEditorAmount(el('fmOverspend').value);
    if (!income.ok || !overspend.ok) {
      App.toast('金额最多两位小数，且不能为负', 'error');
      return;
    }
    if (income.amount === null && overspend.amount === null &&
        !el('fmIncomeMatter').value.trim() && !el('fmOverspendMatter').value.trim()) {
      App.toast('金额和事项至少填一项', 'error');
      return;
    }
    const record = {
      id: editingId || newEntryId(date),
      date,
      income: { amount: income.amount, matter: el('fmIncomeMatter').value.trim() },
      overspending: { amount: overspend.amount, matter: el('fmOverspendMatter').value.trim() },
      revision: Date.now(),
      operationId: crypto.randomUUID(),
      updatedAt: new Date().toISOString(),
    };
    const button = el('fmSave');
    button.disabled = true;
    try {
      if (editingId) await window.api.store.update('dailyFinances', editingId, record);
      else await window.api.store.create('dailyFinances', record);
      const created = !editingId;
      editingId = null;
      Modal.close('financeModal');
      // 记的日期若不在当前筛选范围内，自动把范围扩到包含它，否则保存成功也看不到
      const saved = parseDay(date);
      const first = parseDay(settings.start);
      const last = parseDay(settings.end);
      if (saved !== null && (first === null || last === null || saved < first || saved > last)) {
        settings.start = dayId(Math.min(saved, first ?? saved));
        settings.end = dayId(Math.max(saved, last ?? saved));
        settings.preset = null;
        writeControls();
        showFilterState();
        try { localStorage.setItem(storageKey, JSON.stringify(settings)); } catch {}
      }
      await render();
      App.toast((created ? '已新增 ' : '已更新 ') + date, 'ok');
    } catch (error) {
      App.toast('保存失败：' + error.message, 'error');
    } finally {
      button.disabled = false;
    }
  }

  async function deleteEditor() {
    if (!editingId) return;
    const record = rawDaily.get(editingId);
    const label = record ? `${record.date} 这一笔` : '这条记录';
    if (!confirm(`删除${label}？删除后手机端也会同步消失。`)) return;
    try {
      await window.api.store.remove('dailyFinances', editingId);
      editingId = null;
      Modal.close('financeModal');
      await render();
      App.toast('已删除', 'ok');
    } catch (error) {
      App.toast('删除失败：' + error.message, 'error');
    }
  }

  function filterChanged() {
    shownRecords = 40;
    showFilterState();
    if (!selectedRange().error) {
      try { localStorage.setItem(storageKey, JSON.stringify(settings)); } catch {}
    }
    draw();
  }

  function selectedRange() {
    const first = parseDay(settings.start);
    const last = parseDay(settings.end);
    if (first === null || last === null) return { error: '请选择有效的开始和结束日期。' };
    if (first > last) return { error: '开始日期需早于或等于结束日期。' };
    if (settings.span === 'custom' && (!Number.isInteger(settings.customDays) ||
        settings.customDays < 1 || settings.customDays > 366)) {
      return { error: '每组天数请输入 1–366 的整数。' };
    }
    return { first, last };
  }

  function selectedRows({ first, last }) {
    return daily.filter(record => record.day >= first && record.day <= last);
  }

  function getBucket(day, range) {
    let start = day;
    let end = day;
    switch (settings.span) {
      case 'week':
        start = day - ((new Date(day * DAY).getUTCDay() + 6) % 7);
        end = start + 6;
        break;
      case 'month': {
        const d = new Date(day * DAY);
        d.setUTCDate(1);
        start = d.getTime() / DAY;
        d.setUTCMonth(d.getUTCMonth() + 1);
        end = d.getTime() / DAY - 1;
        break;
      }
      case 'custom':
        start = range.first + Math.floor((day - range.first) / settings.customDays) * settings.customDays;
        end = start + settings.customDays - 1;
        break;
    }
    return { start: Math.max(start, range.first), end: Math.min(end, range.last) };
  }

  function makeBuckets(rows, range) {
    const buckets = new Map();
    const totals = metrics.map(() => null);
    // 设置了日常额定支出时，把区间内每个周期（日/周/月/自定义）都补齐，无额外收支的天也显示日常额定柱
    if (!range.error && hasAnyBudget()) {
      let cursor = range.first;
      let guard = 0;
      while (cursor <= range.last && guard < 400) {
        const period = getBucket(cursor, range);
        if (!buckets.has(period.start)) buckets.set(period.start, { ...period, values: metrics.map(() => null) });
        cursor = period.end + 1;
        guard += 1;
      }
    }
    for (const row of rows) {
      if (!row.columns.some(column => column.cents !== null)) continue;
      const period = getBucket(row.day, range);
      if (!buckets.has(period.start)) buckets.set(period.start, { ...period, values: metrics.map(() => null) });
      const bucket = buckets.get(period.start);
      row.columns.forEach((column, i) => {
        if (column.cents === null) return;
        bucket.values[i] = (bucket.values[i] ?? 0n) + column.cents;
        totals[i] = (totals[i] ?? 0n) + column.cents;
      });
    }
    return { buckets: [...buckets.values()].sort((a, b) => a.start - b.start), totals };
  }

  function appendRow(container, record, editable = false) {
    const row = document.createElement('div');
    row.className = 'finance-row';
    row.setAttribute('role', 'row');
    if (editable) {
      row.dataset.editId = record.id || record.date;
      row.tabIndex = 0;
      row.title = '点击修改这一天';
    }
    const date = document.createElement('time');
    date.dateTime = record.date;
    date.textContent = record.date;
    date.setAttribute('role', 'cell');
    row.append(date);
    record.columns.forEach(column => {
      const cell = document.createElement('div');
      cell.setAttribute('role', 'cell');
      const value = document.createElement('strong');
      value.textContent = yuan(column.cents);
      cell.append(value);
      if (column.matter) {
        const note = document.createElement('div');
        note.className = 'finance-matter';
        note.textContent = column.matter;
        cell.append(note);
      }
      row.append(cell);
    });
    container.append(row);
  }

  function renderTable(element, rows, empty, monthly = false) {
    element.replaceChildren();
    if (!rows.length) {
      const message = document.createElement('p');
      message.className = 'finance-empty';
      message.textContent = empty;
      element.append(message);
      return;
    }
    const table = document.createElement('div');
    table.className = 'finance-table';
    table.setAttribute('role', 'table');
    table.setAttribute('aria-label', monthly ? '历史月度收支记录' : '每日收支明细');
    const heading = document.createElement('div');
    heading.className = 'finance-row finance-row-head';
    heading.setAttribute('role', 'row');
    for (const title of [monthly ? '月份' : '日期', '收入 / 事项', '超支 / 事项']) {
      const column = document.createElement('span');
      column.setAttribute('role', 'columnheader');
      column.textContent = title;
      heading.append(column);
    }
    table.append(heading);
    for (const row of rows) appendRow(table, row, !monthly);
    element.append(table);
  }

  let balanceMode = 'month';
  let balanceYear = '';
  let balanceChart = null;
  let balanceObserver = null;

  function computeMonthlyBalances() {
    const now = today();
    const hasBudget = hasAnyBudget();
    const map = new Map();
    const cur = periodBoundsForSummary(now, 'month');
    if (daily.length || hasBudget) {
      map.set(cur.key, { ...cur, income: 0n, over: 0n, recordDays: 0 });
    }
    for (const row of daily) {
      const b = periodBoundsForSummary(row.day, 'month');
      if (!map.has(b.key)) map.set(b.key, { ...b, income: 0n, over: 0n, recordDays: 0 });
      const entry = map.get(b.key);
      const inc = row.columns[0]?.cents;
      const ov = row.columns[1]?.cents;
      if (inc !== null || ov !== null) entry.recordDays += 1;
      if (inc !== null) entry.income += inc;
      if (ov !== null && ov > 0n) entry.over += ov;
    }
    return [...map.values()]
      .sort((a, b) => a.start - b.start)
      .map(p => {
        const isCurrent = now >= p.start && now <= p.end;
        const effEnd = isCurrent ? now : p.end;
        const base = hasBudget ? baselineCentsForRange(p.start, effEnd) : 0n;
        const totalExp = base + p.over;
        const net = p.income - totalExp;
        const saveRate = p.income > 0n ? Math.round(Number(net * 10000n / p.income) / 100) : null;
        return {
          ...p,
          year: p.key.slice(0, 4),
          monthNum: Number(p.key.slice(5, 7)),
          isCurrent,
          effEnd,
          base,
          totalExp,
          net,
          saveRate,
        };
      });
  }

  function renderBalanceSection() {
    const metaEl = el('financeBalanceMeta');
    const yearEl = el('financeBalanceYear');
    const chartEl = el('financeBalanceChart');
    const gridEl = el('financeBalanceGrid');
    if (!gridEl || !chartEl) return;

    for (const btn of document.querySelectorAll('[data-finance-bal]')) {
      btn.setAttribute('aria-selected', String(btn.dataset.financeBal === balanceMode));
    }

    const months = computeMonthlyBalances();
    const years = [...new Set(months.map(m => m.year))].sort((a, b) => b.localeCompare(a));
    if (yearEl) {
      if (!balanceYear || (balanceYear !== 'all' && !years.includes(balanceYear))) {
        balanceYear = years[0] || String(new Date().getFullYear());
      }
      yearEl.innerHTML = years.map(y => `<option value="${y}">${y}年</option>`).join('') +
        (years.length > 1 ? '<option value="all">全部年份</option>' : '');
      yearEl.value = balanceYear;
      yearEl.hidden = balanceMode !== 'month' || !years.length;
    }

    if (!months.length) {
      if (metaEl) metaEl.textContent = '';
      chartEl.hidden = true;
      balanceChart?.clear();
      gridEl.innerHTML = `<p class="finance-empty">${loading || '暂无结余数据，记录收支后自动生成。'}</p>`;
      return;
    }

    let items = [];
    if (balanceMode === 'year') {
      const yMap = new Map();
      for (const m of months) {
        if (!yMap.has(m.year)) {
          yMap.set(m.year, { year: m.year, income: 0n, base: 0n, over: 0n, totalExp: 0n, net: 0n, monthCount: 0 });
        }
        const y = yMap.get(m.year);
        y.income += m.income;
        y.base += m.base;
        y.over += m.over;
        y.totalExp += m.totalExp;
        y.net += m.net;
        y.monthCount += 1;
      }
      items = [...yMap.values()]
        .sort((a, b) => a.year.localeCompare(b.year))
        .map(y => ({
          label: `${y.year}年`,
          sub: `${y.monthCount}个月 · 月均 ${yuan(y.net / BigInt(Math.max(1, y.monthCount)))}`,
          net: y.net,
          income: y.income,
          totalExp: y.totalExp,
          saveRate: y.income > 0n ? Math.round(Number(y.net * 10000n / y.income) / 100) : null,
          attr: `data-bal-year="${y.year}" title="点击查看 ${y.year} 年各月结余"`,
        }));
    } else {
      const filtered = balanceYear === 'all' ? months : months.filter(m => m.year === balanceYear);
      items = filtered.map(m => ({
        label: balanceYear === 'all' ? m.key : `${m.monthNum}月`,
        sub: m.isCurrent ? `本月截至今日` : `收入 ${yuan(m.income)} · 支出 ${yuan(m.totalExp)}`,
        net: m.net,
        income: m.income,
        totalExp: m.totalExp,
        saveRate: m.saveRate,
        attr: `data-bal-start="${dayId(m.start)}" data-bal-end="${dayId(m.effEnd)}" title="点击查看 ${m.key} 明细与图表"`,
      }));
    }

    const totalNet = items.reduce((acc, it) => acc + it.net, 0n);
    const totalInc = items.reduce((acc, it) => acc + it.income, 0n);
    const avgNet = totalNet / BigInt(Math.max(1, items.length));
    const totalRate = totalInc > 0n ? Math.round(Number(totalNet * 10000n / totalInc) / 100) : null;
    const scopeText = balanceMode === 'year'
      ? `共 ${items.length} 年`
      : (balanceYear === 'all' ? `共 ${items.length} 个月` : `${balanceYear}年 · ${items.length}个月`);
    if (metaEl) {
      metaEl.textContent = `${scopeText} · 累计结余 ${yuan(totalNet)} · ${balanceMode === 'year' ? '年均' : '月均'} ${yuan(avgNet)}${totalRate !== null ? ` · 结余率 ${totalRate}%` : ''}`;
    }

    const showChart = items.length > 0 && Boolean(window.echarts);
    chartEl.hidden = !showChart;
    if (showChart) {
      if (!balanceChart) {
        balanceChart = echarts.init(chartEl);
        balanceObserver = new ResizeObserver(() => {
          if (chartEl.clientWidth > 0) balanceChart.resize();
        });
        balanceObserver.observe(chartEl);
      }
      balanceChart.setOption({
        animation: false,
        grid: { left: 16, right: 16, top: 26, bottom: 24, containLabel: true },
        tooltip: {
          trigger: 'axis', axisPointer: { type: 'shadow' }, confine: true,
          formatter(params) {
            const p = params[0];
            if (!p?.data) return '';
            const d = p.data;
            return [
              d.label,
              `结余　<strong>${d.netText}</strong>`,
              `收入　${d.incText}`,
              `总支出　${d.expText}`,
              d.rateText ? `结余率　${d.rateText}` : '',
            ].filter(Boolean).join('<br>');
          },
        },
        xAxis: {
          type: 'category',
          data: items.map(it => it.label),
          axisLabel: { color: '#5b6e81', fontSize: 12 },
          axisLine: { lineStyle: { color: '#dfe7ef' } },
        },
        yAxis: {
          type: 'value',
          axisLabel: { color: '#6b7e91', fontSize: 11, formatter: v => compactFormatter.format(v) },
          splitLine: { lineStyle: { color: '#edf1f5' } },
        },
        series: [{
          type: 'bar',
          barMaxWidth: 38,
          label: {
            show: items.length <= 12,
            position: 'top',
            fontSize: 11,
            color: '#465d73',
            formatter: p => p.data?.shortText || '',
          },
          data: items.map(it => {
            const val = Number(it.net) / 100;
            const pos = it.net >= 0n;
            return {
              value: val,
              label: it.label,
              netText: yuan(it.net),
              incText: yuan(it.income),
              expText: yuan(it.totalExp),
              rateText: it.saveRate !== null ? `${it.saveRate}%` : '',
              shortText: (pos ? '+' : '') + compactFormatter.format(val),
              itemStyle: {
                color: pos ? '#087e73' : '#d93f45',
                borderRadius: pos ? [5, 5, 0, 0] : [0, 0, 5, 5],
              },
              label: { position: pos ? 'top' : 'bottom', color: pos ? '#087e73' : '#c23b2b' },
            };
          }),
        }],
      }, { notMerge: true });
      balanceChart.resize();
    }

    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    gridEl.innerHTML = [...items].reverse().map(it => {
      const cls = it.net >= 0n ? 'finance-net-pos' : 'finance-net-neg';
      return `<button type="button" class="finance-bal-tile" ${it.attr}>
        <span class="finance-bal-head">
          <strong>${esc(it.label)}</strong>
          ${it.saveRate !== null ? `<small class="finance-bal-rate">${it.saveRate}%</small>` : ''}
        </span>
        <b class="finance-bal-val ${cls}">${esc(yuan(it.net))}</b>
        <small class="finance-bal-sub">${esc(it.sub)}</small>
      </button>`;
    }).join('');
  }

  let summaryMode = 'month';
  let summaryLimit = 6;

  function periodBoundsForSummary(day, mode) {
    if (mode === 'week') {
      const start = day - ((new Date(day * DAY).getUTCDay() + 6) % 7);
      return { key: dayId(start), start, end: start + 6 };
    }
    const d = new Date(day * DAY);
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth();
    const start = Date.UTC(y, m, 1) / DAY;
    const end = Date.UTC(y, m, daysInUtcMonth(y, m)) / DAY;
    return { key: `${y}-${String(m + 1).padStart(2, '0')}`, start, end };
  }

  function renderSummary() {
    const listEl = el('financeSummaryList');
    const countEl = el('financeSummaryCount');
    const hiEl = el('financeSummaryHighlight');
    const moreBtn = el('financeSummaryMore');
    if (!listEl) return;

    for (const btn of document.querySelectorAll('[data-finance-sum]')) {
      btn.setAttribute('aria-selected', String(btn.dataset.financeSum === summaryMode));
    }

    const now = today();
    const hasBudget = hasAnyBudget();
    const map = new Map();

    // 确保当前月/当前周始终出现（即使本月尚未记账，也能看到日常额定与结余）
    const curBounds = periodBoundsForSummary(now, summaryMode);
    if (daily.length || hasBudget) {
      map.set(curBounds.key, {
        ...curBounds,
        income: 0n,
        over: 0n,
        overDays: 0,
        recordDays: 0,
        maxOver: 0n,
        maxOverMatter: '',
      });
    }

    for (const row of daily) {
      const b = periodBoundsForSummary(row.day, summaryMode);
      if (!map.has(b.key)) {
        map.set(b.key, {
          ...b,
          income: 0n,
          over: 0n,
          overDays: 0,
          recordDays: 0,
          maxOver: 0n,
          maxOverMatter: '',
        });
      }
      const entry = map.get(b.key);
      const inc = row.columns[0]?.cents;
      const ov = row.columns[1]?.cents;
      if (inc !== null || ov !== null) entry.recordDays += 1;
      if (inc !== null) entry.income += inc;
      if (ov !== null && ov > 0n) {
        entry.over += ov;
        entry.overDays += 1;
        if (ov > entry.maxOver) {
          entry.maxOver = ov;
          entry.maxOverMatter = row.columns[1]?.matter || '';
        }
      }
    }

    const periods = [...map.values()].sort((a, b) => b.start - a.start);
    if (!periods.length) {
      countEl.textContent = '';
      hiEl.hidden = true;
      moreBtn.hidden = true;
      listEl.innerHTML = `<p class="finance-empty">${loading || '暂无收支记录，记录后将自动生成总结。'}</p>`;
      return;
    }

    const enriched = periods.map((p) => {
      const isCurrent = now >= p.start && now <= p.end;
      const effEnd = isCurrent ? now : p.end;
      const base = hasBudget ? baselineCentsForRange(p.start, effEnd) : 0n;
      const totalExp = base + p.over;
      const net = p.income - totalExp;
      const saveRate = p.income > 0n ? Math.round(Number(net * 10000n / p.income) / 100) : null;
      return { ...p, isCurrent, effEnd, base, totalExp, net, saveRate };
    });

    const unitLabel = summaryMode === 'month' ? '个月' : '周';
    countEl.textContent = `共 ${enriched.length} ${unitLabel}`;

    const latest = enriched[0];
    const prev = enriched[1] || null;
    const latestTitle = summaryMode === 'month'
      ? (latest.isCurrent ? `本月（${dayId(latest.start).slice(5)} 至今日）` : `${latest.key}`)
      : (latest.isCurrent ? `本周（${dayId(latest.start).slice(5)} 至今日）` : `${dayId(latest.start).slice(5)}–${dayId(latest.end).slice(5)}`);
    const parts = [
      `${latestTitle}：收入 ${yuan(latest.income)}`,
      hasBudget
        ? `总支出 ${yuan(latest.totalExp)}（日常额定 ${yuan(latest.base)} + 超支 ${yuan(latest.over)}）`
        : `超支 ${yuan(latest.over)}`,
      `结余 ${yuan(latest.net)}`,
    ];
    if (latest.overDays > 0) {
      const topNote = latest.maxOverMatter ? `「${latest.maxOverMatter.slice(0, 14)}」` : '';
      parts.push(`超支 ${latest.overDays} 天（单日最高 ${yuan(latest.maxOver)}${topNote}）`);
    } else {
      parts.push('期间无超支');
    }
    if (prev && prev.totalExp > 0n) {
      const diff = latest.totalExp - prev.totalExp;
      if (diff !== 0n) {
        parts.push(`较上${summaryMode === 'month' ? '月' : '周'}总支出${diff > 0n ? '增加 ' + yuan(diff) : '减少 ' + yuan(-diff)}`);
      }
    }
    hiEl.textContent = parts.join(' · ');
    hiEl.hidden = false;

    const shown = enriched.slice(0, summaryLimit);
    const remaining = enriched.length - shown.length;
    moreBtn.hidden = remaining <= 0;
    moreBtn.textContent = `展开更多（剩 ${remaining} ${unitLabel}）`;

    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    listEl.innerHTML = `<div class="finance-sum-table" role="table" aria-label="${summaryMode === 'month' ? '按月收支总结' : '按周收支总结'}">
      <div class="finance-sum-row finance-sum-head" role="row">
        <span role="columnheader">${summaryMode === 'month' ? '月份' : '周区间'}</span>
        <span role="columnheader">收入</span>
        <span role="columnheader">日常额定</span>
        <span role="columnheader">超支</span>
        <span role="columnheader">总支出</span>
        <span role="columnheader">结余</span>
      </div>
      ${shown.map((p) => {
        const label = summaryMode === 'month'
          ? p.key
          : `${dayId(p.start).slice(5)}–${dayId(p.end).slice(5)}`;
        const sub = p.isCurrent
          ? `截至今日 · ${p.effEnd - p.start + 1}/${p.end - p.start + 1}天`
          : (summaryMode === 'month' ? `${p.end - p.start + 1}天 · ${p.recordDays}天记账` : `${dayId(p.start).slice(0, 4)}年 · ${p.recordDays}天记账`);
        const overSub = p.overDays > 0
          ? `${p.overDays}天${p.maxOverMatter ? ' · ' + p.maxOverMatter.slice(0, 10) : ''}`
          : '无超支';
        const netCls = p.net >= 0n ? 'finance-net-pos' : 'finance-net-neg';
        const rateSub = p.saveRate !== null ? `结余率 ${p.saveRate}%` : '';
        return `<button type="button" class="finance-sum-row finance-sum-item" role="row" data-sum-start="${dayId(p.start)}" data-sum-end="${dayId(p.effEnd)}" title="点击查看该周期的图表与明细">
          <span class="finance-sum-period" role="cell"><strong>${esc(label)}</strong><small>${esc(sub)}</small></span>
          <span class="finance-sum-num" role="cell"><strong>${esc(yuan(p.income))}</strong></span>
          <span class="finance-sum-num" role="cell"><strong>${esc(hasBudget ? yuan(p.base) : '—')}</strong></span>
          <span class="finance-sum-num" role="cell"><strong>${esc(yuan(p.over))}</strong><small>${esc(overSub)}</small></span>
          <span class="finance-sum-num" role="cell"><strong>${esc(yuan(p.totalExp))}</strong></span>
          <span class="finance-sum-num" role="cell"><strong class="${netCls}">${esc(yuan(p.net))}</strong>${rateSub ? `<small>${esc(rateSub)}</small>` : ''}</span>
        </button>`;
      }).join('')}
    </div>`;
  }

  const categoryRules = [
    { name: '餐饮聚会', color: '#e07a5f', re: /餐|饭|吃|喝|奶茶|咖啡|火锅|烧烤|外卖|零食|水果|聚餐|请客|酒|夜宵|麦当劳|肯德基|食堂|甜品|面包/i },
    { name: '购物日用', color: '#3b82f6', re: /买|淘宝|京东|拼多多|衣服|鞋|裤|包|护肤|化妆|日用|超市|快递|网购|礼物|生活用品|纸|洗护/i },
    { name: '数码订阅', color: '#8b5cf6', re: /手机|电脑|耳机|键盘|鼠标|硬盘|充电|会员|订阅|软件|服务器|ai|gpt|claude|steam|游戏|充值|云|网费|话费/i },
    { name: '出行交通', color: '#0ea5e9', re: /车|地铁|公交|打车|滴滴|高铁|火车|机票|飞机|酒店|民宿|旅游|加油|停车|出行|门票/i },
    { name: '学习科研', color: '#087e73', re: /书|课|考试|报名|打印|论文|文献|文具|科研|实验|会议|差旅|资料|学费/i },
    { name: '医疗健康', color: '#ec4899', re: /药|医院|看病|体检|牙|健身|运动|球|游泳|理发|剪头|保健/i },
  ];

  const categoryColors = {
    '餐饮聚会': '#e07a5f',
    '购物日用': '#3b82f6',
    '数码订阅': '#8b5cf6',
    '出行交通': '#0ea5e9',
    '学习科研': '#087e73',
    '医疗健康': '#ec4899',
    '社交人情': '#f59e0b',
    '其他超支': '#94a3b8',
  };

  function colorForCategory(name) {
    if (categoryColors[name]) return categoryColors[name];
    let hash = 0;
    for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
    const palette = ['#6366f1', '#14b8a6', '#f97316', '#06b6d4', '#a855f7', '#84cc16'];
    return palette[hash % palette.length];
  }

  function classifyOverspending(matter) {
    const text = String(matter || '').trim();
    const tagMatch = /#([^\s#，,。；;]{1,10})/.exec(text);
    if (tagMatch) return { name: '#' + tagMatch[1], color: '#6366f1', byAi: false };
    if (text && aiCache.categories[text]) {
      const name = aiCache.categories[text];
      return { name, color: colorForCategory(name), byAi: true };
    }
    for (const rule of categoryRules) {
      if (rule.re.test(text)) return { name: rule.name, color: rule.color, byAi: false };
    }
    return { name: '其他超支', color: '#94a3b8', byAi: false };
  }

  function rangeInsightKey(range, overRows) {
    const total = overRows.reduce((acc, r) => acc + r.cents, 0n);
    return `${dayId(range.first)}_${dayId(range.last)}_${overRows.length}_${total}`;
  }

  async function runAiAnalysis() {
    const btn = el('financeAiClassifyBtn');
    const range = selectedRange();
    if (range.error) return;
    const rows = selectedRows(range);
    const overRows = rows.filter(r => r.columns[1]?.cents > 0n);
    if (!overRows.length) {
      App.toast('当前区间没有超支记录可分析', 'info');
      return;
    }
    if (!window.api?.ai?.chat) {
      App.toast('当前环境暂不支持 AI 调用', 'error');
      return;
    }
    try {
      const configured = window.api.ai.isConfigured ? await window.api.ai.isConfigured() : true;
      if (!configured) {
        App.toast('请先在「设置」中配置 AI 服务后再使用', 'error');
        return;
      }
    } catch {}

    if (btn) { btn.disabled = true; btn.textContent = 'AI 分析中…'; }
    try {
      const uniqueMatters = [...new Set(overRows.map(r => (r.columns[1].matter || '').trim()).filter(Boolean))].slice(0, 60);
      const totalOver = overRows.reduce((acc, r) => acc + r.columns[1].cents, 0n);
      const totalInc = rows.reduce((acc, r) => acc + (r.columns[0]?.cents ?? 0n), 0n);
      const baseCents = hasAnyBudget() ? baselineCentsForRange(range.first, range.last) : 0n;
      const sampleItems = [...overRows]
        .sort((a, b) => (b.columns[1].cents > a.columns[1].cents ? 1 : -1))
        .slice(0, 12)
        .map(r => `${r.date} ${yuan(r.columns[1].cents)} ${r.columns[1].matter || '未填事项'}`);

      const sysPrompt = '你是个人财务分析助手。请严格输出纯 JSON，不要包含 Markdown 代码块或多余解释。格式：{"categories":{"事项原文":"分类名"},"insight":"80到140字的简短中文复盘与一条具体省钱建议"}。分类名优先从以下8类中选择：餐饮聚会、购物日用、数码订阅、出行交通、学习科研、医疗健康、社交人情、其他超支；只有完全不合适时才用2-4字自定义中文分类。';
      const userPrompt = [
        `统计区间：${dayId(range.first)} 至 ${dayId(range.last)}`,
        `收入合计：${yuan(totalInc)}；日常额定：${yuan(baseCents)}；超支合计：${yuan(totalOver)}（共 ${overRows.length} 天）`,
        `主要超支记录：\n${sampleItems.join('\n')}`,
        `需要归类的全部事项原文：\n${JSON.stringify(uniqueMatters)}`,
      ].join('\n\n');

      const res = await window.api.ai.chat([
        { role: 'system', content: sysPrompt },
        { role: 'user', content: userPrompt },
      ], { maxTokens: 900 });
      if (!res?.ok) throw new Error(res?.error || 'AI 请求失败');

      const raw = String(res.content || '').trim();
      const jsonMatch = /\{[\s\S]*\}/.exec(raw);
      if (!jsonMatch) throw new Error('AI 返回格式无法解析');
      const parsed = JSON.parse(jsonMatch[0]);

      if (parsed.categories && typeof parsed.categories === 'object') {
        for (const [k, v] of Object.entries(parsed.categories)) {
          const key = String(k || '').trim();
          const val = String(v || '').trim().slice(0, 10);
          if (key && val) aiCache.categories[key] = val;
        }
      }
      if (parsed.insight) {
        const key = rangeInsightKey(range, overRows.map(r => ({ cents: r.columns[1].cents })));
        aiCache.insights[key] = { text: String(parsed.insight).trim(), at: Date.now() };
      }
      saveAiCache();
      renderBreakdown(rows, range);
      App.toast('AI 归类与复盘已完成', 'ok');
    } catch (error) {
      App.toast('AI 分析失败：' + (error?.message || error), 'error');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '✨ AI 归类与点评'; }
    }
  }

  function renderBreakdown(rows, range) {
    const card = el('financeBreakdownCard');
    const catEl = el('financeCategoryList');
    const topEl = el('financeTopOverList');
    if (!card || !catEl || !topEl) return;
    if (range.error) { card.hidden = true; return; }

    const overRows = rows
      .filter(r => r.columns[1]?.cents > 0n)
      .map(r => ({
        id: r.id || r.date,
        date: r.date,
        cents: r.columns[1].cents,
        matter: r.columns[1].matter || '',
      }));

    if (!overRows.length) {
      card.hidden = true;
      return;
    }

    const totalOver = overRows.reduce((acc, r) => acc + r.cents, 0n);
    const catMap = new Map();
    let aiMatched = 0;
    for (const r of overRows) {
      const cat = classifyOverspending(r.matter);
      if (cat.byAi) aiMatched += 1;
      if (!catMap.has(cat.name)) catMap.set(cat.name, { ...cat, cents: 0n, count: 0 });
      const item = catMap.get(cat.name);
      item.cents += r.cents;
      item.count += 1;
    }
    const modeHint = el('financeCatModeHint');
    if (modeHint) {
      modeHint.textContent = aiMatched > 0 ? `已启用 AI 归类（${aiMatched}/${overRows.length} 笔）` : '关键词归类 · 支持 #标签';
    }
    const insightBox = el('financeAiInsight');
    if (insightBox) {
      const cached = aiCache.insights[rangeInsightKey(range, overRows)];
      if (cached?.text) {
        const escTxt = String(cached.text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
        insightBox.innerHTML = `<strong>✨ AI 消费复盘：</strong>${escTxt}`;
        insightBox.hidden = false;
      } else {
        insightBox.hidden = true;
      }
    }
    const cats = [...catMap.values()].sort((a, b) => (b.cents > a.cents ? 1 : b.cents < a.cents ? -1 : 0));
    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    catEl.innerHTML = `<div class="finance-cat-list">${cats.map(cat => {
      const pct = totalOver > 0n ? Math.max(1, Math.round(Number(cat.cents * 100n / totalOver))) : 0;
      return `<div class="finance-cat-item">
        <div class="finance-cat-head">
          <span class="finance-cat-name"><i style="background:${cat.color}"></i>${esc(cat.name)}<small>${cat.count}笔</small></span>
          <span class="finance-cat-val"><strong>${esc(yuan(cat.cents))}</strong><small>${pct}%</small></span>
        </div>
        <div class="finance-cat-track"><span style="width:${pct}%;background:${cat.color}"></span></div>
      </div>`;
    }).join('')}</div>`;

    const top5 = [...overRows].sort((a, b) => (b.cents > a.cents ? 1 : b.cents < a.cents ? -1 : 0)).slice(0, 5);
    topEl.innerHTML = `<div class="finance-top-list">${top5.map((r, i) => {
      const pct = totalOver > 0n ? Math.round(Number(r.cents * 100n / totalOver)) : 0;
      const cat = classifyOverspending(r.matter);
      return `<button type="button" class="finance-top-item" data-edit-id="${esc(r.id)}">
        <span class="finance-top-rank ${i === 0 ? 'is-first' : ''}">${i + 1}</span>
        <span class="finance-top-main">
          <strong>${esc(r.matter || '未填事项')}</strong>
          <small>${esc(r.date)} · ${esc(cat.name)}</small>
        </span>
        <span class="finance-top-amt">
          <strong>${esc(yuan(r.cents))}</strong>
          <small>占 ${pct}%</small>
        </span>
      </button>`;
    }).join('')}</div>`;

    card.hidden = false;
  }

  function renderDaily(rows) {
    el('financeRecordCount').textContent = rows.length ? `${rows.length} 天有记录` : '';
    const available = rows.length - shownRecords;
    el('financeMore').hidden = available <= 0;
    el('financeMore').textContent = `显示更多（剩 ${Math.max(0, available)} 天）`;
    renderTable(el('financeDailyList'), rows.slice(-shownRecords).reverse(), loading || '所选日期内暂无记录。');
  }

  function drawChart(buckets, range, error) {
    const canvas = el('financeChart');
    const empty = el('financeChartEmpty');
    const show = buckets.length > 0 && Boolean(window.echarts);
    canvas.hidden = !show;
    empty.hidden = show;
    if (!show) {
      chart?.clear();
      empty.textContent = error || loading || (window.echarts ? '所选日期内暂无金额记录。' : '柱状图暂时无法加载。');
      return;
    }
    if (!chart) {
      chart = echarts.init(canvas);
      canvasObserver = new ResizeObserver(() => {
        if (canvas.clientWidth > 0) chart.resize();
      });
      canvasObserver.observe(canvas);
    }
    const span = range.last - range.first + 1;
    const isMonthSpan = settings.span === 'month';
    const hasBudget = hasAnyBudget();
    const allowZoom = !isMonthSpan && span > 40;
    const axis = (value) => {
      const date = dayId(Math.round(value / DAY));
      return span > 365 ? date.slice(0, 7) : date.slice(5);
    };
    const xData = buckets.map(({ start, end }) => ({
      time: (start + end) * DAY / 2,
      cat: dayId(start).slice(0, 7),
      label: isMonthSpan
        ? `${dayId(start).slice(0, 7)}（${dayId(start).slice(5)} 至 ${dayId(end).slice(5)}）`
        : (start === end ? dayId(start) : dayId(start) + ' 至 ' + dayId(end)),
      baselineCents: hasBudget ? baselineCentsForRange(start, end) : 0n,
    }));

    const buildPoint = (i, centsVal) => {
      const num = centsVal === null ? null : Number(centsVal) / 100;
      const baseCents = xData[i].baselineCents;
      const incCents = buckets[i].values[0] ?? 0n;
      const overCents = buckets[i].values[1] ?? 0n;
      const expCents = baseCents + overCents;
      return {
        value: isMonthSpan ? num : [xData[i].time, num],
        label: xData[i].label,
        amount: yuan(centsVal),
        hasBudget,
        expText: yuan(expCents),
        netText: yuan(incCents - expCents),
      };
    };

    const series = [];
    series.push({
      type: 'bar', name: '收入', barMaxWidth: 32, barMinHeight: 2, barGap: '18%',
      itemStyle: { color: '#087e73', borderRadius: [4, 4, 0, 0] },
      data: buckets.map((bucket, i) => buildPoint(i, bucket.values[0])),
    });
    if (hasBudget) {
      series.push({
        type: 'bar', name: '日常额定', stack: 'expense', barMaxWidth: 32, barMinHeight: 2,
        itemStyle: { color: '#94a3b8', borderRadius: [0, 0, 0, 0] },
        data: buckets.map((bucket, i) => {
          const pt = buildPoint(i, xData[i].baselineCents);
          if (!(bucket.values[1] > 0n)) pt.itemStyle = { borderRadius: [4, 4, 0, 0] };
          return pt;
        }),
      });
      series.push({
        type: 'bar', name: '超支', stack: 'expense', barMaxWidth: 32,
        itemStyle: { color: '#c25f2f', borderRadius: [4, 4, 0, 0] },
        data: buckets.map((bucket, i) => buildPoint(i, bucket.values[1] > 0n ? bucket.values[1] : null)),
      });
    } else {
      series.push({
        type: 'bar', name: '超支', barMaxWidth: 32, barMinHeight: 2, barGap: '18%',
        itemStyle: { color: '#c25f2f', borderRadius: [4, 4, 0, 0] },
        data: buckets.map((bucket, i) => buildPoint(i, bucket.values[1])),
      });
    }

    chart.setOption({
      useUTC: true,
      animation: false,
      grid: { left: 20, right: 24, top: 44, bottom: allowZoom ? 53 : 22, containLabel: true },
      legend: { top: 4, right: 16, icon: 'roundRect', itemWidth: 12, itemHeight: 7, itemGap: 14, textStyle: { color: '#465d73', fontSize: 12 } },
      tooltip: {
        trigger: 'axis', axisPointer: { type: 'shadow' }, confine: true,
        formatter(params) {
          const valid = params.filter(item => {
            if (!item.data) return false;
            const v = Array.isArray(item.data.value) ? item.data.value[1] : item.data.value;
            return v !== null && v !== undefined;
          });
          if (!valid.length) return '';
          const lines = [
            valid[0].data.label,
            ...valid.map(item => item.marker + item.seriesName + '　' + item.data.amount),
          ];
          if (valid[0].data.hasBudget) {
            lines.push('当期总支出　' + valid[0].data.expText);
            lines.push('当期结余　' + valid[0].data.netText);
          }
          return lines.join('<br>');
        },
      },
      xAxis: isMonthSpan
        ? {
            type: 'category',
            data: xData.map(item => item.cat),
            axisLabel: { color: '#5b6e81' },
            axisLine: { lineStyle: { color: '#dfe7ef' } },
          }
        : {
            type: 'time', min: (range.first - 0.5) * DAY, max: (range.last + 0.5) * DAY,
            minInterval: DAY, axisLabel: { color: '#5b6e81', hideOverlap: true, formatter: axis },
            axisLine: { lineStyle: { color: '#dfe7ef' } },
          },
      yAxis: {
        type: 'value',
        name: '元',
        nameTextStyle: { color: '#7b8fa3', fontSize: 11 },
        min: 0,
        minInterval: 0.01,
        axisLabel: { color: '#6b7e91', fontSize: 11, formatter: value => compactFormatter.format(value) },
        splitLine: { lineStyle: { color: '#edf1f5' } },
      },
      dataZoom: allowZoom ? [
        { type: 'slider', bottom: 8, height: 19, filterMode: 'none', showDetail: false, brushSelect: false },
        { type: 'inside', filterMode: 'none', zoomOnMouseWheel: 'ctrl', moveOnMouseWheel: false },
      ] : [],
      series,
    }, { notMerge: true });
    chart.resize();
  }

  // Extra expenses carry forward independently of the selected chart range.
  function extraBudget(rows, now) {
    const start = '2026-11-01';
    const limit = 40000n;
    const month = id => Number(id.slice(0,4))*12 + Number(id.slice(5,7))-1;
    const current = month(dayId(now));
    const issued = BigInt(Math.max(0,current-month(start)+1))*limit;
    let spent = 0n;
    for (const row of rows) {
      if (row.date >= start && row.day <= now) spent += row.columns[1].cents ?? 0n;
    }
    const balance = issued-spent;
    const debt = balance < 0n ? -balance : 0n;
    const full = Number(debt/limit);
    const partial = debt%limit;
    const label = offset => {
      const m = current+offset;
      return Math.floor(m/12)+'年'+(m%12+1)+'月';
    };
    return {issued,spent,balance,debt,full,partial,label,limit};
  }

  function renderExtraBudget() {
    let card = el('financeExtraBudget');
    if (!card) {
      card = document.createElement('section');
      card.className = 'finance-card';
      card.id = 'financeExtraBudget';
      card.setAttribute('aria-label','额外消费预算');
      el('financeStatus').after(card);
    }
    card.hidden = Boolean(loading);
    if (loading) return;
    const {issued,spent,balance,debt,full,partial,label,limit} = extraBudget(daily,today());
    const tiles = [];
    function tile(period, text, color, bg) {
      tiles.push('<div style="flex:1 1 150px;padding:9px 12px;border-radius:9px;background:'+bg+'"><span>'+period+'</span><strong style="display:block;color:'+color+';margin-top:3px;font-size:15px">'+text+'</strong></div>');
    }
    if (full > 4) tile(label(1)+' 至 '+label(full),'连续 '+full+' 个月额度用完','#984416','#fff3e9');
    else for(let i=1;i<=full;i++) tile(label(i),'已用完 '+yuan(limit),'#984416','#fff3e9');
    if (debt || balance === 0n) tile(label(full+1)+(partial?' · 已用 '+yuan(partial):''),'可用 '+yuan(limit-partial),'#066f64','#eaf8f4');
    const headline = debt ? '已透支 '+yuan(debt) : '当前可用 '+yuan(balance);
    const detail = debt ? '已提前使用未来 '+(full+Number(partial>0n))+' 个月的额度' : '未用完的额度自动转入下月';
    card.innerHTML = `
      <div style="display:flex;gap:8px 20px;align-items:baseline;flex-wrap:wrap;color:#52687c;font-size:13px">
        <strong style="font-size:16px;color:#233a50">额外消费预算</strong>
        <span>每月 ¥400 · 自 2026 年 11 月起跨月结转</span>
        <span style="margin-left:auto">累计额度 ${yuan(issued)}　已用 ${yuan(spent)}</span>
      </div>
      <div style="display:flex;align-items:baseline;gap:6px 16px;flex-wrap:wrap;margin-top:10px">
        <strong style="font-size:22px;color:${debt?'#ab4818':'#067568'}">${headline}</strong>
        <span style="font-size:13px;color:#445c72">${detail}</span>
      </div>
      ${tiles.length ? '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;color:#52687c;font-size:12px">'+tiles.join('')+'</div>' : ''}
      <div style="margin-top:8px;font-size:12px;color:#61758a">截至 ${dayId(today())} · 仅统计额外支出，不受图表日期筛选影响。${tiles.length?'以上预测假设不再新增额外消费。':''}</div>`;
  }


  function draw() {
    renderExtraBudget();
    const range = selectedRange();
    const rows = range.error ? [] : selectedRows(range);
    const { buckets, totals } = makeBuckets(rows, range);
    el('financeStatus').textContent = range.error || '';
    el('financeIncomeTotal').textContent = yuan(totals[0]);
    el('financeOverspendingTotal').textContent = yuan(totals[1]);

    const hasBudget = !range.error && hasAnyBudget();
    const titleEl = el('financeChartTitle');
    if (titleEl) titleEl.textContent = hasBudget ? '收入与总支出（含日常额定）' : '收入与超支';
    el('financeBaselineTotalWrap').hidden = !hasBudget;
    el('financeExpenseTotalWrap').hidden = !hasBudget;
    el('financeNetTotalWrap').hidden = !hasBudget;
    if (hasBudget) {
      const baseCents = baselineCentsForRange(range.first, range.last);
      const incomeCents = totals[0] ?? 0n;
      const overCents = totals[1] ?? 0n;
      const expCents = baseCents + overCents;
      const netCents = incomeCents - expCents;
      el('financeBaselineTotal').textContent = yuan(baseCents);
      el('financeExpenseTotal').textContent = yuan(expCents);
      const netEl = el('financeNetTotal');
      netEl.textContent = yuan(netCents);
      netEl.className = netCents >= 0n ? 'finance-net-pos' : 'finance-net-neg';
    }

    el('financePaceBar')?.remove();
    drawChart(buckets, range, range.error);
    renderBalanceSection();
    renderSummary();
    renderBreakdown(rows, range);
    renderDaily(rows);
  }

  async function render() {
    mount();
    if (window.__BROWSER_PREVIEW__ && !window.api.workbenchSync) {
      loading = '请在桌面版查看手机已同步的收支。';
      draw();
      return;
    }
    const id = ++loadId;
    if (loading) draw();
    try {
      const [dailyRows, monthlyRows] = await Promise.all([
        window.api.store.list('dailyFinances'),
        window.api.store.list('monthlyFinances'),
      ]);
      if (id !== loadId) return;
      rawDaily = new Map(dailyRows.filter(row => row && typeof row.date === 'string')
        .map(row => [typeof row.id === 'string' ? row.id : row.date, row]));
      daily = normalize(dailyRows, false);
      const monthly = normalize(monthlyRows, true).reverse();
      el('financeArchive').hidden = monthly.length === 0;
      el('financeArchiveCount').textContent = `${monthly.length} 个月`;
      renderTable(el('financeMonthlyList'), monthly, '', true);
      loading = '';
      updatePreset();
      writeControls();
      if (document.getElementById('page-financeRecords').classList.contains('active')) draw();
    } catch {
      if (id !== loadId) return;
      loading = '暂时无法读取收支记录，请重新打开本页。';
      draw();
    }
  }

  window.FinanceRecords = { render };
})();
