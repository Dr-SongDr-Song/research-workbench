'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./store');
const { app, BrowserWindow } = require('electron');

let server = null;
const { agenda, agendaPort: port } = require('./profile');
const secretFile = path.join(agenda, 'edit-password.txt');
const clone = value => JSON.parse(JSON.stringify(value));
const digest = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
function dayPlus(day, n) {
  return new Date(Date.parse(day + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
}
function validDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value + 'T00:00:00Z')) && dayPlus(value, 0) === value;
}
function fail(status, message, extra) {
  const error = new Error(message);
  error.status = status;
  error.extra = extra || null;
  throw error;
}
/** A structured 409 lets the phone show "computer version vs my edit" and re-submit safely. */
function conflict(message, version, event) {
  fail(409, message, { conflict: { version, event } });
}
function taskView(task) {
  return { title: task.title || '', date: task.dueDate || '', start: '',
    priority: task.priority || 'medium', done: task.status === 'done' };
}
function planView(plan, item, linked) {
  return { title: item.title || '', date: plan.date, start: item.startTime || '',
    priority: (linked || item).priority || 'medium',
    done: linked ? linked.status === 'done' : !!item.done };
}
function atomic(file, value) {
  const temporary = file + '.agenda-' + crypto.randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2), { encoding: 'utf8', flag: 'wx' });
    fs.renameSync(temporary, file);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}
