'use strict';

const { clipboard, dialog, shell } = require('electron');
const { execFile, spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const { promisify } = require('node:util');
const { portable, local, agenda, agendaPort, gatewayPort } = require('./profile');
const assets = require('./asset-storage');
const store = require('./store');

const run = promisify(execFile);
const { bundle, python } = assets;
const origin = 'http://127.0.0.1:' + gatewayPort;
const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const bundledCli = path.join(bundle, 'ttskill', 'bin', 'ttskill.cmd');
const cli = fs.existsSync(bundledCli) ? bundledCli : path.join(local, 'TTFund', 'ttskill-base', 'bin', 'ttskill.cmd');
const root = () => assets.rootFor(store.getDataDirPath());
const configFile = () => path.join(root(), 'tunnel.json');
const settingsFile = () => path.join(root(), 'settings.json');
const previous = portable ? agenda : path.join(local, 'TTFund', 'WidgetSnapshot');

let server, tunnel, tick, refreshTask, refreshChild, starting, remoteTask;
let id, remoteReady = false, enabled = false, stopping = false, changing = false, quitting = false;
let initialized = false, lastAttempt = 0, updateStatus = '', cachedDays = 0, lastLogError = '';

const MAX_LOG_BYTES = 256 * 1024;
function logFile() { return path.join(root(), 'sync.log'); }
function appendSyncLog(source, chunk) {
  const text = String(chunk || '').replace(/\r\n/g, '\n').trim();
  if (!text) return;
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  if (lines.length) lastLogError = `[${source}] ${lines[lines.length - 1].slice(0, 180)}`;
  try {
    const file = logFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (fs.existsSync(file) && fs.statSync(file).size > MAX_LOG_BYTES) {
      const tail = fs.readFileSync(file, 'utf8').slice(-Math.floor(MAX_LOG_BYTES / 2));
      fs.writeFileSync(file, tail, 'utf8');
    }
    const stamp = new Date().toISOString();
    fs.appendFileSync(file, `[${stamp}] [${source}] ${text}\n`, 'utf8');
  } catch { /* 日志写入失败不得影响同步主流程 */ }
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); }
  catch { return null; }
}

function writeJson(file, value) {
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temporary, JSON.stringify(value), { flag: 'wx' });
    fs.renameSync(temporary, file);
  } finally { fs.rmSync(temporary, { force: true }); }
}

function params(action, directory = root(), extra = []) {
  return ['-X', 'utf8', path.join(bundle, 'workbench_mobile.py'), action,
    '--root', directory, '--previous', previous, '--agenda', agenda, '--skip-legacy-import',
    '--port', String(gatewayPort), '--agenda-port', String(agendaPort), ...extra];
}

function waitForExit(child) {
  if (!child || !child.pid || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise(resolve => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      done();
    }, 2000);
    child.once('exit', done);
    try { child.kill(); } catch { done(); }
  });
}

async function stopRemote() {
  const children = [tunnel, server];
  tunnel = server = id = null;
  remoteReady = false;
  await Promise.all(children.map(waitForExit));
}

function ready(address, expected) {
  return new Promise(resolve => {
    const request = (address.startsWith('https:') ? https : http).get(address + '/__workbench_ready',
      { timeout: 3500, headers: { 'ngrok-skip-browser-warning': '1' } }, response => {
        response.resume();
        resolve(response.statusCode === 204 && response.headers['x-workbench-instance'] === expected);
      });
    request.on('timeout', () => request.destroy());
    request.on('error', () => resolve(false));
  });
}

