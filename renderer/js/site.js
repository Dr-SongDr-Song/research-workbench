'use strict';

/* ============ 我的主页：成果同步 + 站内预览 ============
   预览改用普通 iframe：它的视口尺寸天然跟随元素宽高，网页会按真实高度
   完整排版；而 Electron <webview> 的 guest WebContents 曾出现视口只有
   一百多像素、只画顶部一小条下方全白的问题，CDP 强行钉尺寸也不可靠。
   iframe 是跨域页面，拿不到 window.api，也不注入本应用的 preload。 */

const Site = {
  status: null,

  el(id) { return document.getElementById(id); },

  toast(msg, kind) {
    if (window.App && App.toast) App.toast(msg, kind || 'info', 4500);
  },

  async render() {
    if (!window.api || !window.api.site) return;
    try {
      const st = await window.api.site.status();
      this.status = st;
      const remote = st.site ? Object.keys(st.site).reduce((sum, k) => sum + (Number(st.site[k]) || 0), 0) : 0;
      this.el('siteLocalCount').textContent = st.achievements || 0;
      this.el('siteRemoteCount').textContent = remote;
      this.el('siteLastSync').textContent = st.lastSync
        ? new Date(st.lastSync).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
        : '—';
      this.el('siteDir').value = st.dir || '';
      this.el('siteUrl').value = st.url || '';
      this.el('siteAuto').checked = !!st.autoSync;

      let hint;
      if (!st.dirExists) hint = '网站文件夹找不到，点「选择网站文件夹」指定一下。';
      else if (st.lastError) hint = st.lastError;
      else if (!st.achievements) hint = '软件里还没有成果，先点「① 把主页已有成果导入软件」。';
      else hint = `已连上主页数据（${st.file || '—'}），可以点右上角「同步到主页」。`;
      this.el('siteHint').textContent = hint;
    } catch (e) {
      this.el('siteHint').textContent = `读取状态失败：${e.message}`;
    }
    this.loadView(false);
  },

  /* 只在地址变化或手动刷新时重新加载，避免每次切页都白屏一下。 */
  loadView(force) {
    const frame = this.el('siteFrame');
    if (!frame) return;
    const url = (this.status && this.status.url) || '';
    if (!/^https:\/\//.test(url)) return;
    if (!force && frame.getAttribute('src') === url) return;
    this.el('siteViewState').textContent = '加载中…';
    requestAnimationFrame(() => requestAnimationFrame(() => {
      frame.src = url;
    }));
  },

  async importFromSite() {
    const r = await window.api.site.importFromSite();
    if (!r.ok) { this.toast(`导入失败：${r.error}`, 'error'); return; }
    this.toast(r.imported ? `已把主页上的 ${r.imported} 条成果导入软件` : r.message, 'ok');
    await this.render();
    const ach = window.Achievements;
    if (ach && typeof ach.render === 'function' && App.state.activePage === 'achievements') ach.render();
  },

  async pickDir() {
    const r = await window.api.site.pickDir();
    if (r.canceled) return;
    if (!r.ok) { this.toast(`选择失败：${r.error || '未知错误'}`, 'error'); return; }
    this.toast('网站文件夹已设置', 'ok');
    await this.render();
  },

  async saveUrl() {
    const r = await window.api.site.setUrl(this.el('siteUrl').value);
    if (!r.ok) { this.toast(r.error, 'error'); return; }
    this.toast('主页地址已保存', 'ok');
    await this.render();
    this.loadView(true);
  },

  async syncNow() {
    const btn = this.el('siteSyncNow');
    btn.disabled = true;
    btn.textContent = '同步中…';
    try {
      const r = await window.api.site.sync();
      if (!r.ok) { this.toast(`同步失败：${r.error}`, 'error'); }
      else if (r.unchanged) { this.toast(r.message || '主页已是最新，无需改动', 'info'); }
      else {
        this.toast(`已同步：新增 ${r.added} 条、更新 ${r.updated} 条。网站文件已生成，发布一次后外网生效。`, 'ok');
      }
      await this.render();
    } catch (e) {
      this.toast(`同步失败：${e.message}`, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '同步到主页';
    }
  },

  async setAuto(enabled) {
    await window.api.site.setAuto(enabled);
    this.toast(enabled ? '自动同步已开启：成果一改动就会更新主页文件' : '自动同步已关闭', enabled ? 'ok' : 'info');
  }
};

window.Site = Site;

document.addEventListener('DOMContentLoaded', () => {
  const frame = document.getElementById('siteFrame');
  if (frame) {
    frame.addEventListener('load', () => {
      const s = document.getElementById('siteViewState');
      if (!s) return;
      // 初始 about:blank 也会触发 load，别把它当成主页加载完成。
      s.textContent = /^https:\/\//.test(frame.src) ? '已显示' : '加载中…';
    });
    frame.addEventListener('error', () => {
      const s = document.getElementById('siteViewState');
      if (s) s.textContent = '加载失败，检查网络后点「刷新预览」';
    });
  }

  const on = (id, event, fn) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener(event, fn);
  };
  on('siteImport', 'click', () => Site.importFromSite());
  on('sitePickDir', 'click', () => Site.pickDir());
  on('siteSaveUrl', 'click', () => Site.saveUrl());
  on('siteSyncNow', 'click', () => Site.syncNow());
  on('siteReload', 'click', () => Site.loadView(true));
  on('siteNewWindow', 'click', () => window.api.site.openWindow());
  on('siteAuto', 'change', (e) => Site.setAuto(e.target.checked));
  on('siteOpenBrowser', 'click', async () => {
    await window.api.site.openPublish();
    Site.toast('已打开主页。若刚同步完还没看到新成果，在 WorkBuddy 里重新发布一次网站即可。', 'info');
  });
});
