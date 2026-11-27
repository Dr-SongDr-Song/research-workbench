'use strict';

const fs = require('fs/promises');
const path = require('path');
const { randomUUID } = require('crypto');
const store = require('./store');

const VERSION_DIR = 'project-versions';

function projectFor(id) {
  const project = store.get('projects', id);
  if (!project) throw new Error('项目已不存在');
  return project;
}

function within(root, file) {
  const relative = path.relative(root, file);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

async function folderFor(project) {
  if (!project.path) return null;
  const folder = await fs.realpath(project.path);
  if (!(await fs.stat(folder)).isDirectory()) throw new Error('项目关联的位置不是文件夹');
  return folder;
}

async function sourceFile(root, relative) {
  if (!root || typeof relative !== 'string' || !relative || path.isAbsolute(relative)) throw new Error('无效的项目文件位置');
  const candidate = path.resolve(root, relative);
  if (!within(root, candidate)) throw new Error('文件在项目文件夹之外');
  const actual = await fs.realpath(candidate);
  if (!within(root, actual) || !(await fs.stat(actual)).isFile()) throw new Error('无法读取此项目文件');
  return actual;
}

async function listFiles(id) {
  const root = await folderFor(projectFor(id));
  if (!root) return [];
  const files = [];
  const folders = [''];
  while (folders.length) {
    const relative = folders.pop();
    const directory = path.join(root, relative);
    if (!within(root, await fs.realpath(directory))) throw new Error('项目文件夹已变更，请刷新后重试');
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const name = path.join(relative, entry.name);
      if (entry.isDirectory()) folders.push(name);
      else if (entry.isFile()) {
        const info = await fs.stat(path.join(root, name));
        files.push({ relative: name.split(path.sep).join('/'), modified: info.mtime.toISOString(), size: info.size });
      }
    }
  }
  return files.sort((a, b) => b.modified.localeCompare(a.modified) || a.relative.localeCompare(b.relative, 'zh-CN'));
}

async function assetPath(asset, project, dataRoot = store.getDataDirPath()) {
  if (!asset) throw new Error('找不到关联的文件位置');
  if (asset.sourceRelative) return sourceFile(await folderFor(project), asset.sourceRelative);
  if (!asset.snapshot) return asset.path;
  if (!/^[a-f0-9-]{36}(\.[a-z0-9]{1,15})?$/.test(asset.snapshot)) throw new Error('无效的版本记录');
  return path.join(dataRoot, VERSION_DIR, asset.snapshot);
}

async function pinFile(id, relative) {
  const project = projectFor(id);
  const source = await sourceFile(await folderFor(project), relative);
  const current = projectFor(id);
  const assets = current.assets || [];
  if (assets.some((asset) => asset.sourceRelative === relative)) return;
  const date = new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  store.update('projects', id, { assets: [...assets, {
    id: randomUUID(), sourceRelative: relative, original: relative, name: path.basename(source), date
  }] });
}

async function saveVersion(id, relative, label, note) {
  const project = projectFor(id);
  const name = String(label || '').trim();
  if (!name) throw new Error('请填写版本名称');
  const source = await sourceFile(await folderFor(project), relative);
  const dataRoot = store.getDataDirPath();
  const dir = path.join(dataRoot, VERSION_DIR);
  const ext = path.extname(source).toLowerCase();
  const versionId = randomUUID();
  const snapshot = versionId + (/^\.[a-z0-9]{1,15}$/.test(ext) ? ext : '');
  const copy = path.join(dir, snapshot);
  await fs.mkdir(dir, { recursive: true });
  try {
    const before = await fs.stat(source);
    await fs.copyFile(source, copy, require('fs').constants.COPYFILE_EXCL);
    const after = await fs.stat(source);
    if (before.size !== after.size || before.mtimeMs !== after.mtimeMs) throw new Error('文件正在保存，请稍后重试');
    if (store.getDataDirPath() !== dataRoot) throw new Error('数据目录已切换，请重试');
    const current = projectFor(id);
    const createdAt = new Date().toISOString();
    const date = new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const asset = { id: versionId, name, note: String(note || '').trim(), snapshot, original: relative, date, createdAt };
    store.update('projects', id, { assets: [...(current.assets || []), asset] });
    return asset;
  } catch (error) {
    await fs.rm(copy, { force: true }).catch(() => {});
    throw error;
  }
}

function records(id) {
  const project = projectFor(id);
  const tasks = store.list('tasks').filter((task) => task.projectId === id);
  const taskIds = new Set(tasks.map((task) => task.id));
  const schedule = store.list('dailyPlans').flatMap((day) => (day.items || [])
    .filter((item) => taskIds.has(item.taskId))
    .map((item) => ({ ...item, date: day.date })));
  const time = store.list('timeLogs').filter((log) => log.projectId === id || taskIds.has(log.taskId));
  return { project, tasks, schedule, time };
}

