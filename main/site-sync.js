'use strict';

/**
 * 个人主页同步（科研工作台 → 科研主页）
 *
 * 设计原则（这些是硬约束，改动前先读）：
 * 1. 只写「成果」键 publications/projects/honors/patents/datasets/activities，
 *    profile / research / education / skills / updated 等非成果键一律原样保留。
 * 2. 按 id 合并，绝不整对象覆盖；网站原有条目（含 placeholder:true 模板）一律保留。
 * 3. 成果源为空时直接跳过写入 —— 软件当前 achievements 为空，
 *    一次「空成果全量覆盖」会清零主页 14 条已有成果，这是最危险的路径。
 * 4. 配置存独立文件 userData/site-sync.json，绝不经 store.saveSettings()
 *    （settings 域存在「解析失败 → 空缓存 → 任意写入整域覆盖」的自毁缺陷）。
 * 5. 产物是 `window.SITE_DATA = {...};` 的 JS 赋值语句，不是 JSON；
 *    CRLF、无 BOM、转义 U+2028/U+2029；写前备份 + tmp/rename 原子写。
 * 6. 幂等：内容没变就不写文件，也不刷新 updated，重复触发不会抖动。
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const vm = require('vm');
const crypto = require('crypto');

const DEFAULT_DIR = process.env.RESEARCH_SITE_DIR || '';
const DEFAULT_URL = process.env.RESEARCH_SITE_URL || '';

/** 允许被同步写入的网站顶层键。其余键永远不动。 */
const OUT_KEYS = ['publications', 'projects', 'honors', 'patents', 'datasets', 'activities'];

/** 软件 achievements.type → 网站数组域 */
const TYPE_TO_KEY = {
  journal: 'publications',
  conference: 'publications',
  thesis: 'publications',
  patent: 'patents',
  software: 'patents',
  award: 'honors',
  project: 'projects',
  talk: 'activities',
  other: 'activities'
};

const ROLE_LABEL = {
  first: '第一作者', cofirst: '共同一作', corresponding: '通讯作者',
  lead: '负责人', participant: '参与', other: '其他'
};

/* ---------------- 配置 ---------------- */

function configFile() {
  try { return path.join(require('electron').app.getPath('userData'), 'site-sync.json'); }
  catch (e) { return path.join(os.tmpdir(), 'grad-wb-site-sync.json'); }
}

function defaults() {
  return { dir: DEFAULT_DIR, url: DEFAULT_URL, autoSync: false, lastSync: null, lastError: null };
}

function getConfig() {
  try {
    const raw = fs.readFileSync(configFile(), 'utf-8').trim();
    if (!raw) return defaults();
    return Object.assign(defaults(), JSON.parse(raw));
  } catch (e) { return defaults(); }
}