function startRemote() {
  if (remoteTask || server || !enabled || stopping || quitting) return remoteTask;
  const config = readJson(configFile());
  if (!config?.address || !config?.token) return;
  const marker = randomUUID();
  id = marker;
  const child = spawn(python, params('serve', root(), ['--instance', marker]), { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  if (child.stderr) child.stderr.on('data', chunk => appendSyncLog('gateway', chunk));
  server = child;
  const failed = (err) => {
    if (err instanceof Error) appendSyncLog('process', err.message);
    if (server === child) stopRemote();
  };
  child.once('error', failed);
  child.once('exit', (code, sig) => {
    if (code && !stopping && !quitting) appendSyncLog('gateway', `exited with code=${code} signal=${sig || ''}`);
    failed();
  });
  remoteTask = (async () => {
    for (let i = 0; i < 20 && server === child; i++) {
      if (await ready(origin, marker)) {
        if (server !== child || !enabled || stopping || quitting) return;
        const bridge = spawn(path.join(bundle, 'ngrok.exe'),
          ['http', '--url=' + config.address, '--inspect=false', origin], {
            windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, NGROK_AUTHTOKEN: config.token }
          });
        if (bridge.stderr) bridge.stderr.on('data', chunk => appendSyncLog('ngrok', chunk));
        tunnel = bridge;
        bridge.once('error', failed);
        bridge.once('exit', (code, sig) => {
          if (code && !stopping && !quitting) appendSyncLog('ngrok', `exited with code=${code} signal=${sig || ''}`);
          failed();
        });
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 400));
    }
    if (server === child) await stopRemote();
  })().finally(() => { remoteTask = null; });
  return remoteTask;
}

async function initializeStore() {
  const result = await run(python, params('status'), { windowsHide: true, timeout: 20000 });
  cachedDays = JSON.parse(result.stdout).days;
}

function refresh(quick = false) {
  if (refreshTask) return refreshTask;
  if (stopping || quitting || !initialized) return status();
  const directory = root();
  updateStatus = '正在读取天天基金…';
  const psArgs = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned',
    '-File', path.join(bundle, 'collect-fund.ps1'), '-SnapshotPath', path.join(directory, 'snapshot.json'), '-CliPath', cli];
  if (quick) psArgs.push('-Quick');
  refreshTask = new Promise((resolve, reject) => {
    refreshChild = execFile(powershell, psArgs,
      { windowsHide: true, timeout: 150000 }, async error => {
        refreshChild = null;
        let failure;
        if (error) {
          updateStatus = '天天基金暂未更新，保留上次快照';
          failure = new Error(updateStatus);
        } else if (!stopping && !quitting) {
          try {
            await run(python, params('capture', directory), { windowsHide: true, timeout: 15000 });
            await initializeStore();
            updateStatus = '天天基金已更新并归档';
          } catch {
            updateStatus = '基金快照已更新，归档暂不可用';
            failure = new Error(updateStatus);
          }
        }
        refreshTask = null;
        if (failure) reject(failure);
        else resolve(status());
      });
  });
  return refreshTask;
}

async function maintain() {
  if (!initialized || stopping || quitting) return;
  if (enabled && !server) startRemote();
  if (tunnel && id) {
    const marker = id;
    const address = readJson(configFile())?.address;
    if (address) {
      const reachable = await ready(address, marker);
      if (id === marker && tunnel) remoteReady = reachable;
    }
  }
  if (stopping || quitting) return;
  const last = Date.parse(readJson(path.join(root(), 'snapshot.json'))?.fetchedAtUtc || '');
  const now = Date.now();
  if (now - lastAttempt >= 3600000 && (!Number.isFinite(last) || now - last >= 3600000)) {
    lastAttempt = now;
    refresh(true).catch(() => {});
  }
}

function start() {
  if (starting) return starting;
  if (tick || quitting) return Promise.resolve();
  starting = (async () => {
    stopping = false;
    initialized = false;
    cachedDays = 0;
    lastAttempt = 0;
    updateStatus = '';
    try {
      assets.migrate(store.getDataDirPath());
      await initializeStore();
      initialized = true;
      enabled = Boolean(readJson(configFile())) && (readJson(settingsFile())?.remote ?? !portable);
    } catch {
      enabled = false;
      updateStatus = '资产资料暂不可用';
    }
    if (!stopping && !quitting) {
      maintain().catch(() => {});
      tick = setInterval(() => maintain().catch(() => {}), 15000);
    }
  })().finally(() => { starting = null; });
  return starting;
}

