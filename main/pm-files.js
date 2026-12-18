'use strict';

/**
 * 科研条目 · 本地文件夹服务（TagSpaces 式「只登记位置」）
 *
 * 设计约束：
 * 1. 条目只保存一个文件夹路径；文件永远留在原位置，不复制、不移动、不索引入库。
 * 2. 打开 / 定位文件前，校验该路径确实处于某个已登记条目的文件夹之内，
 *    并用 realpath 防符号链接穿越，堵住「任意路径打开」。
 * 3. 文件夹失效时只影响浏览，不影响条目里的进度记录；重新选目录即可恢复。
 */
const { dialog, shell, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const store = require('./store');
const records = require('../renderer/js/research-records');

/** 快捷入口上限：只做「常去目录」的索引，不做二级文件管理器 */
const SHORTCUT_LIMIT = 12;

function resolveSafe(value) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw) return '';
  try { return path.resolve(raw); } catch (e) { return ''; }
}

/** 所有已登记的文件夹根目录：科研条目用 folder，原科研项目用 path */
function registeredRoots() {
  const projectRoots = store.list('projects').map(item => item.path);
  const entryRoots = store.list('pmProjects').map(item => item.folder);
  return [...projectRoots, ...entryRoots].map(resolveSafe).filter(Boolean);
}

/** 目标文件是否落在某个已登记目录内（realpath 防穿越） */
function isWithinRegistered(filePath) {
  const full = resolveSafe(filePath);
  if (!full || !fs.existsSync(full)) return false;
  let actual;
  try { actual = fs.realpathSync(full); } catch (e) { return false; }
  return registeredRoots().some((root) => {
    if (!fs.existsSync(root)) return false;
    let rootReal;
    try { rootReal = fs.realpathSync(root); } catch (e) { return false; }
    const rel = path.relative(rootReal, actual);
    return rel !== '' && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
  });
}

function statOf(filePath) {
  try {
    const s = fs.statSync(filePath);
    return { size: s.size, mtime: s.mtime.toISOString() };
  } catch (e) {
    return { size: 0, mtime: '' };
  }
}

/** 保留给旧接口：批量选择文件（简化版界面已不再使用，不影响兼容） */
async function pickFiles() {
  const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
  const res = await dialog.showOpenDialog(win, {
    title: '选择要关联到项目的文件（可多选）',
    buttonLabel: '关联文件',
    properties: ['openFile', 'multiSelections']
  });
  if (res.canceled || !Array.isArray(res.filePaths) || !res.filePaths.length) return [];
  return res.filePaths.map((p) => {
    const full = path.resolve(p);
    return {
      path: full,
      name: path.basename(full),
      ext: path.extname(full).replace(/^\./, '').toLowerCase(),
      ...statOf(full)
    };
  });
}

async function openFile(filePath) {
  if (!isWithinRegistered(filePath)) return { ok: false, error: '这个文件不在已登记的文件夹里，请重新选择目录' };
  const full = resolveSafe(filePath);
  if (!fs.existsSync(full)) return { ok: false, error: '文件已不存在，可能移动过位置' };
  const err = await shell.openPath(full);
  return err ? { ok: false, error: err } : { ok: true };
}

function revealFile(filePath) {
  if (!isWithinRegistered(filePath)) return { ok: false, error: '这个文件不在已登记的文件夹里，请重新选择目录' };
  const full = resolveSafe(filePath);
  if (!fs.existsSync(full)) return { ok: false, error: '文件已不存在，可能移动过位置' };
  shell.showItemInFolder(full);
  return { ok: true };
}

function exists(filePath) {
  const full = resolveSafe(filePath);
  if (!full) return { ok: true, exists: false };
  return { ok: true, exists: fs.existsSync(full) };
}

function getEntry(key) {
  const [source, id] = String(key || '').split(':');
  if (!['pm', 'project'].includes(source) || !id) throw new Error('未找到科研条目');
  const domain = source === 'pm' ? 'pmProjects' : 'projects';
  const record = store.get(domain, id);
  if (!record) throw new Error('科研条目已不存在');
  return { item: records.entry(record, source), domain };
}

function saveNote(key, change) {
  const { item, domain } = getEntry(key);
  if (typeof change?.id !== 'string' || !change.id) throw new Error('缺少进度记录编号');
  return store.update(domain, item.id, records.notePatch(item.raw, item.source, change, new Date().toISOString()));
}

