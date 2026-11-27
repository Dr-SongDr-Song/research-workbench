'use strict';

/**
 * 内嵌「我的主页」的视口修正。
 *
 * Electron <webview> 的 guest WebContents 视口尺寸有时与 <webview> 元素的
 * CSS 尺寸不同步（元素曾在 display:none 容器里时尤其常见）。表现为：网页
 * 只绘制顶部一百多像素、下方整片空白、右侧滚动条也只有一小截。
 *
 * 这里用 CDP 把 guest 视口显式钉成渲染层上报的元素尺寸，同时让网页进入
 * 「减少动态效果」模式（网站在该模式下会关闭滚动淡入、强制内容可见）。
 */
const state = {
  contents: null,
  dbg: null,
  attached: false,
  mediaReady: false,
  pending: null
};

function ensureDebugger() {
  if (state.attached && state.dbg) return true;
  if (!state.contents) return false;
  try {
    state.dbg = state.contents.debugger;
    state.dbg.attach('1.3');
    state.attached = true;
    return true;
  } catch (e) {
    state.attached = false;
    return false;
  }
}

function applyViewport(w, h) {
  if (!ensureDebugger()) return;
  state.dbg.sendCommand('Emulation.setDeviceMetricsOverride', {
    width: w, height: h, deviceScaleFactor: 1, mobile: false
  }).catch(() => { /* 忽略：渲染层的注入脚本仍会兜底显示内容 */ });
}

function sendMedia() {
  if (!ensureDebugger()) return;
  state.dbg.sendCommand('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }]
  }).then(() => {
    state.mediaReady = true;
    if (state.pending) {
      const p = state.pending;
      state.pending = null;
      applyViewport(p.w, p.h);
    }
  }).catch(() => { /* 渲染层的 SITE_PREVIEW_FIX 会兜底 */ });
}

/** 在 app 的 web-contents-created 里，对 type==='webview' 的 WebContents 调用一次。 */
function attach(contents) {
  state.contents = contents;
  state.dbg = null;
  state.attached = false;
  state.mediaReady = false;
  state.pending = null;
  sendMedia();
}

/** 渲染层上报 <webview> 元素的实际尺寸时调用；窗口缩放、切页都会重报。 */
function setViewport(width, height) {
  const w = Math.max(320, Math.min(3000, Math.round(Number(width) || 1100)));
  const h = Math.max(320, Math.min(3000, Math.round(Number(height) || 720)));
  if (!ensureDebugger()) return { ok: false, error: 'debugger 未就绪' };
  if (!state.mediaReady) {
    state.pending = { w, h };
    sendMedia();
    return { ok: true, queued: true, w, h };
  }
  applyViewport(w, h);
  return { ok: true, w, h };
}

let popup = null;

/** 兜底：独立窗口的视口永远正常。嵌入预览万一仍不理想，用户可一键切到这里。 */
function openWindow(url) {
  const target = String(url || '');
  if (!/^https:\/\//.test(target)) return { ok: false, error: '主页地址无效' };
  if (popup && !popup.isDestroyed()) { popup.focus(); return { ok: true, reused: true }; }
  const { BrowserWindow, shell } = require('electron');
  popup = new BrowserWindow({
    width: 1200, height: 820,
    title: '科研主页 · 预览',
    backgroundColor: '#ffffff',
    // 不设 preload：远程页面拿不到 window.api 和任何 Node 能力。
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true }
  });
  popup.loadURL(target);
  popup.webContents.setWindowOpenHandler(({ url: u }) => {
    if (/^https?:\/\//.test(String(u))) shell.openExternal(String(u));
    return { action: 'deny' };
  });
  popup.on('closed', () => { popup = null; });
  return { ok: true };
}

module.exports = { attach, setViewport, openWindow };
