'use strict';

/**
 * 论文阅读助手（原生页面）
 *
 * 数据仍来自本地 Python 服务（engine.py 负责检索、AI 总结与筛选），
 * 但界面完全在主程序内渲染：不再有 iframe、不再有第二套侧栏。
 * 所有接口调用经主进程转发，渲染层不直接访问 127.0.0.1，令牌也不下发。
 */
const Reader = {
  bound: false,
  loaded: false,
  state: { batches: [], selections: [], job: { running: false } },
  checked: new Set(),
  opened: new Set(),
  viewKind: 'recommendation',
  viewId: null,
  prefs: {},
  jobTimer: null,
  idleTimer: null,
  lastResult: null,

  /* ------------------------------------------------------------ 基础工具 */
  esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  },

  date(value) { return String(value || '').slice(0, 10); },
  time(value) { return String(value || '').slice(11, 16); },

  toast(message, type) {
    if (window.App && App.toast) App.toast(message, type || 'info');
  },

  async getState() {
    if (!window.api || !window.api.reader || !window.api.reader.state) {
      throw new Error('当前环境未连接本地服务');
    }
    const res = await window.api.reader.state();
    if (!res || !res.ok) throw new Error((res && res.error) || '无法连接本地服务');
    return res.data;
  },

  async post(apiPath, body) {
    const res = await window.api.reader.post(apiPath, body || {});
    if (!res || !res.ok) throw new Error((res && res.error) || '操作未完成');
    return res.data;
  },

  /* -------------------------------------------------------------- 弹窗 */
  openDialog(id) {
    const dialog = document.getElementById(id);
    if (dialog && !dialog.open) dialog.showModal();
  },

  closeDialogs() {
    document.querySelectorAll('.rd-dialog[open]').forEach((d) => d.close());
  },

  /* ------------------------------------------------------------ 生命周期 */
  render() {
    this.bind();
    if (!this.loaded) this.showLoading();
    return this.refresh().catch((error) => this.showError(error));
  },

  showLoading() {
    const cards = document.getElementById('readerCards');
    if (!cards || cards.children.length) return;
    cards.innerHTML = '<div class="rd-empty"><div class="rd-empty-mark">…</div>'
      + '<h4>正在启动本地服务</h4>'
      + '<p>首次打开需要几秒钟拉起检索服务，之后会直接读取已保存的记录。</p></div>';
    document.getElementById('readerSummary').textContent = '正在连接本地服务…';
    document.getElementById('readerRecommend').disabled = true;
  },

  bind() {
    if (this.bound) return;
    if (!document.getElementById('readerCards')) return;
    this.bound = true;
    const $ = (id) => document.getElementById(id);

    $('readerRecommend').addEventListener('click', () => this.recommend());
    $('readerEnrich').addEventListener('click', () => this.enrich());
    $('readerExport').addEventListener('click', () => {
      if (this.current()) this.openDialog('readerExportDialog');
    });
    $('readerCheckAll').addEventListener('click', () => {
      this.checked = new Set(this.state.batches.map((b) => b.id));
      this.renderHistory(); this.renderMetrics();
    });
    $('readerClearAll').addEventListener('click', () => {
      this.checked.clear(); this.renderHistory(); this.renderMetrics();
    });
    $('readerBatchTab').addEventListener('click', () => {
      this.viewKind = 'recommendation';
      this.viewId = this.lastOf(this.state.batches);
      this.renderAll();
    });
    $('readerSelectionTab').addEventListener('click', () => {
      this.viewKind = 'selection';
      this.viewId = this.lastOf(this.state.selections);
      this.renderAll();
    });
    $('readerMinus').addEventListener('click', () => {
      const el = $('readerPickCount');
      el.value = Math.max(1, Number(el.value) - 1);
    });
    $('readerPlus').addEventListener('click', () => {
      const el = $('readerPickCount');
      el.value = Math.min(10, Number(el.value) + 1);
    });
    $('readerMethod').addEventListener('change', () => this.updateMethod());
    $('readerShortlist').addEventListener('click', () => this.shortlist());
    $('readerOpenFolder').addEventListener('click', () => this.action('/api/open-records'));
    $('readerSearch').addEventListener('input', () => this.renderHistory());

    $('readerPrefsBtn').addEventListener('click', () => this.openPreferences());
    $('readerSettingsBtn').addEventListener('click', () => {
      this.fillSettings();
      this.openDialog('readerSettingsDialog');
    });
    $('readerZoneBtn').addEventListener('click', () => this.openZone());
    $('rdSaveSettings').addEventListener('click', () => this.saveSettings());
    $('rdImportZones').addEventListener('click', () => this.importZones());
    $('rdOpenZoneSite').addEventListener('click', () => {
      if (window.api && window.api.shell) window.api.shell.openExternal('https://www.fenqubiao.com/');
    });

    $('rdApplyPrefs').addEventListener('click', () => this.applyPreferences());
    $('rdSaveProfile').addEventListener('click', () => this.saveProfile());
    $('rdProfileSelect').addEventListener('change', () => this.applyProfilePreset());
    $('rdCopyList').addEventListener('click', () => this.copyList());
    document.querySelectorAll('[data-export]').forEach((btn) => {
      btn.addEventListener('click', () => this.download(btn.dataset.export));
    });
    document.querySelectorAll('[data-pref-tab]').forEach((btn) => {
      btn.addEventListener('click', () => this.setPrefTab(btn.dataset.prefTab));
    });
    ['rdPrefPhotoCount', 'rdPrefElectroCount', 'rdPrefMethanolCount'].forEach((id) => {
      $(id).addEventListener('input', () => this.updateTotal());
    });

    document.querySelectorAll('[data-rd-close]').forEach((btn) => {
      btn.addEventListener('click', () => this.closeDialogs());
    });
    document.querySelectorAll('.rd-dialog').forEach((dialog) => {
      dialog.addEventListener('click', (event) => {
        if (event.target === dialog) dialog.close();
      });
    });

    // 卡片里的 DOI 链接交给系统浏览器，避免渲染层被导航走
    $('readerCards').addEventListener('click', (event) => {
      const use = event.target.closest('[data-record-paper]');
      if (use) {
        const paper = this.current()?.papers[Number(use.dataset.recordPaper)];
        if (paper) void ResearchQuick.open(paper).catch(error => App.toast(error.message, 'error'));
        return;
      }
      const link = event.target.closest('a[data-ext]');
      if (!link) return;
      event.preventDefault();
      if (window.api && window.api.shell) window.api.shell.openExternal(link.getAttribute('href'));
    });

    this.startIdleRefresh();
  },

  startIdleRefresh() {
    if (this.idleTimer) return;
    this.idleTimer = setInterval(() => {
      if (this.isActive() && !this.state.job.running) this.refresh().catch(() => {});
    }, 25000);
  },

  isActive() {
    const page = document.getElementById('page-reader');
    return !!page && page.classList.contains('active');
  },

  lastOf(list) {
    return list && list.length ? list[list.length - 1].id : null;
  },

  /* ---------------------------------------------------------------- 数据 */
  async refresh() {
    this.state = await this.getState();

    if (!this.loaded) {
      const settings = this.state.settings || {};
      document.getElementById('readerPickCount').value = settings.count || 2;
      document.getElementById('readerMethod').value = settings.method || 'AI 比较筛选';
      document.getElementById('rdAutoBrief').checked = settings.auto_brief !== false;
      this.viewId = this.lastOf(this.state.batches);
      if (this.viewId) this.checked.add(this.viewId);
      this.prefs = this.state.preferences || {};
      this.loaded = true;
      this.updateBackend();
      this.updateMethod();
    }

    this.syncSummary();

    const job = this.state.job || {};
    if (!job.running && job.result) {
      const key = job.result.event_id || job.result.id;
      if (key && key !== this.lastResult) {
        this.lastResult = key;
        this.viewKind = job.result.kind || 'recommendation';
        this.viewId = job.result.id;
        if (this.viewKind === 'recommendation' && this.viewId) this.checked.add(this.viewId);
        this.toast(job.result.notice || '结果已自动保存。');
      }
    }

    this.renderAll();
    this.schedulePolling();
  },

  schedulePolling() {
    const running = !!(this.state.job && this.state.job.running);
    if (running && !this.jobTimer) {
      this.jobTimer = setInterval(() => {
        this.refresh().catch((error) => this.toast(error.message, 'error'));
      }, 1200);
    } else if (!running && this.jobTimer) {
      clearInterval(this.jobTimer);
      this.jobTimer = null;
    }
  },

  async action(apiPath, body) {
    try {
      await this.post(apiPath, body);
      await this.refresh();
      return true;
    } catch (error) {
      this.toast(error.message, 'error');
      return false;
    }
  },

  /* -------------------------------------------------------------- 渲染 */
  renderAll() {
    this.renderHistory();
    this.renderMetrics();
    this.renderCards();
    this.renderJob();
    const running = !!(this.state.job && this.state.job.running);
    document.getElementById('readerRecommend').disabled = running;
  },

  renderJob() {
    const banner = document.getElementById('readerJob');
    const job = this.state.job || {};
    const running = !!job.running;
    banner.classList.toggle('hidden', !running && !job.error);
    if (running) {
      banner.className = 'rd-job';
      banner.innerHTML = '<span class="spinner"></span>' + this.esc(job.message || '处理中…');
    } else if (job.error) {
      banner.className = 'rd-job error';
      banner.textContent = job.error;
    }
  },

  renderHistory() {
    const list = document.getElementById('readerHistory');
    const query = document.getElementById('readerSearch').value.trim().toLowerCase();
    const batches = [...this.state.batches].reverse().filter((b) => {
      if (!query) return true;
      const hay = [b.date, ...b.papers.flatMap((p) => [p.title, p.title_zh || '', p.journal, p.doi])]
        .join(' ').toLowerCase();
      return hay.includes(query);
    });

    if (!batches.length) {
      list.innerHTML = query
        ? '<div class="rd-history-empty">没有匹配的历史记录。</div>'
        : '<div class="rd-history-empty">还没有推荐记录。<br>获取第一组论文后会自动保存在这里。</div>';
      return;
    }

    const groups = new Map();
    batches.forEach((b) => {
      const day = this.date(b.date);
      if (!groups.has(day)) groups.set(day, []);
      groups.get(day).push(b);
    });

    let html = '';
    groups.forEach((items, day) => {
      const allChecked = items.every((b) => this.checked.has(b.id));
      html += `<label class="rd-day"><input type="checkbox" data-day="${this.esc(day)}" ${allChecked ? 'checked' : ''}>${this.esc(day)}</label>`;
      items.forEach((b) => {
        const active = this.viewKind === 'recommendation' && this.viewId === b.id;
        html += `<div class="rd-row${active ? ' active' : ''}">`
          + `<input type="checkbox" data-batch="${this.esc(b.id)}" ${this.checked.has(b.id) ? 'checked' : ''} aria-label="选择 ${this.esc(day)} ${this.esc(this.time(b.date))} 批次">`
          + `<button class="rd-row-open" data-open="${this.esc(b.id)}" type="button">`
          + `<strong>${this.esc(this.time(b.date))} 的推荐</strong><span>${b.papers.length} 篇论文 · 已保存</span>`
          + '</button></div>';
      });
    });
    list.innerHTML = html;

    list.querySelectorAll('[data-batch]').forEach((box) => {
      box.addEventListener('change', () => {
        const id = box.dataset.batch;
        if (box.checked) this.checked.add(id); else this.checked.delete(id);
        this.renderHistory();
        this.renderMetrics();
      });
    });
    list.querySelectorAll('[data-day]').forEach((box) => {
      box.addEventListener('change', () => {
        this.state.batches
          .filter((b) => this.date(b.date) === box.dataset.day)
          .forEach((b) => { if (box.checked) this.checked.add(b.id); else this.checked.delete(b.id); });
        this.renderHistory();
        this.renderMetrics();
      });
    });
    list.querySelectorAll('[data-open]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.viewKind = 'recommendation';
        this.viewId = btn.dataset.open;
        this.renderAll();
      });
    });
  },

  selectedBatches() {
    return this.state.batches.filter((b) => this.checked.has(b.id));
  },

  renderMetrics() {
    const batches = this.selectedBatches();
    const dois = new Set(batches.flatMap((b) => b.papers.map((p) => String(p.doi || '').toLowerCase())));
    document.getElementById('readerChosenDays').textContent = new Set(batches.map((b) => this.date(b.date))).size;
    document.getElementById('readerCandidateCount').textContent = dois.size;
    const running = !!(this.state.job && this.state.job.running);
    document.getElementById('readerShortlist').disabled = running || dois.size === 0;
  },

  current() {
    const list = this.viewKind === 'selection' ? this.state.selections : this.state.batches;
    return (list || []).find((b) => b.id === this.viewId) || null;
  },

  reason(paper) {
    if (paper.match_reasons && paper.match_reasons.length) {
      return `与${paper.topic}主题匹配；` + paper.match_reasons.join('；') + '。';
    }
    return `与${paper.topic}主题匹配；${paper.year}年发表；`
      + (paper.abstract ? '有可获取摘要，便于进一步判断设计思路。' : '摘要缺失，具体内容需通过原文核查。');
  },

  zoneText(paper) {
    const z = paper.zone;
    if (!z) return '中科院分区待核实';
    return `${z.edition_year}版 · ${z.category} · ${z.zone}区 · 来源：${z.source}`;
  },

  briefHtml(paper) {
    let html = '';
    if (paper.title_zh) {
      html += `<div class="rd-title-zh">${this.esc(paper.title_zh)}</div>`
        + '<div class="rd-brief"><strong>AI 简短总结</strong>'
        + `<p>${this.esc(paper.summary_zh)}</p>`
        + `<div class="rd-basis">依据：${this.esc(paper.ai_basis)} · 未阅读全文</div></div>`;
    } else {
      html += '<p class="rd-pending">中文标题与 AI 总结尚未生成，可点「补充 AI 摘要」。</p>';
    }
    if (paper.abstract) {
      const open = this.opened.has(paper.doi) ? ' open' : '';
      html += `<details class="rd-abstract" data-doi="${this.esc(paper.doi)}"${open}>`
        + '<summary>摘要中译与原文</summary>'
        + `<h4>中文翻译</h4><p>${this.esc(paper.abstract_zh || '尚未生成翻译')}</p>`
        + `<h4>原始摘要</h4><p>${this.esc(paper.abstract)}</p>`
        + '</details>';
    } else {
      html += '<p class="rd-pending">未获取到摘要，无法提供摘要翻译。</p>';
    }
    return html;
  },

  emptyHtml(kind) {
    if (kind === 'selection') {
      return '<div class="rd-empty"><div class="rd-empty-mark">Ⅱ</div>'
        + '<h4>选出值得深入的论文</h4>'
        + '<p>在左侧勾选几天的推荐记录，设定篇数，再点「精读筛选」。<br>结果会保留来源批次、筛选理由和待核查事项。</p></div>';
    }
    return '<div class="rd-empty"><div class="rd-empty-mark">P</div>'
      + '<h4>从一组好论文开始</h4>'
      + '<p>点右上角「获取新推荐」，本次结果会自动保存。<br>候选不足时会明确提示，不用偏题或旧论文补数。</p>'
      + '<div class="rd-steps"><span><b>01</b>获取推荐</span><span><b>02</b>积累几天</span><span><b>03</b>筛出精读</span></div></div>';
  },

  renderCards() {
    const cards = document.getElementById('readerCards');
    const chips = document.getElementById('readerSelectionHistory');
    const isSelection = this.viewKind === 'selection';

    document.getElementById('readerBatchTab').classList.toggle('active', !isSelection);
    document.getElementById('readerBatchTab').setAttribute('aria-selected', String(!isSelection));
    document.getElementById('readerSelectionTab').classList.toggle('active', isSelection);
    document.getElementById('readerSelectionTab').setAttribute('aria-selected', String(isSelection));
    document.getElementById('readerBatchCount').textContent = this.state.batches.length;
    document.getElementById('readerSelectionCount').textContent = this.state.selections.length;

    if (isSelection) {
      chips.hidden = false;
      chips.innerHTML = [...this.state.selections].reverse().map((s) => (
        `<button class="rd-chip${this.viewId === s.id ? ' active' : ''}" data-selection="${this.esc(s.id)}" type="button">`
        + `${this.esc(this.date(s.date))} ${this.esc(this.time(s.date))} · ${s.papers.length} 篇</button>`
      )).join('');
      chips.querySelectorAll('[data-selection]').forEach((btn) => {
        btn.addEventListener('click', () => { this.viewId = btn.dataset.selection; this.renderCards(); });
      });
    } else {
      chips.hidden = true;
      chips.innerHTML = '';
    }

    const batch = this.current();
    const running = !!(this.state.job && this.state.job.running);
    const exportBtn = document.getElementById('readerExport');
    const enrichBtn = document.getElementById('readerEnrich');
    exportBtn.disabled = !batch;
    enrichBtn.disabled = !batch || running;
    enrichBtn.hidden = !batch;

    const conditions = document.getElementById('readerConditions');
    conditions.hidden = !(batch && (batch.preferences_summary || batch.notice));
    document.getElementById('readerConditionsText').textContent = batch
      ? [batch.preferences_summary, batch.notice].filter(Boolean).join('\n\n')
      : '';

    const meta = document.getElementById('readerBatchMeta');
    if (!batch) {
      meta.textContent = '';
      cards.innerHTML = this.emptyHtml(this.viewKind);
      return;
    }

    if (batch.kind === 'selection') {
      meta.textContent = `${this.date(batch.date)} ${this.time(batch.date)} · ${batch.method} · `
        + `从 ${batch.source_ids.length} 个批次、${batch.candidate_count} 篇去重候选中选出 ${batch.papers.length} 篇 · 已自动保存`;
    } else {
      meta.textContent = `${this.date(batch.date)} ${this.time(batch.date)} · 本次 ${batch.papers.length} 篇 · 已自动保存`;
    }

    const pick = batch.kind === 'selection';
    cards.innerHTML = batch.papers.map((paper, index) => {
      const electro = paper.topic === 'CO₂ 电还原';
      const methanol = paper.topic === 'CO₂ 还原制甲醇';
      const topicClass = electro ? ' electro' : (methanol ? ' methanol' : '');
      const topicLabel = electro ? 'CO₂ 电还原' : (methanol ? 'CO₂ 制甲醇' : '光热甲烷化');
      const head = pick
        ? `<span class="rd-score">${this.esc(paper.selection_score)}<small> /100</small></span>`
        : `<span class="rd-year">${this.esc(paper.year)}</span>`;
      const tags = paper.article_label
        ? `<div class="rd-tags"><span>${this.esc(paper.article_label)}</span></div>` : '';
      const reason = pick ? this.esc(paper.selection_reason) : this.esc(this.reason(paper));
      const limit = pick ? `<div class="rd-limit">待核查 · ${this.esc(paper.selection_limit)}</div>` : '';
      return '<article class="rd-card">'
        + '<div class="rd-card-top">'
        + `<span class="rd-num">${String(index + 1).padStart(2, '0')}</span>`
        + `<span class="rd-topic${topicClass}">${topicLabel}</span>`
        + `<span class="rd-journal">${this.esc(paper.journal)}</span>`
        + head + '</div>'
        + `<h3 class="rd-title">${this.esc(paper.title)}</h3>`
        + tags
        + this.briefHtml(paper)
        + `<p class="rd-reason">${reason}</p>`
        + limit
        + '<div class="rd-card-foot">'
        + `<span class="rd-doi">DOI ${this.esc(paper.doi)}</span>`
        + `<a class="rd-link" data-ext href="https://doi.org/${encodeURIComponent(paper.doi)}">原文链接 ↗</a>`
        + `<button class="btn" type="button" data-record-paper="${index}">记下文献用途</button>`
        + '</div>'
        + `<span class="rd-zone${paper.zone ? ' verified' : ''}">${this.esc(this.zoneText(paper))}</span>`
        + '</article>';
    }).join('');

    cards.querySelectorAll('details[data-doi]').forEach((detail) => {
      detail.addEventListener('toggle', () => {
        const doi = detail.dataset.doi;
        if (detail.open) this.opened.add(doi); else this.opened.delete(doi);
      });
    });
  },

  /* ------------------------------------------------------------ 顶部摘要 */
  syncSummary() {
    const p = this.prefs || {};
    const focus = { all: '光 / 光热', photo: '光催化', photothermal: '光热催化' }[p.methanol_focus || 'all'];
    const type = { research: '原创研究优先', mixed: '研究与综述混合', review: '综述 / 观点' }[p.article_type] || '';
    const parts = [
      `光热 CO₂ 甲烷化 ${p.photo_count ?? 0} 篇`,
      `CO₂ 电还原 ${p.electro_count ?? 0} 篇`,
      `CO₂ 制甲醇 ${p.methanol_count ?? 0} 篇（${focus}）`
    ];
    if (p.years) parts.push(`近 ${p.years} 年`);
    if (type) parts.push(type);
    if (this.state.zone_count) parts.push(`分区库 ${this.state.zone_count} 条`);
    document.getElementById('readerSummary').textContent = parts.join(' · ');
  },

  updateMethod() {
    const method = document.getElementById('readerMethod').value;
    document.getElementById('readerMethodNote').textContent = method === '本地初筛'
      ? '按关键词与资料完整度初筛，不调用 AI，不能代替内容质量评估。'
      : '综合比较主题关联、设计思路、证据方法与迁移价值，不只看期刊名气。';
  },

  updateBackend() {
    const independent = document.getElementById('rdBackend').value === '独立 AI 接口';
    document.getElementById('rdApiFields').classList.toggle('hidden', !independent);
    document.getElementById('rdBackendNote').textContent = independent
      ? '使用兼容接口或本地模型，总结、翻译与筛选不依赖 Codex。密钥不写入磁盘。'
      : '使用已有账号和额度，不需要打开 Codex 界面。';
  },

  aiOptions() {
    return {
      backend: document.getElementById('rdBackend').value,
      api: {
        endpoint: document.getElementById('rdEndpoint').value,
        model: document.getElementById('rdModel').value,
        key: document.getElementById('rdApiKey').value
      }
    };
  },

  readyAI() {
    const backend = document.getElementById('rdBackend').value;
    const endpoint = document.getElementById('rdEndpoint').value;
    const model = document.getElementById('rdModel').value;
    if (backend === '独立 AI 接口' && (!endpoint || !model)) {
      this.fillSettings();
      this.openDialog('readerSettingsDialog');
      this.toast('请先填写独立 AI 接口与模型。', 'error');
      return false;
    }
    return true;
  },

  /* ------------------------------------------------------------ 主要动作 */
  async recommend() {
    const autoBrief = document.getElementById('rdAutoBrief').checked;
    if (autoBrief && !this.readyAI()) return;
    const button = document.getElementById('readerRecommend');
    button.disabled = true;
    try {
      await this.action('/api/recommend', Object.assign({
        preferences: this.prefs,
        auto_brief: autoBrief
      }, this.aiOptions()));
    } finally {
      button.disabled = !!(this.state.job && this.state.job.running);
    }
  },

  async enrich() {
    const batch = this.current();
    if (!batch || !this.readyAI()) return;
    await this.action('/api/enrich', Object.assign({
      id: batch.id,
      kind: this.viewKind
    }, this.aiOptions()));
  },

  async shortlist() {
    const count = Number(document.getElementById('readerPickCount').value);
    const candidate = Number(document.getElementById('readerCandidateCount').textContent);
    const max = Math.min(10, candidate);
    if (!Number.isInteger(count) || count < 1 || count > max) {
      this.toast(`请设置 1 到 ${max} 篇；候选已按 DOI 去重。`, 'error');
      return;
    }
    const method = document.getElementById('readerMethod').value;
    if (method === 'AI 比较筛选' && !this.readyAI()) return;
    const ai = this.aiOptions();
    await this.action('/api/shortlist', {
      batch_ids: [...this.checked],
      count,
      method,
      backend: ai.backend,
      api: ai.api
    });
  },

  fillSettings() {
    const s = this.state.settings || {};
    document.getElementById('rdBackend').value = s.backend || 'Codex CLI（现有账号）';
    document.getElementById('rdAutoBrief').checked = s.auto_brief !== false;
    document.getElementById('rdZoneStatus').textContent = this.state.zone_count
      ? `已导入 ${this.state.zone_count} 条分区记录`
      : '分区未核实的条目将明确标注';
    document.getElementById('rdZoneImportCount').textContent = `当前已导入 ${this.state.zone_count || 0} 条期刊记录`;
    this.updateBackend();
  },

  async saveSettings() {
    const payload = {
      backend: document.getElementById('rdBackend').value,
      method: document.getElementById('readerMethod').value,
      count: Number(document.getElementById('readerPickCount').value),
      auto_brief: document.getElementById('rdAutoBrief').checked
    };
    try {
      await this.post('/api/settings', payload);
      this.closeDialogs();
      await this.refresh();
      this.toast('设置已保存，尚未发送 AI 请求。');
    } catch (error) {
      this.toast(error.message, 'error');
    }
  },

  openZone() {
    document.getElementById('rdZoneCount').textContent = `当前已导入 ${this.state.zone_count || 0} 条期刊记录。`;
    this.openDialog('readerZoneDialog');
  },

  async importZones() {
    const file = document.getElementById('rdZoneFile').files[0];
    if (!file) { this.toast('请选择分区 CSV 文件。', 'error'); return; }
    try {
      await this.post('/api/zones', { csv: await file.text() });
      await this.refresh();
      this.closeDialogs();
      this.toast('分区清单已导入。');
    } catch (error) {
      this.toast(error.message, 'error');
    }
  },

  /* ------------------------------------------------------------ 推荐偏好 */
  prefFields: {
    photo_count: 'rdPrefPhotoCount',
    electro_count: 'rdPrefElectroCount',
    methanol_count: 'rdPrefMethanolCount',
    methanol_focus: 'rdPrefMethanolFocus',
    years: 'rdPrefYears',
    photo_focus: 'rdPrefPhotoFocus',
    electro_focus: 'rdPrefElectroFocus',
    article_type: 'rdPrefType',
    ranking: 'rdPrefRanking',
    keyword_mode: 'rdPrefKeywordMode',
    include_keywords: 'rdPrefInclude',
    exclude_keywords: 'rdPrefExclude',
    journals: 'rdPrefJournals',
    exclude_journals: 'rdPrefExcludedJournals',
    require_abstract: 'rdPrefAbstract',
    exclude_seen: 'rdPrefSeen',
    strict: 'rdPrefStrict'
  },

  openPreferences() {
    this.fillPreferences(this.prefs);
    this.populateProfiles();
    document.getElementById('rdJournalPool').textContent = (this.state.journal_pool || []).join(' · ');
    this.setPrefTab('topics');
    this.openDialog('readerPrefsDialog');
  },

  fillPreferences(prefs) {
    const p = prefs || {};
    Object.entries(this.prefFields).forEach(([key, id]) => {
      const el = document.getElementById(id);
      if (!el) return;
      if (el.type === 'checkbox') {
        el.checked = !!p[key];
      } else if (Array.isArray(p[key])) {
        el.value = p[key].join('\n');
      } else {
        el.value = p[key] ?? (key === 'methanol_count' ? 0 : (key === 'methanol_focus' ? 'all' : ''));
      }
    });
    this.updateTotal();
  },

  readPreferences() {
    const result = {};
    Object.entries(this.prefFields).forEach(([key, id]) => {
      const el = document.getElementById(id);
      if (!el) return;
      if (el.type === 'checkbox') {
        result[key] = el.checked;
      } else if (['photo_count', 'electro_count', 'methanol_count', 'years'].includes(key)) {
        result[key] = Number(el.value);
      } else {
        result[key] = el.value;
      }
    });
    return result;
  },

  updateTotal() {
    const total = Number(document.getElementById('rdPrefPhotoCount').value)
      + Number(document.getElementById('rdPrefElectroCount').value)
      + Number(document.getElementById('rdPrefMethanolCount').value);
    document.getElementById('rdPrefTotal').textContent = `每批 ${total} 篇 · 可设 1–12 篇`;
  },

  setPrefTab(name) {
    document.querySelectorAll('[data-pref-panel]').forEach((el) => {
      el.hidden = el.dataset.prefPanel !== name;
    });
    document.querySelectorAll('[data-pref-tab]').forEach((el) => {
      el.classList.toggle('active', el.dataset.prefTab === name);
    });
  },

  populateProfiles() {
    const builtin = (this.state.presets || [])
      .map((p, i) => `<option value="builtin-${i}">${this.esc(p.name)}</option>`).join('');
    const saved = (this.state.profiles || [])
      .map((p, i) => `<option value="saved-${i}">${this.esc(p.name)}</option>`).join('');
    document.getElementById('rdProfileSelect').innerHTML =
      '<option value="">选择一个方案…</option>'
      + `<optgroup label="内置方案">${builtin}</optgroup>`
      + (saved ? `<optgroup label="我的方案">${saved}</optgroup>` : '');
  },

  applyProfilePreset() {
    const value = document.getElementById('rdProfileSelect').value;
    if (!value) return;
    const [kind, index] = value.split('-');
    const preset = (kind === 'builtin' ? this.state.presets : this.state.profiles)[Number(index)];
    if (!preset) return;
    this.fillPreferences(preset.preferences);
    document.getElementById('rdProfileName').value = kind === 'saved' ? preset.name : '';
    this.toast('方案已填入；点「保存并应用」后生效。');
  },

  async applyPreferences() {
    try {
      await this.post('/api/preferences', { preferences: this.readPreferences() });
      await this.refresh();
      this.prefs = this.state.preferences || this.prefs;
      this.closeDialogs();
      this.toast('推荐偏好已保存，下次获取推荐时生效。');
    } catch (error) {
      this.toast(error.message, 'error');
    }
  },

  async saveProfile() {
    try {
      await this.post('/api/profiles', {
        name: document.getElementById('rdProfileName').value,
        preferences: this.readPreferences()
      });
      await this.refresh();
      this.populateProfiles();
      this.toast('常用方案已保存。');
    } catch (error) {
      this.toast(error.message, 'error');
    }
  },

  /* ---------------------------------------------------------------- 导出 */
  briefMarkdown(paper) {
    const brief = paper.title_zh
      ? `中文标题：${paper.title_zh}\n\nAI 简短总结：${paper.summary_zh}\n总结依据：${paper.ai_basis}\n\n`
      : '';
    return brief
      + `摘要（原文）：${paper.abstract || '未获取到摘要'}\n\n`
      + `摘要（中文）：${paper.abstract_zh || (paper.abstract ? '尚未生成翻译' : '摘要缺失，无法翻译')}\n\n`;
  },

  markdown(batch) {
    let out = `# ${batch.kind === 'selection' ? '精读候选清单' : '论文推荐清单'}\n\n生成时间：${batch.date}\n\n`;
    if (batch.preferences_summary) out += `推荐条件：${batch.preferences_summary}\n\n`;
    if (batch.notice) out += `检索说明：${batch.notice}\n\n`;
    if (batch.kind === 'selection') {
      out += `筛选方式：${batch.method}\n来源批次：${batch.source_dates.join('、')}\n\n`;
    }
    batch.papers.forEach((paper, index) => {
      out += `## ${index + 1}. ${paper.title}\n\n${paper.topic} · ${paper.journal} · ${paper.year}\n`
        + `DOI：${paper.doi}\n原文：https://doi.org/${paper.doi}\n分区：${this.zoneText(paper)}\n\n`
        + this.briefMarkdown(paper);
      out += batch.kind === 'selection'
        ? `筛选理由：${paper.selection_reason}\n评分：${paper.selection_score}/100\n待核查：${paper.selection_limit}\n\n`
        : `推荐依据：${this.reason(paper)}\n\n`;
    });
    return out;
  },

  csvCell(value) {
    let text = String(value ?? '');
    if (/^[\s]*[=+\-@]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  },

  download(kind) {
    const batch = this.current();
    if (!batch) return;
    let text;
    let mime;
    if (kind === 'json') {
      text = JSON.stringify(batch, null, 2);
      mime = 'application/json';
    } else if (kind === 'csv') {
      const header = ['主题', '题目', '中文题目', '摘要原文', '摘要中文', 'AI简短总结', '总结依据', '期刊', '年份',
        'DOI', '原文', '精读评分', '筛选理由', '类型判断', '推荐命中条件', '本批推荐条件'];
      const rows = batch.papers.map((p) => [p.topic, p.title, p.title_zh, p.abstract, p.abstract_zh,
        p.summary_zh, p.ai_basis, p.journal, p.year, p.doi, p.url, p.selection_score, p.selection_reason,
        p.article_label, (p.match_reasons || []).join('；'), batch.preferences_summary || '']);
      text = '\uFEFF' + [header, ...rows].map((row) => row.map((cell) => this.csvCell(cell)).join(',')).join('\r\n');
      mime = 'text/csv';
    } else {
      text = this.markdown(batch);
      mime = 'text/markdown';
    }
    const blob = new Blob([text], { type: mime + ';charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const stamp = `${this.date(batch.date)}_${this.time(batch.date).replace(':', '')}`;
    link.download = `${batch.kind === 'selection' ? '精读候选' : '推荐'}_${stamp}.${kind}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    this.closeDialogs();
    this.toast('已导出当前清单。');
  },

  async copyList() {
    const batch = this.current();
    if (!batch) return;
    const text = batch.papers
      .map((p, i) => `${i + 1}. ${p.title}\n${p.journal} (${p.year})\nDOI: ${p.doi}\nhttps://doi.org/${p.doi}`)
      .join('\n\n');
    try {
      await navigator.clipboard.writeText(text);
      this.toast('题目与 DOI 已复制。');
      this.closeDialogs();
    } catch (error) {
      this.toast('复制失败，可以下载 Markdown 清单。', 'error');
    }
  },

  /* -------------------------------------------------------------- 失败态 */
  showError(error) {
    const cards = document.getElementById('readerCards');
    if (!cards) return;
    const message = error && error.message ? error.message : '未知错误';
    cards.innerHTML = '<div class="rd-empty"><div class="rd-empty-mark">!</div>'
      + '<h4>本地服务没有启动</h4>'
      + `<p>${this.esc(message)}</p>`
      + '<div class="rd-steps"><button class="btn" id="rdRetry" type="button">重试</button>'
      + '<button class="btn" id="rdExternal" type="button">用浏览器打开</button></div></div>';
    document.getElementById('readerSummary').textContent = '本地服务未就绪';
    document.getElementById('readerRecommend').disabled = true;
    const retry = document.getElementById('rdRetry');
    if (retry) {
      retry.addEventListener('click', () => {
        cards.innerHTML = '';
        document.getElementById('readerRecommend').disabled = false;
        this.loaded = false;
        this.refresh().catch((err) => this.showError(err));
      });
    }
    const external = document.getElementById('rdExternal');
    if (external) {
      external.addEventListener('click', async () => {
        try {
          await window.api.reader.ensure();
          await window.api.reader.openExternal();
        } catch (err) {
          this.toast(err.message, 'error');
        }
      });
    }
  }
};

Reader.bind();
window.Reader = Reader;