function inside(root, target) {
  const relative = path.relative(root, target);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

async function readFolder(key, requested = '') {
  try {
    const { item } = getEntry(key);
    if (!item.folder) throw new Error('请先关联文件夹');
    const location = path.resolve(item.folder);
    const folder = requested ? path.resolve(requested) : location;
    if (!inside(location, folder)) throw new Error('目录不在条目文件夹内');
    const [root, actual] = await Promise.all([fs.promises.realpath(location), fs.promises.realpath(folder)]);
    if (!inside(root, actual)) throw new Error('目录链接指向条目文件夹之外');
    const entries = await fs.promises.readdir(folder, { withFileTypes: true });
    const nodes = entries
      .filter(entry => !entry.name.startsWith('~$') && (entry.isDirectory() || entry.isFile()))
      .map(entry => ({
        name: entry.name,
        path: path.join(folder, entry.name),
        type: entry.isDirectory() ? 'dir' : 'file'
      }))
      .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name, 'zh-CN', { numeric: true }) : a.type === 'dir' ? -1 : 1));
    const files = nodes.filter(node => node.type === 'file');
    for (let start = 0; start < files.length; start += 32) {
      await Promise.all(files.slice(start, start + 32).map(async node => {
        try { node.mtime = (await fs.promises.stat(node.path)).mtime.toISOString(); } catch { /* 文件可能刚被移走 */ }
      }));
    }
    return { ok: true, path: folder, children: nodes };
  } catch (error) {
    const messages = { ENOENT: '目录不存在，磁盘可能离线或文件夹已移动', EACCES: '没有读取目录的权限', EPERM: '没有读取目录的权限', ENOTDIR: '所选路径不是文件夹' };
    return { ok: false, error: messages[error.code] || error.message };
  }
}

async function openFolder(key, sub = '') {
  const { item } = getEntry(key);
  if (!item.folder) return { ok: false, error: '请先关联文件夹' };
  const root = path.resolve(item.folder);
  let full = root;
  if (sub) {
    const target = resolveSafe(sub);
    if (!target || !inside(root, target)) return { ok: false, error: '这个位置不在条目文件夹内' };
    full = target;
  }
  if (!fs.existsSync(full)) return { ok: false, error: '文件夹已不存在，可能移动过位置' };
  const error = await shell.openPath(full);
  return error ? { ok: false, error } : { ok: true };
}

/* ---------- 快捷入口：只登记条目内的子目录位置，不复制、不移动任何内容 ---------- */

function shortcutList(record) {
  const raw = Array.isArray(record?.shortcuts) ? record.shortcuts : [];
  return raw
    .filter(sc => sc && typeof sc.rel === 'string' && sc.rel)
    .map(sc => ({
      id: String(sc.id || sc.rel),
      name: String(sc.name || path.basename(sc.rel)),
      rel: sc.rel,
      path: String(sc.path || ''),
      addedAt: sc.addedAt || ''
    }));
}

async function addShortcut(key, target) {
  const { item, domain } = getEntry(key);
  if (!item.folder) throw new Error('请先给条目关联文件夹');
  const full = resolveSafe(target);
  if (!full) throw new Error('没有指定要设为快捷入口的文件夹');
  const stat = await fs.promises.stat(full).catch(() => null);
  if (!stat || !stat.isDirectory()) throw new Error('这个位置不是有效的文件夹');
  let rootReal;
  let targetReal;
  try {
    [rootReal, targetReal] = await Promise.all([fs.promises.realpath(item.folder), fs.promises.realpath(full)]);
  } catch (error) {
    return Promise.reject(new Error(error.code === 'ENOENT' ? '文件夹已不存在，磁盘可能离线' : error.message));
  }
  if (!inside(rootReal, targetReal)) throw new Error('只能把条目文件夹内的目录设为快捷入口');
  const rel = path.relative(rootReal, targetReal);
  if (!rel) throw new Error('条目根目录本身就是入口，不用再设一个');
  const list = shortcutList(item.raw);
  if (list.some(sc => sc.rel === rel)) throw new Error('这个文件夹已经在快捷入口里了');
  if (list.length >= SHORTCUT_LIMIT) throw new Error('快捷入口最多 ' + SHORTCUT_LIMIT + ' 个，先移除不用的再添加');
  const next = [...list, {
    id: crypto.randomUUID(),
    name: path.basename(targetReal),
    rel,
    path: targetReal,
    addedAt: new Date().toISOString()
  }];
  return store.update(domain, item.id, { shortcuts: next });
}

/** 从系统选目录框挑一个子目录：默认落在条目根目录，选中后立刻登记并返回最新记录 */
async function pickShortcutFolder(key) {
  const { item } = getEntry(key);
  if (!item.folder) return { ok: false, error: '请先给条目关联文件夹' };
  const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
  const res = await dialog.showOpenDialog(win, {
    title: '选择条目内要设为快捷入口的文件夹',
    buttonLabel: '设为快捷入口',
    defaultPath: item.folder,
    properties: ['openDirectory']
  });
  if (res.canceled || !Array.isArray(res.filePaths) || !res.filePaths.length) return { ok: false, canceled: true };
  const chosen = res.filePaths[0];
  const record = await addShortcut(key, chosen);
  return { ok: true, record, path: chosen, name: path.basename(chosen) };
}

