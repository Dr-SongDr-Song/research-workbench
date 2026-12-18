'use strict';

/**
 * 本地数据存储层
 * 每个数据域一个 JSON 文件，保存在 Electron userData/data 目录下，
 * 全部数据严格本地存储。写入采用「临时文件 + 原子重命名」，避免损坏。
 */
const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const assets = require('./asset-storage');

const DOMAINS = ['tasks', 'projects', 'literature', 'inspirations', 'reports', 'githubSubs', 'agentTasks', 'activity', 'settings', 'timeLogs', 'dailyPlans', 'dailyTemplates', 'weeklyTemplates', 'fitnessPlans', 'fitnessLogs', 'assistantSessions', 'assistantMessages', 'litCollections', 'litRelations', 'achievements', 'pmProjects', 'pmFiles', 'monthlyFinances', 'dailyFinances', 'submissions'];

const memoryCache = {};
let dirCache = null;

/* 写入订阅：只通知主进程内部服务（如提醒引擎），不改动任何数据结构与写入流程 */
const writeListeners = new Set();

function onWrite(fn) {
  if (typeof fn === 'function') writeListeners.add(fn);
  return () => writeListeners.delete(fn);
}

function emitWrite(domain, action, record) {
  if (!writeListeners.size) return;
  writeListeners.forEach((fn) => {
    try { fn(domain, action, record); } catch (e) { /* 订阅者异常不得影响写入 */ }
  });
}

/** 自定义数据目录指针文件：写在 userData 下，切换后重启依然生效 */
function pointerPath() {
  return path.join(app.getPath('userData'), 'data-dir.txt');
}