function journalPath() { return path.join(app.getPath('userData'), 'agenda-edit-transaction.json'); }
function applyTransaction(transaction) {
  try {
    for (const domain of ['tasks', 'dailyPlans', 'inspirations', 'dailyFinances', 'monthlyFinances']) {
      if (!transaction.collections[domain]) continue;
      atomic(path.join(transaction.dataDir, domain + '.json'), transaction.collections[domain]);
      const current = store.list(domain);
      current.splice(0, current.length, ...clone(transaction.collections[domain]));
    }
    if (Array.isArray(transaction.receipts)) {
      atomic(path.join(app.getPath('userData'), 'agenda-edit-receipts.json'), transaction.receipts);
    }
    fs.unlinkSync(journalPath());
  } catch (error) {
    // Roll back a recoverable disk error before other desktop operations can run.
    // A process interruption leaves the journal for startup recovery.
    try {
      for (const domain of Object.keys(transaction.before)) {
        atomic(path.join(transaction.dataDir, domain + '.json'), transaction.before[domain]);
        const current = store.list(domain);
        current.splice(0, current.length, ...clone(transaction.before[domain]));
      }
      if (Array.isArray(transaction.previousReceipts)) {
        atomic(path.join(app.getPath('userData'), 'agenda-edit-receipts.json'), transaction.previousReceipts);
      }
      fs.unlinkSync(journalPath());
    } catch (rollbackError) {
      console.error('[agenda-bridge] 日程恢复将在下次连接时重试');
    }
    throw error;
  }
}
function recover() {
  const file = journalPath();
  if (!fs.existsSync(file)) return;
  const value = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (value.dataDir !== store.dataDir()) throw new Error('待恢复的日程编辑使用了其他数据目录');
  applyTransaction(value);
}
function linkedTask(item) { return item.taskId ? store.get('tasks', item.taskId) : null; }
function eventPlan(plan, item) {
  const linked = linkedTask(item);
  return {
    ref: { kind: 'plan', planId: plan.id, id: item.id },
    version: digest([plan, linked]),
    date: plan.date, start: item.startTime || '', title: item.title || '未命名安排',
    done: linked ? linked.status === 'done' : !!item.done,
    priority: (linked || item).priority || 'medium', kind: 'plan'
  };
}
function snapshot() {
  const firstDay = today(), lastDay = dayPlus(firstDay, 364);
  const events = [], linked = new Set();
  for (const plan of store.list('dailyPlans')) {
    if (!validDate(plan.date) || plan.date < firstDay || plan.date > lastDay) continue;
    for (const item of plan.items || []) {
      if (!item.id || !plan.id) continue;
      const event = eventPlan(plan, item);
      if (item.taskId) linked.add(JSON.stringify([item.taskId, plan.date]));
      events.push(event);
    }
  }
  for (const task of store.list('tasks')) {
    const day = task.dueDate;
    if (!task.id || !validDate(day) || day > lastDay || (day < firstDay && task.status === 'done') ||
        linked.has(JSON.stringify([task.id, day]))) continue;
    events.push({
      ref: { kind: 'deadline', id: task.id }, version: digest(task),
      date: day, startDate: validDate(task.startDate) ? task.startDate : '',
      start: '', title: task.title || '未命名任务', done: task.status === 'done',
      priority: task.priority || 'medium', kind: 'deadline'
    });
  }
  events.sort((a, b) => a.date.localeCompare(b.date) || (a.start || '99:99').localeCompare(b.start || '99:99'));
  // revision is a stable fingerprint of the published window; clients use it to
  // tell "same data" from "changed data" without hashing the JSON themselves.
  return { firstDay, lastDay, events, editable: true, canCreate: true,
    revision: digest({ firstDay, lastDay, events, editable: true }) };
}
function saveMobileNote(body) {
  const { operationId, content, createdAt } = body;
  const text = typeof content === 'string' ? content.trim() : '';
  const timestamp = typeof createdAt === 'string' ? Date.parse(createdAt) : NaN;
  if (typeof operationId !== 'string' || !/^[0-9a-f-]{36}$/.test(operationId) ||
      !text || text.length > 3000 || !Number.isFinite(timestamp))
    fail(400, '请检查随手记内容（最多 3000 字）');
  const stamp = new Date(timestamp).toISOString();
  const id = 'mobile-note-' + operationId;
  const hash = digest(['note', text, stamp]);
  const receiptFile = path.join(app.getPath('userData'), 'agenda-edit-receipts.json');
  const receipts = fs.existsSync(receiptFile) ? JSON.parse(fs.readFileSync(receiptFile, 'utf8')) : [];
  const receipt = receipts.find(value => value.id === operationId);
  const existing = store.get('inspirations', id);
  if (receipt || existing) {
    if (receipt ? receipt.hash !== hash : digest(['note', existing.content, existing.createdAt]) !== hash)
      fail(409, '此保存编号已用于另一条记录');
    return snapshot();
  }
  const before = clone(store.list('inspirations'));
  const title = [...text.split('\n', 1)[0]].slice(0, 35).join('');
  const collections = { inspirations: [...before, {
    id, title, content: text, mood: 'spark', tags: ['随手记', '手机同步'],
    createdAt: stamp, updatedAt: stamp,
  }] };
  const transaction = { dataDir: store.dataDir(), collections, before: { inspirations: before },
    previousReceipts: receipts, receipts: [...receipts, { id: operationId, hash }].slice(-200) };
  atomic(journalPath(), transaction);
  applyTransaction(transaction);
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send('workbench-sync:agenda-changed', { source: 'agenda-app', domain: 'inspirations' });
  }
  return snapshot();
}
function financeLine(value) {
  if (!value || typeof value !== 'object' || typeof value.matter !== 'string' || value.matter.length > 120)
    fail(400, '事项最多 120 字');
  const matter = value.matter.trim();
  if (value.amount === null && !matter) return { amount: null, matter: '' };
  if (typeof value.amount !== 'string' || !/^(0|[1-9]\d{0,11})\.\d{2}$/.test(value.amount))
    fail(400, '请填写有效金额，最多两位小数');
  return { amount: value.amount, matter };
}
function saveFinance(body, omitSnapshot) {
  const daily = body.mode === 'dailyFinance';
  const field = daily ? 'date' : 'month';
  const domain = daily ? 'dailyFinances' : 'monthlyFinances';
  const period = body[field];
  const { operationId, revision } = body;
  const validPeriod = daily ? validDate(period)
    : typeof period === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(period);
  if (!validPeriod ||
      typeof operationId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(operationId) ||
      !Number.isSafeInteger(revision) || revision <= 0 || revision > 8640000000000000)
    fail(400, '收支记录格式无效');
  const overspending = financeLine(body.overspending);
  const income = financeLine(body.income);
  const current = store.list(domain);
  const stamp = new Date(revision).toISOString();
  // 一笔一条：同一个 operationId 视为同一笔（重放幂等 / 修改覆盖自己），
  // 新 operationId 一律追加，同一天可以有多条记录。
  const existing = current.find(item => item.operationId === operationId);
  let records;
  if (existing) {
    if (existing.revision > revision) return omitSnapshot ? { ok: true } : snapshot();
    if (existing.revision === revision &&
        digest([existing.overspending, existing.income]) === digest([overspending, income])) return omitSnapshot ? { ok: true } : snapshot();
    records = current.map(item => item === existing
      ? { ...item, overspending, income, revision, updatedAt: stamp }
      : item);
  } else {
    const id = `${period}#${operationId.slice(0, 8)}`;
    records = current.filter(item => item.id !== id);
    records.push({ id, [field]: period, overspending, income, revision, operationId, updatedAt: stamp });
    records.sort((a, b) => String(a[field]).localeCompare(String(b[field])) || String(a.id).localeCompare(String(b.id)));
  }
  const before = clone(current);
  const transaction = { dataDir: store.dataDir(), collections: { [domain]: records }, before: { [domain]: before } };
  atomic(journalPath(), transaction);
  applyTransaction(transaction);
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send('workbench-sync:agenda-changed', { source: 'agenda-app', domain });
  }
  return omitSnapshot ? { ok: true } : snapshot();
}
function save(body, options) {
  const omitSnapshot = Boolean(options && options.omitSnapshot);
  recover();
  if (body?.mode === 'note') {
    const res = saveMobileNote(body);
    return omitSnapshot ? { ok: true } : res;
  }
  if (body?.mode === 'dailyFinance' || body?.mode === 'monthlyFinance') return saveFinance(body, omitSnapshot);
  const { ref, version, changes, operationId } = body || {};
  const mode = body && body.mode;
  const creating = mode === 'create';
  const deleting = mode === 'delete';
  const kind = creating || deleting ? (body.kind || (ref && ref.kind)) : ref && ref.kind;
  if (!['plan', 'deadline'].includes(kind) || typeof operationId !== 'string' ||
      !/^[a-zA-Z0-9-]{16,80}$/.test(operationId) ||
      (!creating && (!ref || typeof ref.id !== 'string')))
    fail(400, '日程信息不完整，请重新同步后重试');
  if (!creating && typeof version !== 'string')
    fail(400, '日程信息不完整，请重新同步后重试');
  if (!deleting && (!changes || typeof changes.title !== 'string' || !changes.title.trim() || changes.title.length > 500 ||
      !validDate(changes.date) || !['high', 'medium', 'low'].includes(changes.priority) ||
      typeof changes.done !== 'boolean' || typeof changes.start !== 'string' ||
      !/^$|^([01]\d|2[0-3]):[0-5]\d$/.test(changes.start)))
    fail(400, '请检查标题、日期和时间');
  // "client-wins after review": the phone may override only when it echoes the
  // exact version the user just looked at, so a blind overwrite is impossible.
  const reviewed = typeof body.resolutionVersion === 'string' ? body.resolutionVersion : '';
  const mayOverride = body.resolution === 'client' && reviewed !== '';
  const checkVersion = (current, message, view) => {
    if (version === current) return;
    if (mayOverride && reviewed === current) return;
    conflict(message, current, view);
  };
  const receiptFile = path.join(app.getPath('userData'), 'agenda-edit-receipts.json');
  const receipts = fs.existsSync(receiptFile) ? JSON.parse(fs.readFileSync(receiptFile, 'utf8')) : [];
  const hash = digest(body);
  const receipt = receipts.find(value => value.id === operationId);
  if (receipt) {
    if (receipt.hash !== hash) fail(409, '此保存编号已用于另一项修改');
    return snapshot();
  }
  const collections = {};
  if (creating) {
    const stamp = new Date().toISOString();
    if (kind === 'deadline') {
      if (changes.start) fail(400, '截止任务只有日期，时间请在每日安排中设置');
      collections.tasks = clone(store.list('tasks'));
      collections.tasks.push({
        id: crypto.randomUUID(), title: changes.title.trim(), dueDate: changes.date,
        priority: changes.priority, status: changes.done ? 'done' : 'todo',
        completedAt: changes.done ? stamp : null, createdAt: stamp, updatedAt: stamp
      });
    } else {
      collections.dailyPlans = clone(store.list('dailyPlans'));
      let plan = collections.dailyPlans.find(value => value.date === changes.date);
      if (!plan) {
        plan = { id: crypto.randomUUID(), date: changes.date, items: [], createdAt: stamp };
        collections.dailyPlans.push(plan);
      }
      plan.items = [...(plan.items || []), {
        id: crypto.randomUUID(), title: changes.title.trim(), startTime: changes.start,
        priority: changes.priority, done: changes.done
      }];
      plan.updatedAt = stamp;
    }
  } else if (deleting && ref.kind === 'deadline') {
    const task = store.get('tasks', ref.id);
    if (!task) fail(404, '电脑上已删除此任务，请重新同步');
    checkVersion(digest(task), '电脑上的任务已修改，请同步后重新删除', taskView(task));
    collections.tasks = clone(store.list('tasks')).filter(value => value.id !== task.id);
  } else if (deleting) {
    const plan = store.get('dailyPlans', ref.planId);
    const item = plan && (plan.items || []).find(value => value.id === ref.id);
    if (!item) fail(404, '电脑上已删除此安排，请重新同步');
    const linked = linkedTask(item);
    checkVersion(digest([plan, linked]), '电脑上的日程已修改，请同步后重新删除',
      planView(plan, item, linked));
    collections.dailyPlans = clone(store.list('dailyPlans'));
    const source = collections.dailyPlans.find(value => value.id === plan.id);
    source.items = source.items.filter(value => value.id !== item.id);
    if (source.items.length === 0) {
      collections.dailyPlans = collections.dailyPlans.filter(value => value.id !== plan.id);
    } else {
      source.updatedAt = new Date().toISOString();
    }
  } else if (ref.kind === 'deadline') {
    const task = store.get('tasks', ref.id);
    if (!task) fail(404, '电脑上已删除此任务，请重新同步');
    checkVersion(digest(task), '电脑上的任务已修改，请同步后重新编辑', taskView(task));
    if (changes.start) fail(400, '截止任务只有日期，时间请在每日安排中设置');
    collections.tasks = clone(store.list('tasks'));
    const next = collections.tasks.find(value => value.id === task.id);
    Object.assign(next, { title: changes.title.trim(), dueDate: changes.date, priority: changes.priority,
      updatedAt: new Date().toISOString() });
    if ((task.status === 'done') !== changes.done) {
      next.status = changes.done ? 'done' : 'todo';
      next.completedAt = changes.done ? new Date().toISOString() : null;
    }
  } else {
    const plan = store.get('dailyPlans', ref.planId);
    const item = plan && (plan.items || []).find(value => value.id === ref.id);
    if (!item) fail(404, '电脑上已删除此安排，请重新同步');
    const linked = linkedTask(item);
    checkVersion(digest([plan, linked]), '电脑上的日程已修改，请同步后重新编辑',
      planView(plan, item, linked));
    collections.dailyPlans = clone(store.list('dailyPlans'));
    const source = collections.dailyPlans.find(value => value.id === plan.id);
    const next = source.items.find(value => value.id === item.id);
    Object.assign(next, { title: changes.title.trim(), startTime: changes.start, priority: changes.priority, done: changes.done });
    source.updatedAt = new Date().toISOString();
    if (changes.date !== plan.date) {
      let target = collections.dailyPlans.find(value => value.date === changes.date);
      if (!target) {
        target = { id: crypto.randomUUID(), date: changes.date, items: [], createdAt: new Date().toISOString() };
        collections.dailyPlans.push(target);
      }
      if ((target.items || []).some(value => value.id === next.id))
        fail(409, '目标日期已有同一安排，请同步后重试', { conflict: { version, event: planView(plan, item, linked) } });
      source.items = source.items.filter(value => value.id !== next.id);
      if (source.items.length === 0) {
        collections.dailyPlans = collections.dailyPlans.filter(value => value.id !== source.id);
      }
      target.items = [...(target.items || []), next];
      target.updatedAt = new Date().toISOString();
    }
    if (linked && (linked.priority !== changes.priority || (linked.status === 'done') !== changes.done)) {
      collections.tasks = clone(store.list('tasks'));
      const nextTask = collections.tasks.find(value => value.id === linked.id);
      nextTask.priority = changes.priority;
      nextTask.updatedAt = new Date().toISOString();
      if ((linked.status === 'done') !== changes.done) {
        nextTask.status = changes.done ? 'done' : 'todo';
        nextTask.completedAt = changes.done ? new Date().toISOString() : null;
      }
    }
  }
  const before = {};
  for (const domain of Object.keys(collections)) before[domain] = clone(store.list(domain));
  const transaction = { dataDir: store.dataDir(), collections, before, previousReceipts: receipts,
    receipts: [...receipts, { id: operationId, hash }].slice(-200) };
  atomic(journalPath(), transaction);
  applyTransaction(transaction);
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send('workbench-sync:agenda-changed', { source: 'agenda-app', domain: kind === 'plan' ? 'dailyPlans' : 'tasks' });
  }
  return omitSnapshot ? { ok: true } : snapshot();
}
function reply(res, code, value) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}
function start() {
  if (server) return;
  recover();
  fs.mkdirSync(path.dirname(secretFile), { recursive: true });
  if (!fs.existsSync(secretFile)) fs.writeFileSync(secretFile, crypto.randomBytes(32).toString('hex'), { flag: 'wx' });
  const key = fs.readFileSync(secretFile, 'ascii').trim();
  if (key.length < 32) throw new Error('编辑密码文件不完整');
  server = http.createServer((req, res) => {
    const auth = Buffer.from(req.headers.authorization || '');
    const expected = Buffer.from('Bearer ' + key);
    if (auth.length !== expected.length || !crypto.timingSafeEqual(auth, expected)) return reply(res, 401, { error: '未授权' });
    if (req.method === 'GET' && req.url === '/snapshot') {
      try { recover(); return reply(res, 200, snapshot()); }
      catch (error) { return reply(res, 503, { error: '电脑数据暂不可用，请重试' }); }
    }
    if (req.method === 'GET' && req.url === '/finances') {
      try {
        recover();
        const cutoff = dayPlus(today(), -90);
        const rows = (store.list('dailyFinances') || [])
          .filter(item => item && validDate(item.date) && item.date >= cutoff)
          .map(item => ({
            id: String(item.id || ''),
            date: item.date,
            operationId: String(item.operationId || item.id || ''),
            revision: Number(item.revision) || Date.parse(item.updatedAt || '') || 0,
            overspending: item.overspending || { amount: null, matter: '' },
            income: item.income || { amount: null, matter: '' },
          }))
          .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
        return reply(res, 200, { since: cutoff, records: rows });
      } catch (error) {
        return reply(res, 503, { error: '电脑收支数据暂不可用' });
      }
    }
    const isEdit = req.method === 'POST' && (req.url === '/edit' || req.url === '/edit?noSnapshot=1');
    if (!isEdit) return reply(res, 404, { error: '接口不存在' });
    const omitSnapshot = req.url === '/edit?noSnapshot=1';
    let chunks = [], size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size <= 16384) chunks.push(chunk);
    });
    req.on('end', () => {
      if (size > 16384) return reply(res, 413, { error: '编辑内容过长' });
      try { return reply(res, 200, save(JSON.parse(Buffer.concat(chunks).toString('utf8')), { omitSnapshot })); }
      catch (error) {
        return reply(res, error.status || 500,
          { error: error.status ? error.message : '保存失败，请刷新后核对日程', ...(error.extra || {}) });
      }
    });
    req.on('error', () => {});
  });
  server.on('error', error => { console.error('[agenda-bridge]', error.message); server = null; });
  server.listen(port, '127.0.0.1');
  app.once('before-quit', () => { if (server) server.close(); });
}
module.exports = { start, snapshot, save };

