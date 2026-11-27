'use strict';

/* ============ 设置 ============ */

const Settings = {
  providers: [],

  async render() {
    this.providers = await window.api.ai.providers();
    const s = await window.api.store.getSettings();

    const sel = document.getElementById('setProvider');
    sel.innerHTML = `
      <option value="custom">自定义服务商</option>
      ${this.providers.map((p) => `<option value="${p.id}">${App.esc(p.name)} — ${App.esc(p.desc)}</option>`).join('')}`;
    sel.value = s.aiProvider && s.aiProvider !== 'custom' ? s.aiProvider : 'custom';

    document.getElementById('setBaseUrl').value = s.aiBaseUrl || '';
    document.getElementById('setModel').value = s.aiModel || '';
    document.getElementById('setApiKey').value = s.aiApiKey || '';
    document.getElementById('setAgentContextTokens').value = s.agentContextTokens || 32000;
    document.getElementById('setAgentOutputTokens').value = s.agentMaxOutputTokens || 4096;
    document.getElementById('setAgentThinkingMode').value = s.aiThinkingMode || 'disabled';
    document.getElementById('setGhToken').value = s.githubToken || '';
    document.getElementById('setZoteroType').value = s.zoteroLibraryType || 'users';
    document.getElementById('setZoteroLibraryId').value = s.zoteroLibraryId || '';
    document.getElementById('setZoteroApiKey').value = s.zoteroApiKey || '';
    document.getElementById('setZoteroCollection').value = s.zoteroCollectionKey || '';
    const profile = s.agentProfile || {};
    document.getElementById('setAgentProfileEnabled').checked = !!profile.enabled;
    document.getElementById('setAgentName').value = profile.preferredName || '';
    document.getElementById('setAgentRole').value = profile.role || '';
    document.getElementById('setAgentWake').value = profile.wakeTime || '';
    document.getElementById('setAgentSleep').value = profile.sleepTime || '';
    document.getElementById('setAgentWorkHours').value = profile.workHours || '';
    document.getElementById('setAgentFocus').value = profile.focusPeriod || '';
    document.getElementById('setAgentNotes').value = profile.notes || '';

    const dir = await window.api.store.getDataDir();
    document.getElementById('setDataDir').textContent = dir;
    this.renderNavVisibility(s);
    document.getElementById('setStartupPage').value = ['tasks', 'pm'].includes(s.startupPage) ? s.startupPage : 'today';
    document.getElementById('setStartupAnimation').checked = s.startupAnimation === true;

    // 文献字号回填
    const litFont = ((s.literatureLayout || {}).fontSize) || 'medium';
    document.querySelectorAll('#setLitFont .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.f === litFont));

    // 桌面宠物回填
    document.getElementById('setPetEnabled').checked = !!s.petEnabled;
    document.getElementById('setAutoLaunch').checked = !!s.autoLaunch;
    const petCfg = s.petConfig || {};
    document.getElementById('setPetAvatar').value = !petCfg.frogSelected ? 'frog'
      : petCfg.avatar === 'dragon' ? 'sprite' : petCfg.avatar || 'frog';
    document.getElementById('setPetPosition').value = petCfg.position || 'bottom-right';

  },

  /* 侧边栏显示项 */
  renderNavVisibility(s) {
    const box = document.getElementById('setNavVisible');
    if (!box || !window.App || !App.navPages) return;
    const map = (s && s.navVisible) || {};
    const pages = App.navPages();
    box.innerHTML = pages.map((n, index) => {
      const fixed = App.fixedNavPages.has(n.page);
      const checked = App.navPageVisible(n.page, n.key, map);
      return `<div class="ach-nav-toggle"><label>
        <input type="checkbox" data-page="${App.esc(n.page)}" data-key="${App.esc(n.key)}" ${fixed ? 'disabled' : ''} ${checked ? 'checked' : ''}>
        <span>${App.esc(n.label)}${fixed ? ' · 固定' : ''}</span>
      </label><button class="btn" type="button" data-move="${index}" data-step="-1" aria-label="上移 ${App.esc(n.label)}" ${index === 0 ? 'disabled' : ''}>↑</button>
      <button class="btn" type="button" data-move="${index}" data-step="1" aria-label="下移 ${App.esc(n.label)}" ${index === pages.length - 1 ? 'disabled' : ''}>↓</button></div>`;
    }).join('');
  },

  async saveNavVisibility(page, key, show) {
    if (App.fixedNavPages.has(page)) return;
    const s = await window.api.store.getSettings();
    const map = { ...(s.navVisible || {}) };
    map[key] = !!show;
    await window.api.store.saveSettings({ navVisible: map });
    App.state.settings = await window.api.store.getSettings();
    App.applyNavVisibility(map);
  },

  /* 文献字号三档 */
  async saveLitFont(size) {
    const s = await window.api.store.getSettings();
    const layout = s.literatureLayout || {};
    layout.fontSize = ['small', 'medium', 'large'].includes(size) ? size : 'medium';
    await window.api.store.saveSettings({ literatureLayout: layout });
    if (window.LiteratureLayout) LiteratureLayout.setFontSize(layout.fontSize);
  },

  /* 桌面宠物：开关/头像/位置（同步 Pet 内存态，立即生效） */
  async savePet(patch) {
    const s = await window.api.store.getSettings();
    const cfg = { ...(s.petConfig || {}), ...(patch.petConfig || {}) };
    if (patch.petConfig?.avatar) cfg.frogSelected = true;
    await window.api.store.saveSettings({ petEnabled: patch.enabled, petConfig: cfg });
    // 桌面版：联动系统级悬浮球窗口（创建/销毁）；浏览器预览降级应用内浮窗
    if (window.api.pet && typeof window.api.pet.setEnabled === 'function') {
      await window.api.pet.setEnabled(!!patch.enabled);
    }
    if (window.Pet) {
      Pet.state.enabled = !!patch.enabled;
      Pet.state.config = { ...(Pet.state.config || {}), ...cfg };
      Pet.applyConfig();
    }
  },

  /* 桌面宠物：选择自定义图片 */
  async pickPetImage() {
    const r = await window.api.dialog.pickImage();
    if (!r || !r.ok) { if (r && r.error) App.toast(r.error, 'error'); return; }
    let dataUri = r.dataUri || '';
    if (!dataUri && r.path) {
      const img = await window.api.fs.readImage(r.path);
      if (!img.ok) { App.toast(img.error || '读取图片失败', 'error'); return; }
      dataUri = img.dataUri;
    }
    await this.savePet({ enabled: document.getElementById('setPetEnabled').checked, petConfig: { avatar: 'custom', customPath: dataUri } });
    document.getElementById('setPetAvatar').value = 'custom';
    App.toast('自定义头像已应用', 'ok');
  },

  async applyProvider() {
    const id = document.getElementById('setProvider').value;
    const p = this.providers.find((x) => x.id === id);
    if (p) {
      document.getElementById('setBaseUrl').value = p.baseUrl;
      document.getElementById('setModel').value = p.model;
      document.getElementById('setApiKey').value = document.getElementById('setApiKey').value; // 保留已填 Key
    }
  },

  async saveAI() {
    const provider = document.getElementById('setProvider').value;
    const contextTokens = Math.max(4000, Math.min(800000, Number(document.getElementById('setAgentContextTokens').value) || 32000));
    const outputTokens = Math.max(1024, Math.min(32768, Number(document.getElementById('setAgentOutputTokens').value) || 4096));
    await window.api.store.saveSettings({
      aiProvider: provider === 'custom' ? 'custom' : provider,
      aiBaseUrl: document.getElementById('setBaseUrl').value.trim(),
      aiModel: document.getElementById('setModel').value.trim(),
      aiApiKey: document.getElementById('setApiKey').value.trim(),
      agentContextTokens: Math.round(contextTokens),
      agentMaxOutputTokens: Math.round(outputTokens),
      aiThinkingMode: document.getElementById('setAgentThinkingMode').value === 'enabled' ? 'enabled' : 'disabled'
    });
    App.state.settings = await window.api.store.getSettings();
    await App.updateAiStatus();
    App.toast('AI 配置已保存', 'ok');
  },

  async testAI() {
    await this.saveAI();
    const result = document.getElementById('setTestResult');
    result.textContent = '测试中…';
    const r = await window.api.ai.test(await window.api.store.getSettings());
    if (r.ok) {
      result.textContent = '✅ 连接成功';
      result.style.color = 'var(--green)';
    } else {
      result.textContent = `❌ ${r.error}`;
      result.style.color = 'var(--red)';
    }
  },

  async saveGh() {
    await window.api.store.saveSettings({ githubToken: document.getElementById('setGhToken').value.trim() });
    App.state.settings = await window.api.store.getSettings();
    App.toast('GitHub 配置已保存', 'ok');
  },

  async saveAgentProfile() {
    const agentProfile = {
      enabled: document.getElementById('setAgentProfileEnabled').checked,
      preferredName: document.getElementById('setAgentName').value.trim(),
      role: document.getElementById('setAgentRole').value.trim(),
      wakeTime: document.getElementById('setAgentWake').value,
      sleepTime: document.getElementById('setAgentSleep').value,
      workHours: document.getElementById('setAgentWorkHours').value.trim(),
      focusPeriod: document.getElementById('setAgentFocus').value.trim(),
      notes: document.getElementById('setAgentNotes').value.trim().slice(0, 240)
    };
    await window.api.store.saveSettings({ agentProfile });
    App.state.settings = await window.api.store.getSettings();
    App.toast(agentProfile.enabled ? 'Agent 个性化资料已启用' : '资料已保存，当前未授权给 Agent', 'ok');
  },

  zoteroConfig() {
    return {
      libraryType: document.getElementById('setZoteroType').value,
      libraryId: document.getElementById('setZoteroLibraryId').value.trim(),
      apiKey: document.getElementById('setZoteroApiKey').value.trim(),
      collectionKey: document.getElementById('setZoteroCollection').value.trim()
    };
  },

  async saveZotero() {
    const config = this.zoteroConfig();
    await window.api.store.saveSettings({
      zoteroLibraryType: config.libraryType,
      zoteroLibraryId: config.libraryId,
      zoteroApiKey: config.apiKey,
      zoteroCollectionKey: config.collectionKey
    });
    return config;
  },

  async testZotero() {
    const result = document.getElementById('setZoteroResult');
    const config = await this.saveZotero();
    result.textContent = '正在测试只读连接…';
    const response = await window.api.zotero.test(config);
    if (response.ok) {
      result.textContent = `连接成功 · ${response.total} 条记录`;
      result.style.color = '#278a4f';
    } else {
      result.textContent = response.error || '连接失败';
      result.style.color = 'var(--red)';
    }
  },

  async syncZotero() {
    const config = await this.saveZotero();
    const taskId = await AgentTasks.start('Zotero 只读同步', '验证文献库读取权限', {
      kind: 'zotero-sync', goal: '将 Zotero 文献条目安全地只读同步到文献中心',
      steps: ['验证读取权限', '获取文献条目与分类层级', '构建 Zotero 同步分类树', '按 DOI、标题与 Zotero Key 去重', '写入本地文献中心', '验证同步结果']
    });
    const result = document.getElementById('setZoteroResult');
    result.textContent = '正在同步…';
    try {
      await AgentTasks.update(taskId, 20, '获取文献条目与分类层级');
      const response = await window.api.zotero.sync(config);
      if (!response.ok) throw new Error(response.error || 'Zotero 同步失败');
      await AgentTasks.update(taskId, 38, '构建 Zotero 同步分类树');
      // 1) 建树（幂等）：根分类「{用户名} 的 Zotero 同步」+ 按 zoteroKey 建 collection 层级
      const colMap = await this.ensureZoteroTree(response.collections || [], response.userName || String(config.libraryId || ''));
      await AgentTasks.update(taskId, 52, '按 DOI、标题与 Zotero Key 去重');
      // 2) 条目去重 + 分类关联 + 批量写入
      const local = await window.api.store.list('literature');
      const toCreate = [];
      let imported = 0;
      let updated = 0;
      let skipped = 0;
      for (const remote of response.items || []) {
        const doi = this.normalizeDoi(remote.doi);
        const title = this.normalizeTitle(remote.title);
        const existing = local.find((item) =>
          (remote.zoteroKey && item.zoteroKey === remote.zoteroKey) ||
          (doi && this.normalizeDoi(item.doi) === doi) ||
          (title && this.normalizeTitle(item.title) === title)
        );
        const collectionIds = (remote.zoteroCollectionKeys || []).map((k) => colMap.get(k)).filter(Boolean);
        const payload = {
          title: remote.title, authors: remote.authors, venue: remote.venue, year: remote.year,
          doi: remote.doi, abstract: remote.abstract, tags: (remote.tags || []).join(', '),
          zoteroKey: remote.zoteroKey, zoteroVersion: remote.zoteroVersion,
          zoteroCollections: remote.collections || [], zoteroCollectionKeys: remote.zoteroCollectionKeys || [],
          collectionIds, source: 'zotero', zoteroReadOnly: true
        };
        if (existing) {
          if (existing.zoteroVersion === remote.zoteroVersion && existing.zoteroKey === remote.zoteroKey) { skipped += 1; continue; }
          await window.api.store.update('literature', existing.id, payload);
          Object.assign(existing, payload);
          updated += 1;
        } else {
          toCreate.push({ ...payload, summary: null });
        }
      }
      if (toCreate.length) {
        const created = await window.api.store.batchCreate('literature', toCreate);
        local.push(...created);
        imported = created.length;
      }
      await AgentTasks.update(taskId, 86, '验证同步结果');
      const validation = [
        { label: '未向 Zotero 发起写入请求', passed: true },
        { label: '完成重复条目检查', passed: true },
        { label: '本地导入结果可追踪', passed: imported + updated + skipped === (response.items || []).length }
      ];
      const summary = `新增 ${imported} 条，更新 ${updated} 条，跳过 ${skipped} 条重复或未变化记录。`;
      await window.api.store.saveSettings({ zoteroLastSyncAt: new Date().toISOString(), zoteroLibraryVersion: response.libraryVersion || null });
      await AgentTasks.complete(taskId, 'Zotero 只读同步完成', { summary }, validation);
      result.textContent = summary;
      result.style.color = '#278a4f';
      if (window.Literature) await window.Literature.render();
      App.toast(`Zotero 同步完成：${summary}`, 'ok');
    } catch (error) {
      await AgentTasks.needsInput(taskId, 'Zotero 同步需要处理', error.message);
      result.textContent = error.message;
      result.style.color = 'var(--red)';
      App.toast(error.message, 'error');
    }
  },

  /** 构建 Zotero 同步分类树（幂等：重复同步不重复建节点），返回 zoteroKey → 本地分类 id */
  async ensureZoteroTree(collections, userName) {
    const cols = await window.api.store.list('litCollections');
    const rootName = `${userName} 的 Zotero 同步`;
    let root = cols.find((c) => c.source === 'zotero' && c.zoteroKey === 'ROOT');
    if (!root) {
      root = await window.api.store.create('litCollections', { name: rootName, parentId: null, order: 0, source: 'zotero', zoteroKey: 'ROOT', readOnly: true });
      cols.push(root);
    } else if (root.name !== rootName) {
      await window.api.store.update('litCollections', root.id, { name: rootName });
    }
    const map = new Map();
    const nodes = {};
    // 第一轮：按 zoteroKey 幂等建节点（parentId 暂不设置）
    for (const c of collections || []) {
      let local = cols.find((x) => x.source === 'zotero' && x.zoteroKey === c.key);
      if (!local) {
        local = await window.api.store.create('litCollections', { name: c.name, parentId: null, order: 0, source: 'zotero', zoteroKey: c.key, readOnly: true });
        cols.push(local);
      } else if (local.name !== c.name) {
        await window.api.store.update('litCollections', local.id, { name: c.name });
      }
      nodes[c.key] = local.id;
      map.set(c.key, local.id);
    }
    // 第二轮：设置父子关系（顶层挂根分类下）
    for (const c of collections || []) {
      const localId = nodes[c.key];
      const parentId = c.parentKey && nodes[c.parentKey] ? nodes[c.parentKey] : root.id;
      const cur = cols.find((x) => x.id === localId);
      if (cur && cur.parentId !== parentId) {
        await window.api.store.update('litCollections', localId, { parentId });
      }
    }
    return map;
  },

  normalizeDoi(value) {
    return String(value || '').toLowerCase().replace(/^https?:\/\/(?:dx\.)?doi\.org\//, '').trim();
  },

  normalizeTitle(value) {
    return String(value || '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, '');
  }
};

window.Settings = Settings;


function bindWorkbenchAssets() {
  const api = window.api.workbenchSync;
  const field = id => document.getElementById(id);
  const enabled = field('setWorkbenchRemote');
  const host = field('setWorkbenchHost');
  const token = field('setWorkbenchToken');
  let shownHost = '';
  const show = state => {
    enabled.checked = state.enabled;
    if (host.value === shownHost && document.activeElement !== host) {
      shownHost = state.address;
      host.value = state.address;
    }
    field('setWorkbenchSyncAddress').textContent = state.address || '尚未设置固定地址';
    field('setWorkbenchSyncStatus').textContent = state.online ? '同步服务在线'
      : state.enabled ? '等待固定地址连通' : '外网同步已关闭';
    const fund = state.total === '' ? '等待基金快照' : '基金总资产 ¥' + state.total +
      (state.cash === '' ? '' : ' · 活期宝 ¥' + state.cash);
    const when = state.fetchedAt ? new Date(state.fetchedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) : '';
    field('setWorkbenchFundStatus').textContent = [
      fund, when, '已保存 ' + state.days + ' 天资产记录', state.refreshStatus,
    ].filter(Boolean).join(' · ');
    renderDevices(state.devices);
  };
  const ago = iso => {
    const stamp = Date.parse(iso || '');
    if (!Number.isFinite(stamp)) return '';
    const minutes = Math.max(0, Math.round((Date.now() - stamp) / 60000));
    if (minutes < 1) return '刚刚';
    if (minutes < 60) return minutes + ' 分钟前';
    const hours = Math.round(minutes / 60);
    return hours < 24 ? hours + ' 小时前' : Math.round(hours / 24) + ' 天前';
  };
  const renderDevices = list => {
    const box = field('setWorkbenchDeviceStatus');
    if (!box) return;
    if (!Array.isArray(list) || !list.length) {
      box.textContent = '还没有手机连接过。手机填好地址和同步密码后，这里会显示最近一次同步。';
      return;
    }
    box.textContent = list.map(device => {
      const parts = [device.name || '手机'];
      if (device.appVersion) parts.push('App ' + device.appVersion);
      const seen = ago(device.lastSeenAt);
      parts.push(seen ? seen + '连接' : '尚未连接');
      const ok = ago(device.lastOkAt);
      parts.push(ok ? '最近同步 ' + ok : '尚无成功同步');
      if (device.pendingEdits) parts.push('待同步 ' + device.pendingEdits + ' 项');
      if (device.lastError) parts.push('上次失败：' + device.lastError);
      if (device.protocol && device.protocol < 2) parts.push('旧版协议（可升级 App）');
      return parts.join(' · ');
    }).join('\n');
  };
  const refresh = () => api.status().then(show).catch(() => {});
  const toastError = error => {
    const message = String(error?.message || '').split('Error: ').at(-1);
    App.toast(/[\u4e00-\u9fff]/.test(message) ? message : '操作暂未完成，请重试', 'error');
  };
  const bind = (id, action, success) => field(id).addEventListener('click', async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const result = await action();
      if (result && success) App.toast(success);
    } catch (error) {
      toastError(error);
    } finally {
      button.disabled = false;
      await refresh();
    }
  });
  enabled.addEventListener('change', async () => {
    enabled.disabled = true;
    try { show(await api.enable(enabled.checked)); }
    catch (error) { toastError(error); await refresh(); }
    finally { enabled.disabled = false; }
  });
  bind('setWorkbenchSave', async () => {
    const state = await api.configure(host.value, token.value);
    token.value = '';
    host.value = shownHost = state.address;
    return true;
  }, '固定地址已保存');
  bind('setWorkbenchCopyAddress', api.copyAddress, '已复制同步地址');
  bind('setWorkbenchCopyPassword', api.copyPassword, '已复制同步密码');
  if (field('setWorkbenchCopyPairing') && api.copyPairingCode) {
    bind('setWorkbenchCopyPairing', api.copyPairingCode, '已复制一键配对口令（含地址与密码）');
  }
  bind('setWorkbenchRefresh', api.refresh, '天天基金已更新');
  bind('setWorkbenchOpenData', api.openData);
  bind('setWorkbenchExport', api.exportCsv, '已保存资产历史');
  refresh();
  setInterval(() => {
    if (field('page-settings')?.classList.contains('active')) refresh();
  }, 5000);
  document.querySelector('[data-page="settings"]')?.addEventListener('click', refresh);
}

document.addEventListener('DOMContentLoaded', () => {
  bindWorkbenchAssets();
  document.getElementById('setProvider').addEventListener('change', () => Settings.applyProvider());
  document.getElementById('setSave').addEventListener('click', () => Settings.saveAI());
  document.getElementById('setTest').addEventListener('click', () => Settings.testAI());
  document.getElementById('setGhSave').addEventListener('click', () => Settings.saveGh());
  document.getElementById('setAgentProfileSave').addEventListener('click', () => Settings.saveAgentProfile());
  document.getElementById('setZoteroTest').addEventListener('click', () => Settings.testZotero());
  document.getElementById('setZoteroSync').addEventListener('click', () => Settings.syncZotero());
  document.getElementById('setOpenDir').addEventListener('click', () => window.api.store.openDataDir());
  document.getElementById('setBackup').addEventListener('click', async () => {
    const dir = await window.api.store.backup();
    App.toast(`备份完成：${dir}`, 'ok');
  });
  /* 独立数据文件夹：切换位置 / 复制副本 / 还原 / 回默认 */
  document.getElementById('setDataSwitch').addEventListener('click', async () => {
    const dir = await window.api.dialog.pickDataFolder({ title: '选择新的数据文件夹', buttonLabel: '设为数据文件夹' });
    if (!dir) return;
    const r = await window.api.store.setDataDir(dir);
    if (!r || !r.ok) { App.toast((r && r.error) || '切换失败', 'error'); return; }
    App.toast(r.mode === 'migrate' ? `数据已迁到：${r.dir}` : `已挂载该文件夹里的数据：${r.dir}`, 'ok', 5000);
    await Settings.render();
  });
  document.getElementById('setDataCopy').addEventListener('click', async () => {
    const dir = await window.api.dialog.pickDataFolder({ title: '把数据复制到…', buttonLabel: '复制到此文件夹' });
    if (!dir) return;
    const r = await window.api.store.copyTo(dir);
    if (!r || !r.ok) { App.toast((r && r.error) || '复制失败', 'error'); return; }
    App.toast(`已复制 ${r.files} 个数据文件到：${r.dir}，整个文件夹可直接拷走`, 'ok', 5000);
  });
  document.getElementById('setDataRestore').addEventListener('click', async () => {
    if (!confirm('还原会用所选文件夹里的数据覆盖当前全部数据（包括设置与 AI 配置）。\n系统会先把当前数据自动备份到 backups 目录。\n\n确定继续？')) return;
    const dir = await window.api.dialog.pickDataFolder({ title: '选择要还原的数据文件夹', buttonLabel: '从此文件夹还原' });
    if (!dir) return;
    const r = await window.api.store.restoreFrom(dir);
    if (!r || !r.ok) { App.toast((r && r.error) || '还原失败', 'error'); return; }
    App.toast(`已还原 ${r.restored} 个数据文件；原数据备份在 ${r.backupDir}。即将刷新…`, 'ok', 6000);
    setTimeout(() => window.location.reload(), 1200);
  });
  document.getElementById('setDataReset').addEventListener('click', async () => {
    if (!confirm('切回默认数据目录？自定义文件夹里的数据不会删除，但软件将改为读取默认目录中的数据。')) return;
    const r = await window.api.store.resetDataDir();
    if (!r || !r.ok) { App.toast((r && r.error) || '操作失败', 'error'); return; }
    App.toast(`已切回默认目录：${r.dir}，即将刷新…`, 'ok', 5000);
    setTimeout(() => window.location.reload(), 1000);
  });
  document.getElementById('setNavVisible').addEventListener('change', (e) => {
    const input = e.target.closest('input[data-page]');
    if (input) Settings.saveNavVisibility(input.dataset.page, input.dataset.key, input.checked);
  });
  document.getElementById('setNavVisible').addEventListener('click', async (e) => {
    const button = e.target.closest('[data-move]');
    if (!button || button.disabled) return;
    const order = App.navPages().map(item => item.page);
    const from = Number(button.dataset.move);
    const to = from + Number(button.dataset.step);
    [order[from], order[to]] = [order[to], order[from]];
    try {
      App.state.settings = await window.api.store.saveSettings({ navOrder: order });
      App.applyNavVisibility();
      Settings.renderNavVisibility(App.state.settings);
    } catch (error) { App.toast('排序保存失败。' + error.message, 'error'); }
  });
  document.getElementById('setStartupSave').addEventListener('click', async (e) => {
    const button = e.currentTarget;
    button.disabled = true;
    try {
      await window.api.store.saveSettings({
        startupPage: document.getElementById('setStartupPage').value,
        startupAnimation: document.getElementById('setStartupAnimation').checked
      });
      App.toast('已保存，下次启动生效', 'ok');
    } catch (error) {
      App.toast(`保存启动偏好失败：${error.message}`, 'error');
    } finally {
      button.disabled = false;
    }
  });
  document.getElementById('setLitFont').addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    document.querySelectorAll('#setLitFont .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
    Settings.saveLitFont(btn.dataset.f);
  });
  /* 桌面宠物事件 */
  document.getElementById('setPetEnabled').addEventListener('change', (e) => {
    Settings.savePet({ enabled: e.target.checked });
    App.toast(e.target.checked ? '桌面宠物已启用' : '桌面宠物已关闭', e.target.checked ? 'ok' : 'info');
  });
  document.getElementById('setAutoLaunch').addEventListener('change', async (e) => {
    const on = e.target.checked;
    try {
      const r = await window.api.app.setAutoLaunch(on);
      if (r && r.ok === false) throw new Error(r.error || '系统拒绝了自启动设置');
      if (on) {
        // 自启动后以宠物形态驻留：顺带把宠物打开，避免开机后没有任何承载
        await Settings.savePet({ enabled: true });
        document.getElementById('setPetEnabled').checked = true;
      }
      App.toast(on ? '已开机自启动，宠物会常驻桌面' : '已关闭开机自启动', on ? 'ok' : 'info');
    } catch (error) {
      e.target.checked = !on;
      App.toast(`自启动设置失败：${error.message || error}`, 'error');
    }
  });
  document.getElementById('setPetAvatar').addEventListener('change', (e) => {
    if (e.target.value === 'custom') { Settings.pickPetImage(); return; }
    Settings.savePet({ enabled: document.getElementById('setPetEnabled').checked, petConfig: { avatar: e.target.value } });
  });
  document.getElementById('setPetPosition').addEventListener('change', (e) => {
    Settings.savePet({ enabled: document.getElementById('setPetEnabled').checked, petConfig: { position: e.target.value } });
  });
  document.getElementById('setPetPick').addEventListener('click', () => Settings.pickPetImage());
});
