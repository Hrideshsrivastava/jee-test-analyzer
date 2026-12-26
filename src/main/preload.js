const { contextBridge, ipcRenderer } = require('electron');

const call = (ch) => (...args) => ipcRenderer.invoke(ch, ...args);

contextBridge.exposeInMainWorld('api', {
  settings: { get: call('settings:get'), save: call('settings:save') },
  tests: {
    list: call('tests:list'), get: call('tests:get'), all: call('tests:all'),
    save: call('tests:save'), updateQuestion: call('tests:updateQuestion'), remove: call('tests:delete'),
    redetect: call('tests:redetect'), renameSubject: call('tests:renameSubject'),
  },
  attempts: { start: call('attempt:start'), answer: call('attempt:answer'), analysed: call('attempt:analysed'), finish: call('attempt:finish'), active: call('attempt:active'), lock: call('attempt:lock') },
  attachments: { add: call('att:add'), update: call('att:update'), remove: call('att:remove') },
  importer: {
    start: call('import:start'), cancel: call('import:cancel'), show: call('import:show'),
    onProgress: (fn) => { const l = (_e, p) => fn(p); ipcRenderer.on('import:progress', l); return () => ipcRenderer.removeListener('import:progress', l); },
  },
  platformLogout: call('platform:logout'),
  appVersion: call('app:version'),
  copyImage: call('image:copy'),
  readClipboard: call('clipboard:read'),
  updates: {
    get: call('update:get'), check: call('update:check'), install: call('update:install'),
    onState: (fn) => { const l = (_e, p) => fn(p); ipcRenderer.on('update:state', l); return () => ipcRenderer.removeListener('update:state', l); },
  },
  data: { openFolder: call('data:openFolder'), path: call('data:path') },
  backup: { export: call('backup:export'), import: call('backup:import') },
});
