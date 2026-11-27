'use strict';

const { app } = require('electron');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { portable, local } = require('./profile');

const bundle = path.join(__dirname, 'asset-center');
const bundledPython = path.join(bundle, 'python', 'python.exe');
const python = fs.existsSync(bundledPython) ? bundledPython :
  path.join(local, 'Programs', 'Python', 'Python312', 'python.exe');
const rootFor = dataDir => path.join(dataDir, 'asset-center');

function copy(source, destination) {
  if (!fs.existsSync(source)) return;
  try {
    execFileSync(python, ['-X', 'utf8', path.join(bundle, 'workbench_mobile.py'),
      'copy', '--root', source, '--target', destination], { windowsHide: true, timeout: 25000 });
  } catch {
    throw new Error('资产资料复制失败，请检查数据目录和可用空间');
  }
}

function migrate(dataDir) {
  if (portable) return;
  const profile = app.getPath('userData');
  const marker = path.join(profile, 'assets-in-data-v1');
  if (fs.existsSync(marker)) return;
  const root = rootFor(dataDir);
  const old = path.join(profile, 'asset-center');
  if (!fs.existsSync(path.join(root, 'asset-history.sqlite'))) copy(old, root);
  fs.writeFileSync(marker, '', { flag: 'wx' });
}

function copyBetween(from, to) {
  copy(rootFor(from), rootFor(to));
}

module.exports = { bundle, python, rootFor, copyBetween, migrate };