function archiveSummary({ project, tasks, schedule, time }) {
  const state = { todo: '待开始', doing: '进行中', blocked: '受阻', done: '已完成' };
  const steps = project.milestones || [];
  const notes = (project.processNotes || []).filter(note => !note.deletedAt);
  const stageNames = new Map(steps.map((step) => [step.id, step.name]));
  return [
    `# ${project.name}`,
    `交付目标：${project.description || '未填写'}`,
    `最终截止日：${project.dueDate || '未设置'}`,
    `项目状态：${project.status === 'done' ? '已交付' : '进行中'}`,
    '## 里程碑',
    ...steps.map((step) => `- ${step.name}（${state[step.status] || '待开始'}${step.dueDate ? ' · ' + step.dueDate : ''}）${step.criterion ? '。完成标准：' + step.criterion : ''}${step.note ? '。记录：' + step.note : ''}`),
    '## 待办',
    ...tasks.map((task) => `- ${task.title}（${state[task.status] || '待开始'}${stageNames.has(task.milestoneId) ? ' · ' + stageNames.get(task.milestoneId) : ''}）${task.note ? '。' + task.note : ''}`),
    '## 已安排时间',
    ...schedule.map((item) => `- ${item.date} ${item.startTime || ''}–${item.endTime || ''} ${item.title}`),
    '## 已记录的专注时间',
    ...time.map((item) => `- ${item.date} · ${item.minutes} 分钟 · ${item.note || '专注'}`),
    '## 过程记录',
    ...notes.map((note) => `- ${note.date} ${note.text}`)
  ].join('\n\n');
}

function safeName(value) {
  return String(value || '项目').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim().replace(/[. ]+$/, '').slice(0, 65) || '项目';
}

async function exportArchive(id, destination, { files = [], assets = [], summary = '' }) {
  const data = records(id);
  const { project } = data;
  const dataRoot = store.getDataDirPath();
  const root = files.length ? await folderFor(project) : null;
  const parent = await fs.realpath(destination);
  if (root && within(root, parent)) throw new Error('请选择项目文件夹之外的导出位置');
  if (within(await fs.realpath(dataRoot), parent)) throw new Error('请选择工作台数据目录之外的导出位置');
  const staged = await fs.mkdtemp(path.join(parent, '.科研归档-'));
  const archived = [];
  try {
    async function copy(source, relative, info) {
      const target = path.join(staged, relative);
      if (!within(staged, target)) throw new Error('无效的归档路径');
      await fs.mkdir(path.dirname(target), { recursive: true });
      const before = await fs.stat(source);
      await fs.copyFile(source, target);
      const after = await fs.stat(source);
      if (before.size !== after.size || before.mtimeMs !== after.mtimeMs) throw new Error(`${path.basename(source)} 正在保存，请重试`);
      archived.push({ path: relative.split(path.sep).join('/'), ...info });
    }
    for (const relative of new Set(files)) {
      const source = await sourceFile(root, relative);
      await copy(source, path.join('01_项目文件', relative), { kind: 'file' });
    }
    for (const assetId of new Set(assets)) {
      const asset = (project.assets || []).find((item) => item.id === assetId);
      const source = await fs.realpath(await assetPath(asset, project, dataRoot));
      if (!(await fs.stat(source)).isFile()) throw new Error(`${asset.name} 已不是文件`);
      const original = asset.original || path.basename(source);
      const name = `${archived.length + 1}_${safeName(asset.name)}${path.extname(original)}`;
      const category = asset.final ? '03_最终交付' : '02_关键版本';
      await copy(source, path.join(category, name), { kind: 'asset', name: asset.name, date: asset.date, note: asset.note, snapshot: !!asset.snapshot, final: !!asset.final });
    }
    const links = archived.map((item) => `- ${item.name ? item.name + ' · ' : ''}[${item.path}](./${item.path.split('/').map(encodeURIComponent).join('/')})`);
    const index = [archiveSummary(data), ...(summary.trim() ? ['## 整理摘要', summary.trim()] : []), '## 文件索引', ...links].join('\n\n');
    await fs.writeFile(path.join(staged, '项目说明与过程索引.md'), index, 'utf8');
    await fs.writeFile(path.join(staged, '文件清单.json'), JSON.stringify({ exportedAt: new Date().toISOString(), project: project.name, files: archived }, null, 2), 'utf8');
    const final = path.join(parent, `${safeName(project.name)}-${new Date().toISOString().slice(0, 10)}-${randomUUID().slice(0, 8)}`);
    await fs.rename(staged, final);
    return { path: final, count: archived.length };
  } catch (error) {
    await fs.rm(staged, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

module.exports = { projectFor, folderFor, sourceFile, listFiles, assetPath, pinFile, saveVersion, records, archiveSummary, exportArchive };