async function pause() {
  stopping = true;
  clearInterval(tick);
  tick = null;
  if (refreshChild) refreshChild.kill();
  await Promise.allSettled([stopRemote(), refreshTask, starting, remoteTask]);
}

function stop() {
  quitting = true;
  return pause();
}

async function reconfigure(change) {
  if (changing) return { ok: false, error: '正在切换数据目录，请稍后重试' };
  changing = true;
  try {
    await pause();
    return change();
  } finally {
    await start();
    changing = false;
  }
}

function iso(value) {
  const stamp = Number(value);
  return Number.isFinite(stamp) && stamp > 0 ? new Date(stamp).toISOString() : '';
}

/** Read-only view of the phone registry maintained by workbench_mobile.py. */
function devices() {
  const data = readJson(path.join(root(), 'sync-devices.json'));
  if (!data || typeof data !== 'object' || Array.isArray(data)) return [];
  return Object.entries(data)
    .filter(([, value]) => value && typeof value === 'object')
    .map(([id, value]) => ({
      id: String(id).slice(0, 8),
      name: String(value.name || '手机').slice(0, 40),
      appVersion: String(value.appVersion || '').slice(0, 24),
      lastSeenAt: iso(value.lastSeenMs),
      lastOkAt: iso(value.lastOkMs),
      lastError: String(value.lastError || '').slice(0, 120),
      pendingEdits: Math.max(0, Number(value.pendingEdits) || 0),
      protocol: Number(value.protocol) || 0,
    }))
    .sort((a, b) => String(b.lastSeenAt).localeCompare(String(a.lastSeenAt)))
    .slice(0, 5);
}

function status() {
  const data = readJson(path.join(root(), 'snapshot.json'));
  return {
    enabled, address: readJson(configFile())?.address || '', online: remoteReady, days: cachedDays,
    fundReportedAt: data?.fundReportedAt || '', dailyProfitDate: data?.dailyProfitDate || '',
    refreshStatus: updateStatus, fetchedAt: data?.fetchedAtUtc || '',
    total: data?.totalAssetsExcludingAccumulatedGold ?? '', cash: data?.cashAssets ?? '',
    protocol: 2, devices: devices(), lastLogError,
  };
}

async function setEnabled(value) {
  if (changing) throw new Error('正在切换数据目录');
  if (!initialized) throw new Error('资产资料暂不可用');
  if (value && !readJson(configFile())?.address) throw new Error('请先保存固定地址配置');
  writeJson(settingsFile(), { remote: value });
  enabled = value;
  if (enabled) await startRemote();
  else {
    await stopRemote();
    await remoteTask;
  }
  return status();
}

async function configure(address, token) {
  if (changing || !initialized) throw new Error('资产资料暂不可用');
  const fixed = String(address || '').trim().toLowerCase().replace(/\/$/, '');
  const auth = String(token || '').trim() || readJson(configFile())?.token;
  if (!/^https:\/\/[a-z0-9][a-z0-9-]{0,100}\.ngrok-free\.(app|dev)$/.test(fixed))
    throw new Error('请输入完整的 ngrok 固定 HTTPS 地址');
  if (typeof auth !== 'string' || !/^[A-Za-z0-9_\-]{10,200}$/.test(auth))
    throw new Error('请输入有效的 ngrok Authtoken');
  writeJson(configFile(), { address: fixed, token: auth });
  await stopRemote();
  await remoteTask;
  await startRemote();
  return status();
}

