'use strict';

/**
 * 论文阅读助手（Paper Reading Assistant）本地服务托管
 *
 * 目标程序是一个自包含的 Python HTTP 服务：
 *   pythonw app.py --serve-only --connection-file <json>
 * 启动后它把 { url, token, port } 写入 connection-file，页面地址形如
 *   http://127.0.0.1:<port>/#<token>
 *
 * 这里只负责：复用已在跑的实例 / 没跑就拉起来 / 停止 / 交给系统浏览器打开。
 */

const { app, shell } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const READER_DIR = process.env.PAPER_READER_DIR || '';
const PY_CANDIDATES = [
  process.env.PAPER_READER_PYTHON || '',
  'pythonw',
  'python'
].filter(Boolean);

let child = null;
let cachedUrl = '';

function connectionFile() {
  return path.join(app.getPath('userData'), 'reader-connection.json');
}

function readConnection() {
  try {
    const raw = fs.readFileSync(connectionFile(), 'utf-8');
    const info = JSON.parse(raw);
    if (info && typeof info.url === 'string' && info.url) return info;
  } catch (error) {
    /* 尚未生成或已损坏，按未启动处理 */
  }
  return null;
}

async function isAlive(url) {
  try {
    const base = String(url).split('#')[0];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const res = await fetch(base, { signal: controller.signal });
    clearTimeout(timer);
    return res.status >= 200 && res.status < 500;
  } catch (error) {
    return false;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function ensureRunning() {
  if (cachedUrl && (await isAlive(cachedUrl))) return cachedUrl;

  const existing = readConnection();
  if (existing && (await isAlive(existing.url))) {
    cachedUrl = existing.url;
    return cachedUrl;
  }

  try { fs.unlinkSync(connectionFile()); } catch (error) { /* ignore */ }

  const entry = path.join(READER_DIR, 'app.py');
  if (!fs.existsSync(entry)) throw new Error(`找不到论文阅读助手程序：${entry}`);

  const python = PY_CANDIDATES.find((p) => fs.existsSync(p));
  if (!python) throw new Error('找不到 Python 运行环境，请检查 .codex/runtimes/nature-skills/venv');

  child = spawn(python, [entry, '--serve-only', '--connection-file', connectionFile()], {
    cwd: READER_DIR,
    stdio: 'ignore',
    windowsHide: true
  });
  child.on('exit', () => { child = null; });
  child.on('error', () => { child = null; });

  for (let i = 0; i < 80; i++) {
    await sleep(250);
    const info = readConnection();
    if (info && info.url && (await isAlive(info.url))) {
      cachedUrl = info.url;
      return cachedUrl;
    }
  }
  throw new Error('论文阅读助手启动超时（20 秒内未就绪）');
}

function stop() {
  if (child) {
    try { child.kill(); } catch (error) { /* ignore */ }
    child = null;
  }
  cachedUrl = '';
  try { fs.unlinkSync(connectionFile()); } catch (error) { /* ignore */ }
  return true;
}

function currentUrl() {
  if (cachedUrl) return cachedUrl;
  const info = readConnection();
  return info ? info.url : '';
}

async function openExternal() {
  const url = currentUrl();
  if (!url) throw new Error('服务尚未启动');
  await shell.openExternal(url);
  return true;
}

/**
 * 以内嵌页同一套协议访问本地服务。
 * 令牌只从 connection-file 里取，渲染层拿不到，也不直接连 127.0.0.1。
 */
function splitUrl(url) {
  const [base, hash] = String(url).split('#');
  return { base, token: hash || '' };
}

async function callApi(method, apiPath, body) {
  const url = await ensureRunning();
  const { base, token } = splitUrl(url);
  const headers = { 'X-Reader-Token': token };
  const init = { method, headers };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(base + apiPath, init);
  const raw = await res.text();
  let data = {};
  if (raw) {
    try { data = JSON.parse(raw); } catch (error) { data = { error: raw.slice(0, 300) }; }
  }
  if (!res.ok) throw new Error(data.error || `请求失败（HTTP ${res.status}）`);
  return data;
}

function state() {
  return callApi('GET', '/api/state');
}

function post(apiPath, body) {
  if (typeof apiPath !== 'string' || !apiPath.startsWith('/api/')) {
    return Promise.reject(new Error('非法的接口路径'));
  }
  return callApi('POST', apiPath, body || {});
}

module.exports = { ensureRunning, stop, openExternal, currentUrl, state, post, READER_DIR };