function setConfig(patch) {
  const next = Object.assign(getConfig(), patch || {});
  const fp = configFile();
  const tmp = `${fp}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf-8');
  fs.renameSync(tmp, fp);
  return next;
}

/* ---------------- 空白模板 ----------------
   网站 app.js 会直接读 p.summary.slice(...)、p.tags.slice(...)、p.videos 等，
   新建条目缺字段会让整页渲染抛错，所以必须给齐最小字段集。 */

function blankFor(key, id) {
  const base = { id, placeholder: false };
  if (key === 'publications') return Object.assign(base, {
    title: '', titleEn: '', year: '', journal: '', volume: '', article: '',
    doi: '', onlineDate: '', authors: '', summary: '', tags: [], image: '', pdf: '',
    featured: false, authorRole: '', authorPosition: 0, corresponding: false,
    highlights: [], methods: [], contribution: '', videos: [], gallery: [],
    showWorkflow: false, workflowImage: '', workflowCaption: '',
    mediaMode: 'image', imageFit: 'contain', imageAlt: '', imageCaption: '',
    video: '', videoType: 'file', videoTitle: '', videoPoster: '', videoCaption: ''
  });
  if (key === 'projects') return Object.assign(base, {
    title: '', type: '', period: '', role: '', description: ''
  });
  if (key === 'honors') return Object.assign(base, {
    name: '', year: '', level: '', issuer: '', academicYear: ''
  });
  if (key === 'patents' || key === 'datasets') return Object.assign(base, {
    title: '', year: '', description: '', url: '', tags: []
  });
  /* activities */
  return Object.assign(base, {
    title: '', event: '', type: '', location: '', date: '', note: ''
  });
}

/* ---------------- 软件成果 → 网站条目 ---------------- */

function mapAchievement(a, key) {
  const title = String(a.title || '').trim();
  if (!title) return null;
  // 从主页导入回来的成果带 siteId，同步时复用网站原始 id —— 否则会被当成
  // 新条目再追加一遍，主页上出现两条一样的论文。
  const id = a.siteId ? String(a.siteId) : `wb-${String(a.id)}`;
  const rec = blankFor(key, id);
  const date = String(a.date || '');
  const year = /^\d{4}/.test(date) ? Number(date.slice(0, 4)) : '';
  const link = String(a.link || '').trim();
  const doi = /^10\./.test(link) ? link : '';
  const authors = String(a.authors || '');
  const venue = String(a.venue || '');
  const note = String(a.note || '');
  const level = String(a.level || '');
  const role = ROLE_LABEL[a.role] || '';

  if (key === 'publications') {
    Object.assign(rec, {
      title, year, authors, journal: venue, doi, summary: note,
      onlineDate: date, authorRole: role, tags: []
    });
  } else if (key === 'projects') {
    Object.assign(rec, { title, type: level, period: date, role, description: note });
  } else if (key === 'honors') {
    Object.assign(rec, { name: title, year, level, issuer: venue, academicYear: date });
  } else if (key === 'patents' || key === 'datasets') {
    Object.assign(rec, { title, year, description: note, url: link, tags: [] });
  } else {
    Object.assign(rec, { title, event: venue, type: level, date, note });
  }
  return rec;
}

function collect(achievements) {
  const payload = {};
  OUT_KEYS.forEach((k) => { payload[k] = []; });
  (achievements || []).forEach((a) => {
    if (!a) return;
    const key = TYPE_TO_KEY[a.type] || 'activities';
    const rec = mapAchievement(a, key);
    if (rec) payload[key].push(rec);
  });
  return payload;
}

/* ---------------- 读取网站数据 ----------------
   优先读已生成的 data.js（可能是上一次同步的产物），否则回落到 v35 快照 site1_data.js。
   注意：文件是 JS 赋值语句，JSON.parse / require 都会抛错，只能用 vm 求值。 */

function readSiteData(dir) {
  const names = ['data.js', 'site1_data.js'];
  for (const name of names) {
    const fp = path.join(dir, name);
    if (!fs.existsSync(fp)) continue;
    const src = fs.readFileSync(fp, 'utf-8');
    const sandbox = { window: {} };
    vm.runInNewContext(src, sandbox, { timeout: 2000 });
    const data = sandbox.window.SITE_DATA;
    if (data && typeof data === 'object' && Array.isArray(data.publications)) {
      return { data, file: fp, name };
    }
  }
  throw new Error('没找到网站数据文件（需要 data.js 或 site1_data.js）');
}

/* ---------------- 合并（按 id upsert，保留网站富字段） ---------------- */

/* 哪些字段允许被软件改写。网站侧那些软件没有对应输入框的字段
   （onlineDate / period / academicYear / tags / image / videos / methods ...）
   一律不进白名单，同步多少次都保持网站原值。 */
const PATCH_FIELDS = {
  publications: ['title', 'year', 'authors', 'journal', 'doi', 'summary', 'authorRole'],
  projects: ['title', 'type', 'description'],
  honors: ['name', 'year', 'level', 'issuer'],
  patents: ['title', 'year', 'description', 'url'],
  datasets: ['title', 'year', 'description', 'url'],
  activities: ['title', 'event', 'type', 'date', 'note']
};

/** 更新已有条目时只覆盖软件里真的填了的、且允许改写的字段。
    blankFor() 那堆空字符串/空数组是给「新条目」凑 schema 用的，
    直接 Object.assign 会把网站原有的摘要、标签、配图、动画冲成空值。 */
function meaningfulPatch(rec, key) {
  const patch = {};
  (PATCH_FIELDS[key] || []).forEach((k) => {
    const v = rec[k];
    if (v === '' || v === null || v === undefined) return;
    if (Array.isArray(v) && !v.length) return;
    patch[k] = v;
  });
  return patch;
}

function merge(base, payload) {
  const out = Object.assign({}, base);
  let added = 0;
  let updated = 0;
  OUT_KEYS.forEach((key) => {
    const list = Array.isArray(base[key]) ? base[key].slice() : [];
    const index = new Map();
    list.forEach((item, i) => { if (item && item.id) index.set(String(item.id), i); });
    (payload[key] || []).forEach((rec) => {
      const at = index.get(String(rec.id));
      if (at === undefined) {
        index.set(String(rec.id), list.length);
        list.push(rec);
        added += 1;
      } else {
        const before = JSON.stringify(list[at]);
        // 网站侧富字段在前、软件填过的字段在后：空值不覆盖，避免抹掉摘要/标签/配图。
        list[at] = Object.assign({}, list[at], meaningfulPatch(rec, key));
        if (JSON.stringify(list[at]) !== before) updated += 1;
      }
    });
    out[key] = list;
  });
  return { data: out, added, updated };
}

function changedKeys(base, merged) {
  return OUT_KEYS.filter((k) => JSON.stringify(merged[k]) !== JSON.stringify(base[k] || []));
}

/* ---------------- 序列化 ---------------- */

function serialize(data) {
  const json = JSON.stringify(data, null, 2)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  return `window.SITE_DATA = ${json};\n`.replace(/\n/g, '\r\n');
}

function backupTarget(fp) {
  if (!fs.existsSync(fp)) return null;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const bak = `${fp}.bak-${stamp}`;
  fs.copyFileSync(fp, bak);
  // 只保留最近 5 份备份
  try {
    const dir = path.dirname(fp);
    const name = path.basename(fp);
    const olds = fs.readdirSync(dir)
      .filter((f) => f.startsWith(`${name}.bak-`))
      .sort().reverse();
    olds.slice(5).forEach((f) => { try { fs.unlinkSync(path.join(dir, f)); } catch (e) { /* 忽略 */ } });
  } catch (e) { /* 忽略 */ }
  return bak;
}

/* ---------------- 对外操作 ---------------- */

function currentAchievements() {
  try { return require('./store').list('achievements') || []; }
  catch (e) { return []; }
}

function status(options) {
  const cfg = getConfig();
  const dir = (options && options.dir) || cfg.dir;
  const result = {
    dir, url: cfg.url, autoSync: !!cfg.autoSync,
    lastSync: cfg.lastSync, lastError: cfg.lastError,
    dirExists: !!(dir && fs.existsSync(dir)),
    achievements: currentAchievements().length,
    site: null, file: null
  };
  if (result.dirExists) {
    try {
      const r = readSiteData(dir);
      result.file = r.name;
      result.site = {};
      OUT_KEYS.forEach((k) => { result.site[k] = Array.isArray(r.data[k]) ? r.data[k].length : 0; });
    } catch (e) { result.lastError = e.message; }
  }
  return result;
}

function preview(options) {
  const cfg = getConfig();
  const dir = (options && options.dir) || cfg.dir;
  if (!dir || !fs.existsSync(dir)) return { ok: false, error: '网站文件夹不存在' };
  const achievements = (options && options.achievements) || currentAchievements();
  if (!achievements.length) return { ok: true, added: 0, updated: 0, reason: 'empty', message: '软件里还没有成果，主页会保持不变' };
  let base;
  try { base = readSiteData(dir); } catch (e) { return { ok: false, error: e.message }; }
  const merged = merge(base.data, collect(achievements));
  return {
    ok: true, added: merged.added, updated: merged.updated,
    changed: changedKeys(base.data, merged.data),
    source: base.name, target: 'data.js'
  };
}

function sync(options) {
  const cfg = getConfig();
  const dir = (options && options.dir) || cfg.dir;
  if (!dir || !fs.existsSync(dir)) return { ok: false, error: '网站文件夹不存在，请先在「我的主页」里选择' };

  const achievements = (options && options.achievements) || currentAchievements();
  // 空源必须跳过：这是防止主页成果被清零的关键闸门。
  if (!achievements.length) {
    return { ok: true, unchanged: true, reason: 'empty', message: '软件里还没有成果，已跳过，主页内容保持不变' };
  }

  let base;
  try { base = readSiteData(dir); } catch (e) { return { ok: false, error: e.message }; }

  const merged = merge(base.data, collect(achievements));
  if (!changedKeys(base.data, merged.data).length) {
    return { ok: true, unchanged: true, message: '主页已经是最新，无需改动' };
  }
  merged.data.updated = new Date().toISOString().slice(0, 10);

  const target = path.join(dir, 'data.js');
  let backup = null;
  try {
    backup = backupTarget(target);
    const tmp = `${target}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, serialize(merged.data), 'utf-8');
    fs.renameSync(tmp, target);
  } catch (e) {
    setConfig({ lastError: e.message });
    return { ok: false, error: `写入失败：${e.message}`, backup };
  }
  setConfig({ lastSync: new Date().toISOString(), lastError: null });
  return {
    ok: true, file: target, source: base.name, backup,
    added: merged.added, updated: merged.updated,
    changed: changedKeys(base.data, merged.data)
  };
}