function removeShortcut(key, id) {
  const { item, domain } = getEntry(key);
  const list = shortcutList(item.raw);
  const next = list.filter(sc => sc.id !== id);
  if (next.length === list.length) throw new Error('这个快捷入口已经不存在了');
  return store.update(domain, item.id, { shortcuts: next });
}

/** 快捷入口失效后重新指定：仍然只允许指向条目文件夹内的子目录 */
async function relocateShortcut(key, id) {
  const { item, domain } = getEntry(key);
  if (!item.folder) throw new Error('请先给条目关联文件夹');
  const list = shortcutList(item.raw);
  const current = list.find(sc => sc.id === id);
  if (!current) throw new Error('这个快捷入口已经不存在了');
  const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
  const res = await dialog.showOpenDialog(win, {
    title: '重新指定「' + (current.name || current.rel) + '」指向的文件夹',
    buttonLabel: '重新定位',
    defaultPath: item.folder,
    properties: ['openDirectory']
  });
  if (res.canceled || !Array.isArray(res.filePaths) || !res.filePaths.length) return { ok: false, canceled: true };
  const chosen = res.filePaths[0];
  const stat = await fs.promises.stat(chosen).catch(() => null);
  if (!stat || !stat.isDirectory()) throw new Error('这个位置不是有效的文件夹');
  const [rootReal, targetReal] = await Promise.all([fs.promises.realpath(item.folder), fs.promises.realpath(chosen)]);
  if (!inside(rootReal, targetReal)) throw new Error('只能指向条目文件夹内的子目录');
  const rel = path.relative(rootReal, targetReal);
  if (!rel) throw new Error('条目根目录本身就是入口，不用再设一个');
  if (list.some(sc => sc.rel === rel && sc.id !== id)) throw new Error('另一个快捷入口已经指向这个文件夹了');
  const next = list.map(sc => (sc.id === id
    ? { ...sc, rel, path: targetReal, name: path.basename(targetReal), relocatedAt: new Date().toISOString() }
    : sc));
  return { ok: true, record: store.update(domain, item.id, { shortcuts: next }), name: path.basename(targetReal) };
}

/** 逐个校验快捷入口是否还在；条目换过位置时按相对子目录自动接上 */
async function shortcutStatus(key) {
  try {
    const { item } = getEntry(key);
    const root = item.folder ? path.resolve(item.folder) : '';
    const list = shortcutList(item.raw);
    const rows = await Promise.all(list.map(async sc => {
      const candidates = [];
      if (sc.path) candidates.push(path.resolve(sc.path));
      if (root) candidates.push(path.resolve(root, sc.rel));
      let found = '';
      for (const candidate of candidates) {
        if (root && !inside(root, candidate)) continue;
        const stat = await fs.promises.stat(candidate).catch(() => null);
        if (stat && stat.isDirectory()) { found = candidate; break; }
      }
      return {
        id: sc.id,
        name: sc.name,
        rel: sc.rel,
        path: found || (root ? path.resolve(root, sc.rel) : sc.path),
        ok: Boolean(found),
        relocated: Boolean(found) && Boolean(sc.path) && path.resolve(sc.path) !== found
      };
    }));
    return { ok: true, shortcuts: rows };
  } catch (error) {
    return { ok: false, error: error.message, shortcuts: [] };
  }
}

async function findFiles(key, query) {
  try {
    const { item } = getEntry(key);
    const term = String(query || '').trim().toLowerCase();
    if (!item.folder || !term) return { ok: true, files: [] };
    const root = path.resolve(item.folder);
    const pending = [root];
    const files = [];
    const deadline = Date.now() + 2500;
    let scanned = 0;
    let skipped = 0;
    while (pending.length && scanned < 20000 && files.length < 100 && Date.now() < deadline) {
      const folder = pending.pop();
      let entries;
      try { entries = await fs.promises.readdir(folder, { withFileTypes: true }); }
      catch (error) {
        if (folder === root) throw error;
        skipped++;
        continue;
      }
      for (const entry of entries) {
        if (++scanned > 20000 || files.length === 100 || Date.now() >= deadline) break;
        const full = path.join(folder, entry.name);
        if (entry.isDirectory()) pending.push(full);
        if (entry.isFile() && !entry.name.startsWith('~$') && entry.name.toLowerCase().includes(term)) {
          files.push({ name: entry.name, path: full, relative: path.relative(root, full), type: 'file' });
        }
      }
    }
    const limited = pending.length > 0 || scanned >= 20000 || files.length >= 100 || Date.now() >= deadline;
    return { ok: true, files, limited, skipped };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

module.exports = { pickFiles, openFile, revealFile, exists, saveNote, readFolder, openFolder, findFiles, addShortcut, removeShortcut, shortcutStatus, pickShortcutFolder, relocateShortcut };