function copyPassword() {
  const code = fs.readFileSync(path.join(root(), 'workbench-sync.key'), 'ascii').trim();
  if (!/^[A-Za-z0-9_-]{43}$/.test(code)) throw new Error('同步密码暂不可用');
  clipboard.writeText(code);
  return true;
}

function copyAddress() {
  const { address } = status();
  if (!address) return false;
  clipboard.writeText(address);
  return true;
}

function copyPairingCode() {
  const { address } = status();
  if (!address) throw new Error('请先保存固定地址配置');
  const code = fs.readFileSync(path.join(root(), 'workbench-sync.key'), 'ascii').trim();
  if (!/^[A-Za-z0-9_-]{43}$/.test(code)) throw new Error('同步密码暂不可用');
  const payload = Buffer.from(JSON.stringify({ address, password: code }), 'utf8').toString('base64url');
  clipboard.writeText(`rw-pair://${payload}`);
  return true;
}

async function trends() {
  if (starting) await starting;
  if (changing || stopping) throw new Error('正在切换数据目录，请稍后重试');
  const directory = root();
  let rows;
  try {
    const result = await run(python, ['-B', '-X', 'utf8', path.join(bundle, 'asset_archive.py'),
      '--root', directory, 'trends'], { windowsHide: true, timeout: 15000, maxBuffer: 8 * 1024 * 1024 });
    rows = JSON.parse(result.stdout);
  } catch {
    throw new Error('暂时无法读取资产历史');
  }
  if (changing || directory !== root()) throw new Error('正在切换数据目录，请稍后重试');
  return rows;
}

async function exportCsv() {
  const picked = await dialog.showSaveDialog({ defaultPath: '每日资产历史.csv', filters: [{ name: 'CSV', extensions: ['csv'] }] });
  if (picked.canceled || !picked.filePath) return false;
  const destination = path.resolve(picked.filePath);
  if (!destination.toLowerCase().endsWith('.csv')) throw new Error('请选择 CSV 文件');
  await run(python, params('csv', root(), ['--target', destination]), { windowsHide: true, timeout: 20000 });
  return true;
}

function openData() {
  return shell.openPath(root()).then(error => {
    if (error) throw new Error('无法打开资产资料文件夹');
    return true;
  });
}

function saveTrendsConfig(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  try {
    const directory = root();
    fs.mkdirSync(directory, { recursive: true });
    const cleanRuleList = list => Array.isArray(list)
      ? list.slice(0, 12).map(r => ({
          amount: Math.max(0, Number(r?.amount) || 0),
          schedule: String(r?.schedule || 'workday').slice(0, 16),
        }))
      : [];
    const clean = {
      dcaRules: {
        growth: cleanRuleList(raw.dcaRules?.growth),
        stable: cleanRuleList(raw.dcaRules?.stable),
      },
      goals: Array.isArray(raw.goals)
        ? [...new Set(raw.goals.map(Number).filter(v => Number.isFinite(v) && v > 0).map(Math.round))].sort((a, b) => a - b).slice(0, 12)
        : [20000, 30000, 50000],
      monthlyIncome: Math.max(0, Number(raw.monthlyIncome) || 0),
      monthlyExpense: Math.max(0, Number(raw.monthlyExpense) || 0),
      cashReserve: Math.max(0, Number(raw.cashReserve) || 0),
      targetStablePct: Math.min(100, Math.max(0, Math.round(Number(raw.targetStablePct) || 0))),
      rateStable: Math.min(50, Math.max(0, Number(raw.rateStable) || 0)),
      rateGrowth: Math.min(50, Math.max(0, Number(raw.rateGrowth) || 0)),
      updatedAtUtc: new Date().toISOString(),
    };
    writeJson(path.join(directory, 'asset-trends-config.json'), clean);
    return true;
  } catch {
    return false;
  }
}

module.exports = { start, stop, reconfigure, status, devices, setEnabled, configure, refresh, copyPassword, copyAddress, copyPairingCode, trends, exportCsv, openData, saveTrendsConfig };
