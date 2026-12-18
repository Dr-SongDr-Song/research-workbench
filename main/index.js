'use strict';

const { app, BrowserWindow, shell, Menu, Tray, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const { setLoginItem } = require('./profile');
const { registerIpc } = require('./ipc');
const petWindow = require('./pet-window');
const { recoverMainWindow, quitAfterMainClosed } = require('./app-lifecycle');
const store = require('./store');
const reminder = require('./reminder-service');
const siteSync = require('./site-sync');
const siteView = require('./site-view');
const workbenchSync = require('./workbench-sync');

let mainWindow = null;
let isQuitting = false;
let tray = null;

/* ---------- 最小化到托盘（右下角常驻） ---------- */
function trayIcon() {
  const base = path.join(__dirname, '..', 'renderer', 'assets', 'brand');
  const candidates = process.platform === 'win32'
    ? ['app-icon.ico', 'app-icon-256.png', 'app-icon.png']
    : ['app-icon-256.png', 'app-icon.png'];
  for (const name of candidates) {
    const image = nativeImage.createFromPath(path.join(base, name));
    if (!image.isEmpty()) return image;
  }
  return null;
}

function ensureTray() {
  if (tray && !tray.isDestroyed()) return tray;
  const image = trayIcon();
  // 图标缺失时宁可不最小化，也不能让用户找不到窗口
  if (!image) return null;
  try {
    tray = new Tray(image);
  } catch (error) {
    console.error('[tray] 创建托盘图标失败:', error.message);
    tray = null;
    return null;
  }
  tray.setToolTip('科研工作台');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '显示主窗口', click: () => showMainWindow() },
    { label: '重启科研工作台', click: () => { isQuitting = true; app.relaunch(); app.quit(); } },
    { type: 'separator' },
    { label: '退出科研工作台', click: () => { isQuitting = true; app.quit(); } }
  ]));
  tray.on('click', () => showMainWindow());
  tray.on('double-click', () => showMainWindow());
  return tray;
}

function showMainWindow() {
  mainWindow = recoverMainWindow(mainWindow, createWindow);
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

// Windows 透明窗口支持（桌面宠物悬浮球需要；enable-transparent-visuals 为透明必需，
// 注意不要加 disable-gpu-compositing——部分 Win 环境强制软件合成会致透明窗口整窗不渲染）
if (process.platform === 'win32') {
  app.commandLine.appendSwitch('enable-transparent-visuals');
}

// 界面源码的「最新修改时间」。用户再点一次桌面图标时，如果样式/脚本被改过，
// 就强制重载页面；否则单实例锁只会把旧窗口叫到前台，磁盘上的新界面一直看不到
//（这正是「改了半天，界面还是老样子」的原因）。没有改动时绝不刷新，不打断输入。
function sourceStamp() {
  let max = 0;
  const scan = (dir) => {
    try {
      for (const name of fs.readdirSync(dir)) {
        if (name === 'assets' || name === 'vendor') continue;
        const fp = path.join(dir, name);
        const st = fs.statSync(fp);
        if (st.isDirectory()) scan(fp);
        else if (/\.(html|css|js)$/.test(name)) max = Math.max(max, st.mtimeMs);
      }
    } catch (e) { /* 扫描失败按「没变化」处理 */ }
  };
  scan(path.join(__dirname, '..', 'renderer'));
  return max;
}
let lastSourceStamp = sourceStamp();

// 单实例锁：防止重复启动产生多个应用进程/多个桌面宠物窗口（Windows 尤其关键）
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    // 正常情况唤起现有主窗口；若旧进程只剩悬浮球，则重建主窗口自恢复。
    mainWindow = recoverMainWindow(mainWindow, createWindow);
    const stamp = sourceStamp();
    if (stamp > lastSourceStamp) {
      lastSourceStamp = stamp;
      if (mainWindow && !mainWindow.isDestroyed()) {
        try { mainWindow.webContents.reloadIgnoringCache(); } catch (e) { /* 忽略 */ }
      }
    }
    if (mainWindow && !mainWindow.isDestroyed()) showMainWindow();
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    // 放宽最小窗宽，让 900~1100px 的小屏 / 分屏也能使用响应式布局
    minWidth: 900,
    minHeight: 600,
    title: '科研工作台',
    // 统一后的应用图标（窗口标题栏与任务栏）；文件缺失时 Electron 会回退到默认图标
    icon: path.join(__dirname, '..', 'renderer', 'assets', 'brand', 'app-icon.ico'),
    backgroundColor: '#f2f3f7',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      // 「我的主页」用 <webview> 内嵌线上站点。webview 是独立 WebContents，
      // 不指定 preload 属性就不会注入本应用的 preload，远程页拿不到 window.api。
      webviewTag: true
    }
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  // 外部链接用系统浏览器打开
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  // 导航白名单：主窗口只允许停留在自身页面。
  // 缺这一层时，渲染层里带 href 的链接（如文献 DOI）会在应用窗口内直接跳转，
  // 白屏的同时把外部站点的 JS 放进带 window.api 的上下文里。
  // 注意：判定必须是"精确等于入口页"，不能用 includes('/renderer/') 这类子串匹配——
  // 裸 DOI 会被相对解析成 file:///.../renderer/10.1016/j.xxx，子串匹配会放行它。
  const entryUrl = path.join(__dirname, '..', 'renderer', 'index.html');
  let entryFileUrl = '';
  mainWindow.webContents.on('will-navigate', (event, target) => {
    const bare = String(target).split('#')[0].split('?')[0];
    if (!entryFileUrl) {
      try { entryFileUrl = require('url').pathToFileURL(entryUrl).toString().split('#')[0].split('?')[0]; } catch (e) { entryFileUrl = ''; }
    }
    const decode = (value) => { try { return decodeURIComponent(value); } catch (e) { return value; } };
    if (entryFileUrl && decode(bare) === decode(entryFileUrl)) return;
    event.preventDefault();
    if (target.startsWith('http://') || target.startsWith('https://')) shell.openExternal(target);
  });

  // 最小化或点右上角关闭（×）后缩进右下角托盘：任务栏不再占位，后台同步与提醒继续运行。
  // 真正退出需右键托盘图标选「退出科研工作台」。托盘建不起来时不拦截，避免找不到应用。
  if (process.platform !== 'darwin') {
    mainWindow.on('minimize', () => {
      if (!ensureTray()) return;
      mainWindow.hide();
    });
    mainWindow.on('close', (event) => {
      if (isQuitting) return;
      if (!ensureTray()) return;
      event.preventDefault();
      mainWindow.hide();
    });
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
    // Windows 不采用 macOS 的“关窗不退应用”语义。悬浮球必须随主窗口关闭，
    // 否则旧进程会继续持有单实例锁，下一次启动无法创建主窗口。
    if (!isQuitting) quitAfterMainClosed(process.platform, petWindow, app);
  });

  return mainWindow;
}

