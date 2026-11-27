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
const store = require('./store');
const records = require('../renderer/js/research-records');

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

async function openFolder(key) {
  const { item } = getEntry(key);
  if (!item.folder) return { ok: false, error: '请先关联文件夹' };
  const error = await shell.openPath(item.folder);
  return error ? { ok: false, error } : { ok: true };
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

module.exports = { pickFiles, openFile, revealFile, exists, saveNote, readFolder, openFolder, findFiles };