function defaultDataDir() {
  const dir = path.join(app.getPath('userData'), 'data');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** 当前数据目录：优先使用用户指定的独立文件夹，否则回落到默认 userData/data */
function dataDir() {
  if (dirCache) return dirCache;
  try {
    const custom = fs.readFileSync(pointerPath(), 'utf-8').trim();
    if (custom && fs.existsSync(custom) && fs.statSync(custom).isDirectory()) {
      dirCache = custom;
      return dirCache;
    }
  } catch (e) { /* 指针缺失或损坏时回落到默认目录 */ }
  dirCache = defaultDataDir();
  return dirCache;
}

function clearCache() {
  Object.keys(memoryCache).forEach((k) => delete memoryCache[k]);
  dirCache = null;
}

function fileFor(domain) {
  return path.join(dataDir(), `${domain}.json`);
}

function ensureDomain(domain) {
  if (!DOMAINS.includes(domain)) throw new Error(`未知数据域: ${domain}`);
}

function load(domain) {
  ensureDomain(domain);
  if (memoryCache[domain]) return memoryCache[domain];
  const fp = fileFor(domain);
  let data = [];
  if (fs.existsSync(fp)) {
    try {
      const raw = fs.readFileSync(fp, 'utf-8');
      data = raw.trim() ? JSON.parse(raw) : [];
    } catch (e) {
      console.error(`[store] 读取 ${domain} 失败，已备份损坏文件并使用空数据:`, e.message);
      try {
        fs.copyFileSync(fp, `${fp}.corrupt-${Date.now()}.bak`);
      } catch (bakErr) { /* 备份失败不阻塞启动 */ }
      data = [];
    }
  }
  memoryCache[domain] = data;
  return data;
}

function persist(domain) {
  const data = memoryCache[domain] || [];
  const fp = fileFor(domain);
  const tmp = `${fp}.${process.pid}.${crypto.randomUUID().slice(0, 8)}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tmp, fp);
  } finally {
    if (fs.existsSync(tmp)) {
      try { fs.unlinkSync(tmp); } catch (e) { /* 忽略清理失败 */ }
    }
  }
}

function newId() {
  return crypto.randomUUID();
}

/* ---------------- 通用 CRUD ---------------- */

function list(domain) {
  return load(domain);
}

function get(domain, id) {
  return load(domain).find((x) => x.id === id) || null;
}

function create(domain, record) {
  const listRef = load(domain);
  const item = { id: newId(), createdAt: new Date().toISOString(), ...record };
  listRef.push(item);
  persist(domain);
  emitWrite(domain, 'create', item);
  return item;
}

function update(domain, id, patch) {
  const listRef = load(domain);
  const idx = listRef.findIndex((x) => x.id === id);
  if (idx === -1) return null;
  const previous = listRef[idx];
  listRef[idx] = { ...previous, ...patch, updatedAt: new Date().toISOString() };
  try {
    persist(domain);
  } catch (error) {
    listRef[idx] = previous;
    throw error;
  }
  emitWrite(domain, 'update', listRef[idx]);
  return listRef[idx];
}

function remove(domain, id) {
  const listRef = load(domain);
  const idx = listRef.findIndex((x) => x.id === id);
  if (idx === -1) return false;
  listRef.splice(idx, 1);
  persist(domain);
  emitWrite(domain, 'remove', { id });
  return true;
}

/** 批量创建（单次持久化，降低 IPC 与磁盘写入次数） */
function batchCreate(domain, records) {
  const listRef = load(domain);
  const created = (records || []).map((r) => {
    const item = { id: newId(), createdAt: new Date().toISOString(), ...r };
    listRef.push(item);
    return item;
  });
  if (created.length) {
    persist(domain);
    emitWrite(domain, 'batch', created);
  }
  return created;
}

/** 按唯一键 upsert（如 zoteroKey）：存在则更新并返回 {created:false}，否则创建 */
function upsertBy(domain, keyField, record) {
  const listRef = load(domain);
  const key = record[keyField];
  const idx = key !== undefined && key !== null && key !== '' ? listRef.findIndex((x) => x[keyField] === key) : -1;
  if (idx >= 0) {
    listRef[idx] = { ...listRef[idx], ...record, updatedAt: new Date().toISOString() };
    persist(domain);
    emitWrite(domain, 'update', listRef[idx]);
    return { item: listRef[idx], created: false };
  }
  const item = { id: newId(), createdAt: new Date().toISOString(), ...record };
  listRef.push(item);
  persist(domain);
  emitWrite(domain, 'create', item);
  return { item, created: true };
}

/* ---------------- 设置 ---------------- */

function getSettings() {
  const s = load('settings');
  if (!s || s.length === 0) return {};
  return s[0];
}

function saveSettings(patch) {
  const cur = getSettings();
  const merged = { ...cur, ...patch };
  const listRef = load('settings');
  if (listRef.length === 0) {
    listRef.push({ id: 'settings', ...merged });
  } else {
    listRef[0] = { ...listRef[0], ...merged };
  }
  persist('settings');
  return listRef[0];
}

/* ---------------- 数据目录工具 ---------------- */

function getDataDirPath() {
  return dataDir();
}

/* ---------------- 成果证明材料（随数据文件夹一起复制 / 还原） ---------------- */

const ATTACH_DIR = 'achievements-files';

function attachmentDir() {
  const dir = path.join(dataDir(), ATTACH_DIR);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function safeAttachmentRel(stored) {
  const rel = String(stored || '');
  if (!rel.startsWith(`${ATTACH_DIR}/`) || rel.includes('..') || rel.includes('\\')) {
    throw new Error('无效的附件路径');
  }
  return rel;
}

/** 把外部文件复制进数据目录，返回可随数据文件夹迁移的相对路径记录 */
function addAttachmentFiles(filePaths) {
  const paths = (filePaths || []).map((p) => String(p || '')).filter((p) => fs.existsSync(p) && fs.statSync(p).isFile());
  for (const p of paths) {
    if (fs.statSync(p).size > 50 * 1024 * 1024) throw new Error(`${path.basename(p)} 超过 50MB，请先压缩后再上传`);
  }
  const dir = attachmentDir();
  return paths.map((p) => {
    const name = path.basename(p);
    const ext = path.extname(name).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 12);
    const filename = `${crypto.randomUUID()}${ext}`;
    fs.copyFileSync(p, path.join(dir, filename));
    return { name, stored: `${ATTACH_DIR}/${filename}`, size: fs.statSync(p).size, addedAt: new Date().toISOString() };
  });
}

function removeAttachment(stored) {
  const fp = path.join(dataDir(), safeAttachmentRel(stored));
  if (fs.existsSync(fp) && fs.statSync(fp).isFile()) fs.unlinkSync(fp);
  return true;
}

function attachmentPath(stored) {
  return path.join(dataDir(), safeAttachmentRel(stored));
}

/** 复制附件目录（平铺文件）；replace=true 时先清空目标，保证还原结果与副本一致 */
function copyFileDirectory(srcRoot, destRoot, name, replace) {
  const src = path.join(srcRoot, name);
  const dest = path.join(destRoot, name);
  const clearDest = () => {
    if (!fs.existsSync(dest)) return;
    fs.readdirSync(dest).forEach((f) => {
      const fp = path.join(dest, f);
      if (fs.statSync(fp).isFile()) fs.unlinkSync(fp);
    });
  };
  if (!fs.existsSync(src)) { if (replace) clearDest(); return 0; }
  fs.mkdirSync(dest, { recursive: true });
  if (replace) clearDest();
  let count = 0;
  fs.readdirSync(src).forEach((f) => {
    const fp = path.join(src, f);
    if (!fs.statSync(fp).isFile()) return;
    fs.copyFileSync(fp, path.join(dest, f));
    count += 1;
  });
  return count;
}

function syncPowerMonitorPointer(dir) {
  try {
    const base = path.join(process.env.LOCALAPPDATA || '', 'WorkbenchPower');
    const target = path.join(dir || dataDir(), 'power-monitor');
    fs.mkdirSync(target, { recursive: true });
    if (fs.existsSync(base)) {
      fs.writeFileSync(path.join(base, 'data-dir.txt'), target, 'utf-8');
    }
  } catch (e) { /* 忽略采集器指针同步异常 */ }
}

function copyAttachments(srcRoot, destRoot, { replace = true } = {}) {
  const attachments = copyFileDirectory(srcRoot, destRoot, ATTACH_DIR, replace);
  copyFileDirectory(srcRoot, destRoot, 'project-versions', replace);
  copyFileDirectory(srcRoot, destRoot, 'power-monitor', replace);
  return attachments;
}

function backupAll() {
  const dir = dataDir();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const backupDir = path.join(app.getPath('userData'), 'backups', `backup-${stamp}`);
  fs.mkdirSync(backupDir, { recursive: true });
  DOMAINS.forEach((d) => {
    const fp = fileFor(d);
    if (fs.existsSync(fp)) fs.copyFileSync(fp, path.join(backupDir, `${d}.json`));
  });
  copyAttachments(dir, backupDir, { replace: false });
  assets.copyBetween(dir, backupDir);
  // 滚动保留最近 10 份自动备份，避免长期使用占满磁盘
  try {
    const backupsRoot = path.join(app.getPath('userData'), 'backups');
    const folders = fs.readdirSync(backupsRoot)
      .filter((name) => name.startsWith('backup-'))
      .sort()
      .reverse();
    for (const stale of folders.slice(10)) {
      fs.rmSync(path.join(backupsRoot, stale), { recursive: true, force: true });
    }
  } catch (e) { /* 清理失败不影响本次备份 */ }
  return backupDir;
}

/**
 * 切换数据目录到用户指定的独立文件夹。
 * - 空文件夹：把现有数据整体迁移（复制）过去；
 * - 已有数据文件的文件夹：直接挂载（相当于把拷回来的文件夹接回来用）。
 * 原目录数据一律保留，不删除；指针写入 userData，重启后仍生效。
 */
function setDataDir(targetDir) {
  const dir = path.resolve(String(targetDir || ''));
  if (!dir || dir === path.resolve('')) throw new Error('无效的文件夹路径');
  fs.mkdirSync(dir, { recursive: true });
  const cur = dataDir();
  if (path.resolve(cur) !== dir) {
    const hasData = DOMAINS.some((d) => fs.existsSync(path.join(dir, `${d}.json`))) ||
      fs.existsSync(path.join(assets.rootFor(dir), 'asset-history.sqlite'));
    let mode = 'mount';
    if (!hasData) {
      DOMAINS.forEach((d) => {
        const src = path.join(cur, `${d}.json`);
        if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dir, `${d}.json`));
      });
      copyAttachments(cur, dir, { replace: false });
      assets.copyBetween(cur, dir);
      mode = 'migrate';
    }
    fs.writeFileSync(pointerPath(), dir, 'utf-8');
    clearCache();
    syncPowerMonitorPointer(dir);
    return { dir, mode };
  }
  return { dir, mode: 'unchanged' };
}

/** 切回默认的 userData/data 目录（自定义文件夹内的数据仍保留） */
function resetDataDir() {
  try { fs.unlinkSync(pointerPath()); } catch (e) { /* 指针不存在时忽略 */ }
  clearCache();
  const d = dataDir();
  syncPowerMonitorPointer(d);
  return d;
}

/** 把当前数据完整复制成一个可拷走、可拷回的独立文件夹 */
function copyToFolder(targetDir) {
  const dir = path.resolve(String(targetDir || ''));
  const src = dataDir();
  if (path.resolve(src) === dir) throw new Error('目标文件夹就是当前数据目录，无需复制');
  fs.mkdirSync(dir, { recursive: true });
  let files = 0;
  DOMAINS.forEach((d) => {
    const fp = path.join(src, `${d}.json`);
    if (fs.existsSync(fp)) { fs.copyFileSync(fp, path.join(dir, `${d}.json`)); files += 1; }
  });
  const attachments = copyAttachments(src, dir, { replace: false });
  assets.copyBetween(src, dir);
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({
    app: 'grad-research-workbench',
    version: app.getVersion(),
    exportedAt: new Date().toISOString(),
    domains: DOMAINS,
    attachments
  }, null, 2), 'utf-8');
  return { dir, files, attachments };
}

/**
 * 从独立文件夹全量还原：先自动备份当前数据，再用文件夹里的 json 覆盖当前数据目录。
 * 文件夹里没有的域会清空，保证还原结果与备份时一致。
 */
function restoreFromFolder(sourceDir) {
  const dir = path.resolve(String(sourceDir || ''));
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error('所选文件夹不存在');
  const dest = dataDir();
  if (path.resolve(dest) === dir) throw new Error('不能从当前数据目录还原到自身');
  const found = DOMAINS.filter((d) => fs.existsSync(path.join(dir, `${d}.json`)));
  if (!found.length) throw new Error('该文件夹里没有找到可还原的数据文件');
  // 写入前先全部校验，避免还原到一半才发现文件损坏
  found.forEach((d) => {
    const raw = fs.readFileSync(path.join(dir, `${d}.json`), 'utf-8').trim();
    if (raw) {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) throw new Error(`${d}.json 内容不是数组，已取消还原`);
    }
  });
  const backupDir = backupAll();
  assets.copyBetween(dir, dest);
  DOMAINS.forEach((d) => {
    const src = path.join(dir, `${d}.json`);
    const dst = path.join(dest, `${d}.json`);
    if (fs.existsSync(src)) fs.copyFileSync(src, dst);
    else if (fs.existsSync(dst)) fs.unlinkSync(dst);
  });
  const attachments = copyAttachments(dir, dest, { replace: true });
  clearCache();
  return { dir, restored: found.length, backupDir, attachments };
}

/* ---------------- 统计（看板用） ---------------- */

function localDateKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function taskStats() {
  const tasks = load('tasks');
  const today = localDateKey();
  const stats = {
    total: tasks.length,
    todo: 0, doing: 0, done: 0,
    doneToday: 0,
    overdue: 0,
    byPriority: { high: 0, medium: 0, low: 0 },
    last7Days: []
  };
  const dayMap = {};
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000);
    const key = localDateKey(d);
    dayMap[key] = { date: key, done: 0, created: 0 };
  }
  tasks.forEach((t) => {
    stats[t.status] = (stats[t.status] || 0) + 1;
    stats.byPriority[t.priority] = (stats.byPriority[t.priority] || 0) + 1;
    if (t.dueDate && t.dueDate < today && t.status !== 'done') stats.overdue += 1;
    const doneDate = t.completedAt ? localDateKey(new Date(t.completedAt)) : '';
    if (t.status === 'done' && doneDate === today) stats.doneToday += 1;
    const createdKey = t.createdAt ? localDateKey(new Date(t.createdAt)) : '';
    if (dayMap[createdKey]) dayMap[createdKey].created += 1;
    if (dayMap[doneDate] && t.status === 'done') dayMap[doneDate].done += 1;
  });
  stats.last7Days = Object.keys(dayMap).sort().map((k) => dayMap[k]);
  stats.doneRate = stats.total ? Math.round((stats.done / stats.total) * 100) : 0;
  return stats;
}

module.exports = {
  DOMAINS,
  onWrite,
  list, get, create, update, remove, batchCreate, upsertBy,
  getSettings, saveSettings,
  getDataDirPath, backupAll,
  setDataDir, resetDataDir, copyToFolder, restoreFromFolder,
  addAttachmentFiles, removeAttachment, attachmentPath,
  taskStats,
  dataDir,
  syncPowerMonitorPointer
};
