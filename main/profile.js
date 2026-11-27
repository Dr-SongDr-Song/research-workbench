'use strict';

const { app } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const portable = fs.existsSync(path.join(process.resourcesPath, 'portable.flag'));
if (portable) {
  const profile = path.join(path.dirname(process.execPath), 'Profile');
  fs.mkdirSync(profile, { recursive: true });
  app.setPath('userData', profile);
}

const agenda = portable ? path.join(app.getPath('userData'), 'sync-internal') : path.join(local, 'ResearchAgenda');
function setLoginItem(enabled) {
  const settings = { openAtLogin: enabled, path: process.execPath };
  if (portable) settings.name = 'ResearchWorkbenchPortable';
  app.setLoginItemSettings(settings);
}

module.exports = { portable, local, agenda, setLoginItem, agendaPort: portable ? 39855 : 39852, gatewayPort: portable ? 39854 : 39853 };
