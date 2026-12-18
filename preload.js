'use strict';

/**
 * 安全桥：向渲染进程暴露白名单 API（contextIsolation 开启）
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  app: {
    getVersion: () => ipcRenderer.invoke('app:getVersion'),
    restart: () => ipcRenderer.invoke('app:restart'),
    getAutoLaunch: () => ipcRenderer.invoke('app:getAutoLaunch'),
    setAutoLaunch: (on) => ipcRenderer.invoke('app:setAutoLaunch', on)
  },
  store: {
    list: (d) => ipcRenderer.invoke('store:list', d),
    create: (d, r) => ipcRenderer.invoke('store:create', d, r),
    update: (d, id, p) => ipcRenderer.invoke('store:update', d, id, p),
    remove: (d, id) => ipcRenderer.invoke('store:remove', d, id),
    batchCreate: (d, rs) => ipcRenderer.invoke('store:batchCreate', d, rs),
    upsertBy: (d, k, r) => ipcRenderer.invoke('store:upsertBy', d, k, r),
    getSettings: () => ipcRenderer.invoke('store:getSettings'),
    saveSettings: (p) => ipcRenderer.invoke('store:saveSettings', p),
    getDataDir: () => ipcRenderer.invoke('store:getDataDir'),
    openDataDir: () => ipcRenderer.invoke('store:openDataDir'),
    backup: () => ipcRenderer.invoke('store:backup'),
    taskStats: () => ipcRenderer.invoke('store:taskStats'),
    setDataDir: (p) => ipcRenderer.invoke('store:setDataDir', p),
    resetDataDir: () => ipcRenderer.invoke('store:resetDataDir'),
    copyTo: (p) => ipcRenderer.invoke('store:copyTo', p),
    restoreFrom: (p) => ipcRenderer.invoke('store:restoreFrom', p)
  },
  ach: {
    addFiles: (paths) => ipcRenderer.invoke('ach:addFiles', paths),
    removeFile: (stored) => ipcRenderer.invoke('ach:removeFile', stored),
    openFile: (stored) => ipcRenderer.invoke('ach:openFile', stored)
  },
  reader: {
    ensure: () => ipcRenderer.invoke('reader:ensure'),
    stop: () => ipcRenderer.invoke('reader:stop'),
    openExternal: () => ipcRenderer.invoke('reader:openExternal'),
    current: () => ipcRenderer.invoke('reader:current'),
    state: () => ipcRenderer.invoke('reader:state'),
    post: (apiPath, body) => ipcRenderer.invoke('reader:post', apiPath, body)
  },
  project: {
    pickAsset: () => ipcRenderer.invoke('project:pickAsset'),
    openResource: (id, assetId) => ipcRenderer.invoke('project:openResource', id, assetId),
    listFiles: (id) => ipcRenderer.invoke('project:listFiles', id),
    pinFile: (id, relative) => ipcRenderer.invoke('project:pinFile', id, relative),
    openFile: (id, relative, reveal) => ipcRenderer.invoke('project:openFile', id, relative, reveal),
    saveVersion: (id, relative, name, note) => ipcRenderer.invoke('project:saveVersion', id, relative, name, note),
    archiveSummary: (id, selection) => ipcRenderer.invoke('project:archiveSummary', id, selection),
    exportArchive: (id, selection) => ipcRenderer.invoke('project:exportArchive', id, selection),
    openArchive: (id, index) => ipcRenderer.invoke('project:openArchive', id, index)
  },
  dialog: {
    pickProjectFolder: () => ipcRenderer.invoke('dialog:pickProjectFolder'),
    pickPdf: () => ipcRenderer.invoke('dialog:pickPdf'),
    pickImage: () => ipcRenderer.invoke('dialog:pickImage'),
    pickDataFolder: (o) => ipcRenderer.invoke('dialog:pickDataFolder', o),
    pickAchievementFiles: () => ipcRenderer.invoke('dialog:pickAchievementFiles'),
    exportMarkdown: (o) => ipcRenderer.invoke('dialog:exportMarkdown', o),
    exportMarkdowns: (o) => ipcRenderer.invoke('dialog:exportMarkdowns', o)
  },
  fs: {
    scanTree: (p, d) => ipcRenderer.invoke('fs:scanTree', p, d),
    readImage: (f) => ipcRenderer.invoke('fs:readImage', f),
    buildGraph: (p) => ipcRenderer.invoke('fs:buildGraph', p),
    readTextFile: (p) => ipcRenderer.invoke('fs:readTextFile', p),
    pathInfo: (p) => ipcRenderer.invoke('fs:pathInfo', p)
  },
  pdf: {
    extract: (p) => ipcRenderer.invoke('pdf:extract', p)
  },
  github: {
    searchTrending: (k, n) => ipcRenderer.invoke('github:searchTrending', k, n),
    repoReleases: (f, n) => ipcRenderer.invoke('github:repoReleases', f, n),
    repoInfo: (f) => ipcRenderer.invoke('github:repoInfo', f),
    trending: (o) => ipcRenderer.invoke('github:trending', o)
  },
  ai: {
    providers: () => ipcRenderer.invoke('ai:providers'),
    test: (s) => ipcRenderer.invoke('ai:test', s),
    chat: (m, o) => ipcRenderer.invoke('ai:chat', m, o),
    chatTools: (m, t, o) => ipcRenderer.invoke('ai:chatTools', m, t, o),
    summarizeLiterature: (meta) => ipcRenderer.invoke('ai:summarizeLiterature', meta),
    polishReport: (c, t) => ipcRenderer.invoke('ai:polishReport', c, t),
    splitTask: (t) => ipcRenderer.invoke('ai:splitTask', t),
    parseNaturalTask: (t) => ipcRenderer.invoke('ai:parseNaturalTask', t),
    isConfigured: () => ipcRenderer.invoke('ai:isConfigured')
  },
  report: {
    generate: (t, d, o) => ipcRenderer.invoke('report:generate', t, d, o)
  },
  zotero: {
    test: (config) => ipcRenderer.invoke('zotero:test', config),
    sync: (config) => ipcRenderer.invoke('zotero:sync', config)
  },
  shell: {
    openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url)
  },
  pet: {
    isDesktop: () => ipcRenderer.invoke('pet:isDesktop'),
    setEnabled: (b) => ipcRenderer.invoke('pet:setEnabled', b),
    openChat: () => ipcRenderer.invoke('pet:openChat'),
    closeChat: () => ipcRenderer.invoke('pet:closeChat'),
    setMode: (m) => ipcRenderer.invoke('pet:setMode', m),
    getState: () => ipcRenderer.invoke('pet:getState'),
    focusMain: () => ipcRenderer.invoke('pet:focusMain'),
    move: (dx, dy) => ipcRenderer.invoke('pet:move', dx, dy),
    onModeChanged: (cb) => ipcRenderer.on('pet:mode-changed', (e, m) => cb(m))
  },
  workbenchSync: {
    status: () => ipcRenderer.invoke('workbench-sync:status'),
    devices: () => ipcRenderer.invoke('workbench-sync:devices'),
    enable: (on) => ipcRenderer.invoke('workbench-sync:enable', on),
    trends: () => ipcRenderer.invoke('workbench-sync:trends'),
    refresh: () => ipcRenderer.invoke('workbench-sync:refresh'),
    copyAddress: () => ipcRenderer.invoke('workbench-sync:copy-address'),
    copyPassword: () => ipcRenderer.invoke('workbench-sync:copy-password'),
    copyPairingCode: () => ipcRenderer.invoke('workbench-sync:copy-pairing'),
    exportCsv: () => ipcRenderer.invoke('workbench-sync:export-csv'),
    configure: (address, token) => ipcRenderer.invoke('workbench-sync:configure', address, token),
    openData: () => ipcRenderer.invoke('workbench-sync:open-data'),
    saveTrendsConfig: (cfg) => ipcRenderer.invoke('workbench-sync:save-trends-config', cfg),
    onDataChanged: (cb) => ipcRenderer.on('workbench-sync:agenda-changed', (e, payload) => cb(payload)),
  },
  reminder: {
    recent: () => ipcRenderer.invoke('reminder:recent'),
    interact: () => ipcRenderer.invoke('reminder:interact'),
    whatNow: () => ipcRenderer.invoke('reminder:whatNow'),
    openTasks: () => ipcRenderer.invoke('reminder:openTasks'),
    onMessage: (cb) => ipcRenderer.on('pet:reminder', (e, msg) => cb(msg)),
    onOpenTasks: (cb) => ipcRenderer.on('reminder:open-tasks', () => cb())
  },
  pm: {
    pickFiles: () => ipcRenderer.invoke('pm:pickFiles'),
    openFile: (p) => ipcRenderer.invoke('pm:openFile', p),
    revealFile: (p) => ipcRenderer.invoke('pm:revealFile', p),
    fileExists: (p) => ipcRenderer.invoke('pm:fileExists', p),
    saveNote: (key, change) => ipcRenderer.invoke('pm:saveNote', key, change),
    readFolder: (key, folder) => ipcRenderer.invoke('pm:readFolder', key, folder),
    openFolder: (key, sub) => ipcRenderer.invoke('pm:openFolder', key, sub),
    findFiles: (key, query) => ipcRenderer.invoke('pm:findFiles', key, query),
    addShortcut: (key, target) => ipcRenderer.invoke('pm:addShortcut', key, target),
    pickShortcutFolder: (key) => ipcRenderer.invoke('pm:pickShortcutFolder', key),
    removeShortcut: (key, id) => ipcRenderer.invoke('pm:removeShortcut', key, id),
    shortcutStatus: (key) => ipcRenderer.invoke('pm:shortcutStatus', key),
    relocateShortcut: (key, id) => ipcRenderer.invoke('pm:relocateShortcut', key, id)
  },
  site: {
    status: () => ipcRenderer.invoke('site:status'),
    preview: () => ipcRenderer.invoke('site:preview'),
    sync: () => ipcRenderer.invoke('site:sync'),
    importFromSite: () => ipcRenderer.invoke('site:import'),
    pickDir: () => ipcRenderer.invoke('site:pickDir'),
    setUrl: (url) => ipcRenderer.invoke('site:setUrl', url),
    setAuto: (enabled) => ipcRenderer.invoke('site:setAuto', enabled),
    openPublish: () => ipcRenderer.invoke('site:openPublish'),
    openWindow: () => ipcRenderer.invoke('site:openWindow'),
    setViewport: (width, height) => ipcRenderer.invoke('site:viewport', { width, height })
  }
});

;contextBridge.exposeInMainWorld('powerLog',{
  read:(day,full)=>ipcRenderer.invoke('meter:read',day,full),
  summary:(limit)=>ipcRenderer.invoke('meter:summary',limit),
  openDir:()=>ipcRenderer.invoke('meter:openDir')
});
;contextBridge.exposeInMainWorld('usageLog',{
  read:(day,full)=>ipcRenderer.invoke('usage:read',day,full),
  summary:(limit)=>ipcRenderer.invoke('usage:summary',limit),
  openDir:()=>ipcRenderer.invoke('meter:openDir')
});
;contextBridge.exposeInMainWorld('elsevierTracker',{
  fetch:(input)=>ipcRenderer.invoke('submissions:elsevierFetch',input),
  openWechat:(url)=>ipcRenderer.invoke('submissions:elsevierWechatSync',url)
});