if (gotLock) {
  app.whenReady().then(() => {
    // 去掉 Electron 自带的英文默认菜单栏（File / Edit / View / Window / Help）。
    // macOS 的菜单栏属于系统顶部，保留；Windows / Linux 隐藏后窗口更干净。
    if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
    registerIpc();
    workbenchSync.start().catch(() => {});
    createWindow();
    // 若设置开启桌面宠物 → 恢复系统级悬浮球（独立于主窗口）
    try {
      const st = store.getSettings();
      if (st.petEnabled) petWindow.createPetWindow();
      // 开机自启动：每次启动按设置重新应用登录项，避免系统侧状态漂移
      setLoginItem(st.autoLaunch === true);
    } catch (e) { console.error('[pet] 恢复桌面宠物失败:', e); /* 恢复失败不影响启动 */ }

    // 陪伴式提醒：常驻主进程，由桌面宠物气泡承载展示与交互
    try { reminder.start(); } catch (e) { console.error('[reminder] 启动失败:', e); }

    // Phone agenda edits run inside the main process and share the existing store.
    try { require('./agenda-bridge').start(); }
    catch (error) { console.error('[agenda-bridge] 启动失败:', error.message); }

    // 内嵌「我的主页」的白名单：webview 只在指定站点内导航。
    // 主窗口本身的 will-navigate 白名单不受影响（仍是只允许 file:// 入口页）。
    app.on('web-contents-created', (event, contents) => {
      if (contents.getType() !== 'webview') return;
      // 内嵌网页的视口曾与 <webview> 元素尺寸不同步，导致只绘制顶部一小条。
      // 交给 site-view 用 CDP 钉死视口并关闭网站滚动淡入；渲染层会上报实际尺寸。
      siteView.attach(contents);
      const allowed = (target) => {
        try {
          const origin = new URL(String(target)).origin;
          const allowedOrigins = new Set();
          try {
            const cfgUrl = siteSync.getConfig && siteSync.getConfig().url;
            if (cfgUrl) allowedOrigins.add(new URL(String(cfgUrl)).origin);
          } catch (e) { /* 忽略无效自定义地址 */ }
          return allowedOrigins.has(origin);
        } catch (e) { return false; }
      };
      const guard = (e, target) => {
        if (allowed(target)) return;
        e.preventDefault();
        if (/^https?:\/\//.test(String(target))) shell.openExternal(String(target));
      };
      contents.on('will-navigate', guard);
      contents.on('will-redirect', guard);
      contents.setWindowOpenHandler(({ url }) => {
        if (/^https?:\/\//.test(String(url))) shell.openExternal(String(url));
        return { action: 'deny' };
      });
    });

    // 成果自动同步：只在 achievements 内容真的变化时写网站数据文件。
    try { siteSync.startAuto(); } catch (e) { console.error('[site] 自动同步启动失败:', e); }

    app.on('activate', () => {
      // macOS 可能只剩悬浮球窗口；不能用 getAllWindows().length 判断主窗口是否存在。
      mainWindow = recoverMainWindow(mainWindow, createWindow);
    });
  });

  app.on('window-all-closed', () => {
    petWindow.destroyPetWindow();
    reminder.stop();
    siteSync.stopAuto();
    if (process.platform !== 'darwin') app.quit();
  });

  // 覆盖 Cmd+Q、系统退出、更新退出等不经过 mainWindow.closed 的路径。
  let quitCleaned = false;
  app.on('before-quit', (event) => {
    isQuitting = true;
    if (tray && !tray.isDestroyed()) { tray.destroy(); tray = null; }
    petWindow.destroyPetWindow();
    reminder.stop();
    siteSync.stopAuto();
    if (quitCleaned) return;
    event.preventDefault();
    quitCleaned = true;
    Promise.race([
      Promise.resolve(workbenchSync.stop()).catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, 3000))
    ]).finally(() => {
      try { app.releaseSingleInstanceLock(); } catch (e) { /* ignore */ }
      app.quit();
    });
  });
}