/** 把主页已有的成果导进软件，让软件里马上有可维护的数据。跳过 placeholder 模板。 */
function importFromSite(options) {
  const cfg = getConfig();
  const dir = (options && options.dir) || cfg.dir;
  if (!dir || !fs.existsSync(dir)) return { ok: false, error: '网站文件夹不存在' };
  let base;
  try { base = readSiteData(dir); } catch (e) { return { ok: false, error: e.message }; }

  const store = require('./store');
  const existing = store.list('achievements') || [];
  const seen = new Set(existing.map((a) => String(a.sourceId || '')).filter(Boolean));
  const records = [];

  const push = (key, item, map) => {
    if (!item || item.placeholder === true) return;
    const sourceId = `site:${key}:${String(item.id)}`;
    if (seen.has(sourceId)) return;
    seen.add(sourceId);
    const rec = map(item);
    if (!rec || !rec.title) return;
    records.push(Object.assign({
      sourceId, siteId: String(item.id), siteKey: key,
      importedAt: new Date().toISOString()
    }, rec));
  };

  (base.data.publications || []).forEach((p) => push('publications', p, (p) => ({
    type: 'journal', title: p.title, date: String(p.year || p.onlineDate || ''),
    authors: p.authors || '', role: /通讯/.test(p.authorRole || '') ? 'corresponding' :
      (/共同一作|共一/.test(p.authorRole || '') ? 'cofirst' :
        ((Number(p.authorPosition) === 1 || /第一作者|一作/.test(p.authorRole || '')) ? 'first' : '')),
    level: p.journal || '', venue: p.journal || '', link: p.doi || '', note: p.summary || ''
  })));
  (base.data.projects || []).forEach((p) => push('projects', p, (p) => ({
    type: 'project', title: p.title, date: '',
    authors: '', role: '', level: p.type || '', venue: '',
    link: '', note: p.description || ''
  })));
  (base.data.honors || []).forEach((p) => push('honors', p, (p) => ({
    type: 'award', title: p.name, date: String(p.year || ''),
    authors: '', role: '', level: p.level || '', venue: p.issuer || '',
    link: '', note: p.academicYear || ''
  })));

  if (!records.length) return { ok: true, imported: 0, message: '主页上的成果已经都在软件里了' };
  try {
    store.batchCreate('achievements', records);
  } catch (e) { return { ok: false, error: `导入失败：${e.message}` }; }
  return { ok: true, imported: records.length, source: base.name };
}

/* ---------------- 自动同步（成果数据变了才写，幂等） ---------------- */

let autoTimer = null;
let lastFingerprint = null;

function fingerprint(list) {
  return crypto.createHash('sha1').update(JSON.stringify(list || [])).digest('hex');
}

function startAuto() {
  stopAuto();
  if (!getConfig().autoSync) return;
  try { lastFingerprint = fingerprint(currentAchievements()); } catch (e) { lastFingerprint = null; }
  autoTimer = setInterval(() => {
    if (!getConfig().autoSync) return;
    try {
      const list = currentAchievements();
      const fp = fingerprint(list);
      if (fp === lastFingerprint) return;
      const r = sync({ achievements: list });
      if (r.ok) { lastFingerprint = fp; setConfig({ lastError: null }); }
      else if (!r.unchanged) setConfig({ lastError: r.error || '同步失败' });
    } catch (e) { setConfig({ lastError: e.message }); }
  }, 20000);
  if (autoTimer.unref) autoTimer.unref();
}

function stopAuto() {
  if (autoTimer) { clearInterval(autoTimer); autoTimer = null; }
}

module.exports = {
  OUT_KEYS, TYPE_TO_KEY,
  getConfig, setConfig, status, preview, sync, importFromSite,
  collect, merge, readSiteData, serialize, startAuto, stopAuto
};