;(() => {
 const { ipcMain, shell } = require('electron');
 const powerDir = () => {
  const d = path.join(store.getDataDirPath(), 'power-monitor');
  try { fs.mkdirSync(d, { recursive: true }); } catch {}
  return d;
 };
 try { store.syncPowerMonitorPointer(); } catch {}
 const summaryCache = new Map();

 function summarizePowerCsv(day, text) {
  let prevT = 0, prevG = NaN;
  let durationSec = 0, cpuSec = 0, gpuSec = 0;
  let cpuWh = 0, gpuWh = 0;
  let cpuSum = 0, cpuCnt = 0, cpuPeak = NaN;
  let gpuSum = 0, gpuCnt = 0, gpuPeak = NaN;
  let samples = 0;
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
   const l = lines[i].trim();
   if (!/^\d{10},\d*,\d*$/.test(l)) continue;
   const parts = l.split(',');
   const t = +parts[0];
   const c = parts[1] ? (+parts[1]) / 1000 : NaN;
   const g = parts[2] ? (+parts[2]) / 1000 : NaN;
   samples++;
   if (Number.isFinite(c)) {
    cpuSum += c; cpuCnt++;
    cpuPeak = Number.isFinite(cpuPeak) ? Math.max(cpuPeak, c) : c;
   }
   if (Number.isFinite(g)) {
    gpuSum += g; gpuCnt++;
    gpuPeak = Number.isFinite(gpuPeak) ? Math.max(gpuPeak, g) : g;
   }
   if (prevT > 0) {
    const dt = t - prevT;
    if (dt > 0 && dt <= 15) {
     durationSec += dt;
     if (Number.isFinite(c)) {
      cpuWh += (c * dt) / 3600;
      cpuSec += dt;
     }
     if (Number.isFinite(g)) {
      const gW = Number.isFinite(prevG) ? (prevG + g) / 2 : g;
      gpuWh += (gW * dt) / 3600;
      gpuSec += dt;
     }
    }
   }
   prevT = t;
   prevG = g;
  }
  return {
   date: day,
   samples,
   durationSec,
   cpuSec,
   gpuSec,
   cpuWh,
   gpuWh,
   totalWh: cpuWh + gpuWh,
   cpuAvgW: cpuCnt ? cpuSum / cpuCnt : null,
   cpuPeakW: Number.isFinite(cpuPeak) ? cpuPeak : null,
   gpuAvgW: gpuCnt ? gpuSum / gpuCnt : null,
   gpuPeakW: Number.isFinite(gpuPeak) ? gpuPeak : null
  };
 }

 ipcMain.handle('meter:read', async (_, day, full) => {
  if (!/^\d{4}-\d\d-\d\d$/.test(day)) return '';
  const file = path.join(powerDir(), day + '.csv');
  try {
   if (full) return await fs.promises.readFile(file, 'utf8');
   const f = await fs.promises.open(file, 'r');
   try {
    const b = Buffer.alloc(128);
    await f.read(b, 0, 128, Math.max(0, (await f.stat()).size - 128));
    return b.toString().replace(/\0/g, '');
   } finally {
    await f.close();
   }
  } catch {
   return '';
  }
 });

 ipcMain.handle('meter:summary', async (_, limit = 60) => {
  const dir = powerDir();
  try {
   const names = (await fs.promises.readdir(dir))
    .filter(n => /^\d{4}-\d\d-\d\d\.csv$/.test(n))
    .sort()
    .reverse()
    .slice(0, Math.max(1, Math.min(365, Number(limit) || 60)));
   const out = [];
   for (const name of names) {
    const day = name.slice(0, 10);
    const file = path.join(dir, name);
    try {
     const st = await fs.promises.stat(file);
     const cached = summaryCache.get(day);
     if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
      out.push(cached.summary);
      continue;
     }
     const text = await fs.promises.readFile(file, 'utf8');
     const summary = summarizePowerCsv(day, text);
     summaryCache.set(day, { mtimeMs: st.mtimeMs, size: st.size, summary });
     out.push(summary);
    } catch {}
   }
   return out;
  } catch {
   return [];
  }
 });

 ipcMain.handle('meter:openDir', async () => {
  try {
   await shell.openPath(powerDir());
   return true;
  } catch {
   return false;
  }
 });

 const usageSummaryCache = new Map();

 function summarizeUsageCsv(day, text) {
  let prevT = 0, prevApp = '', prevIdle = 0;
  let activeSec = 0, idleSec = 0;
  const appSecs = new Map();
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
   const l = lines[i].trim();
   if (!l) continue;
   const c1 = l.indexOf(',');
   if (c1 <= 0) continue;
   const c2 = l.indexOf(',', c1 + 1);
   if (c2 <= 0) continue;
   const c3 = l.indexOf(',', c2 + 1);
   const t = +l.slice(0, c1);
   if (!Number.isFinite(t) || t < 1700000000) continue;
   const app = l.slice(c1 + 1, c2).trim() || 'unknown';
   const idle = l.slice(c2 + 1, c3 > 0 ? c3 : l.length).trim() === '1' ? 1 : 0;
   if (prevT > 0) {
    const dt = t - prevT;
    if (dt > 0 && dt <= 15) {
     if (prevIdle === 1 || prevApp === 'idle') {
      idleSec += dt;
     } else {
      activeSec += dt;
      appSecs.set(prevApp, (appSecs.get(prevApp) || 0) + dt);
     }
    }
   }
   prevT = t; prevApp = app; prevIdle = idle;
  }
  let topApp = null, topSec = 0;
  for (const [k, v] of appSecs.entries()) {
   if (v > topSec) { topSec = v; topApp = k; }
  }
  return {
   date: day,
   activeSec,
   idleSec,
   appCount: appSecs.size,
   topApp,
   topSec
  };
 }

 ipcMain.handle('usage:read', async (_, day, full) => {
  if (!/^\d{4}-\d\d-\d\d$/.test(day)) return '';
  const file = path.join(powerDir(), 'usage-' + day + '.csv');
  try {
   if (full) return await fs.promises.readFile(file, 'utf8');
   const f = await fs.promises.open(file, 'r');
   try {
    const b = Buffer.alloc(256);
    await f.read(b, 0, 256, Math.max(0, (await f.stat()).size - 256));
    return b.toString('utf8').replace(/\0/g, '');
   } finally {
    await f.close();
   }
  } catch {
   return '';
  }
 });

 ipcMain.handle('usage:summary', async (_, limit = 60) => {
  const dir = powerDir();
  try {
   const names = (await fs.promises.readdir(dir))
    .filter(n => /^usage-\d{4}-\d\d-\d\d\.csv$/.test(n))
    .sort()
    .reverse()
    .slice(0, Math.max(1, Math.min(365, Number(limit) || 60)));
   const out = [];
   for (const name of names) {
    const day = name.slice(6, 16);
    const file = path.join(dir, name);
    try {
     const st = await fs.promises.stat(file);
     const cached = usageSummaryCache.get(day);
     if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
      out.push(cached.summary);
      continue;
     }
     const text = await fs.promises.readFile(file, 'utf8');
     const summary = summarizeUsageCsv(day, text);
     usageSummaryCache.set(day, { mtimeMs: st.mtimeMs, size: st.size, summary });
     out.push(summary);
    } catch {}
   }
   return out;
  } catch {
   return [];
  }
 });

 const https = require('https');
 ipcMain.handle('submissions:elsevierFetch', async (_, rawInput) => {
  const m = String(rawInput || '').match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  if (!m) return { ok: false, error: '未识别到有效的 Elsevier 追踪链接或 UUID' };
  const uuid = m[0].toLowerCase();
  const url = `https://tnlkuelk67.execute-api.us-east-1.amazonaws.com/tracker/${uuid}`;
  return new Promise((resolve) => {
   const req = https.get(url, { timeout: 12000, headers: { 'Accept': 'application/json', 'User-Agent': 'ResearchWorkbench/3.9' } }, (res) => {
    let body = '';
    res.setEncoding('utf8');
    res.on('data', (chunk) => { body += chunk; });
    res.on('end', () => {
     if (res.statusCode !== 200) {
      resolve({ ok: false, error: `Elsevier 接口返回 HTTP ${res.statusCode}（请确认 UUID 是否有效）` });
      return;
     }
     try {
      const data = JSON.parse(body);
      resolve({ ok: true, uuid, data });
     } catch {
      resolve({ ok: false, error: '解析 Elsevier 返回数据失败' });
     }
    });
   });
   req.on('timeout', () => { req.destroy(); resolve({ ok: false, error: '连接 Elsevier 超时，请稍后重试' }); });
   req.on('error', (err) => { resolve({ ok: false, error: `网络请求失败：${err.message}` }); });
  });
 });

 ipcMain.handle('submissions:elsevierWechatSync', async (_, rawUrl) => {
  const url = String(rawUrl || '').trim();
  if (!/^https:\/\/webapps\.elsevier\.cn\/st-wechat\//i.test(url)) {
   return { ok: false, error: '仅支持 webapps.elsevier.cn/st-wechat 链接' };
  }
  return new Promise((resolve) => {
   let settled = false;
   const finish = (res) => {
    if (settled) return;
    settled = true;
    clearInterval(timer);
    clearTimeout(timeout);
    resolve(res);
   };
   const win = new BrowserWindow({
    width: 980,
    height: 760,
    title: 'Elsevier 微信稿件追踪（完成页面验证后将自动同步）',
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false }
   });
   win.on('closed', () => finish({ ok: false, error: '窗口已关闭，未读取到最新状态' }));
   win.loadURL(url).catch((e) => {
    try { win.close(); } catch {}
    finish({ ok: false, error: '页面加载失败：' + e.message });
   });

   const extractScript = `(() => {
    const txt = (document.body && document.body.innerText) || '';
    if (!txt || !txt.includes('当前进度') || !txt.includes('Manuscript Number')) return null;
    const lines = txt.split(/\\r?\\n/).map(s => s.trim()).filter(Boolean);
    const after = (label) => {
     const i = lines.findIndex(l => l === label || l.startsWith(label));
     if (i < 0) return '';
     const same = lines[i].slice(label.length).replace(/^[:：\\s]+/, '').trim();
     return same || (lines[i + 1] || '');
    };
    const msId = after('Manuscript Number');
    const journal = after('期刊');
    const submitted = after('提交日期');
    const updated = after('更新时间');
    const status = after('当前进度');
    const completed = after('评审完成');
    const accepted = after('接受评审邀请');
    const invited = after('发出评审邀请');
    // Title is typically the longest line before '更新时间'
    const uIdx = lines.findIndex(l => l.startsWith('更新时间'));
    let title = '';
    if (uIdx > 0) {
     const cands = lines.slice(Math.max(0, uIdx - 4), uIdx).filter(l => l.length > 15 && !/同行评审|分享|ELSEVIER/i.test(l));
     if (cands.length) title = cands.join(' ');
    }
    return { title, journal, manuscriptId: msId, submitted, updated, status, completed, accepted, invited };
   })()`;

   const timer = setInterval(async () => {
    if (win.isDestroyed()) return;
    try {
     const data = await win.webContents.executeJavaScript(extractScript, true);
     if (data && data.manuscriptId && data.status) {
      setTimeout(() => { try { if (!win.isDestroyed()) win.close(); } catch {} }, 600);
      finish({ ok: true, data });
     }
    } catch {}
   }, 1200);

   const timeout = setTimeout(() => {
    try { if (!win.isDestroyed()) win.close(); } catch {}
    finish({ ok: false, error: '等待页面验证超时（3 分钟）' });
   }, 180000);
  });
 });
})();

