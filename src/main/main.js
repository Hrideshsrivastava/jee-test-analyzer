const { app, BrowserWindow, ipcMain, dialog, shell, protocol, net, Menu, clipboard, nativeImage, powerMonitor } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { Store } = require('./store');
const { Importer, logoutPlatform, redetect } = require('./importer');
const updater = require('./updater');

// Only one copy of the app at a time — clicking the shortcut again just focuses it.
if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

protocol.registerSchemesAsPrivileged([
  { scheme: 'jta', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

// Data folder: <userData>/data, or JTA_DATA_DIR for portable installs / tests.
const DATA_DIR = process.env.JTA_DATA_DIR || path.join(app.getPath('userData'), 'data');
let store, importer, mainWin;

function send(ch, payload) { if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send(ch, payload); }

function createWindow() {
  mainWin = new BrowserWindow({
    width: 1360, height: 880, minWidth: 900, minHeight: 600,
    title: 'JEE Test Analyzer',
    backgroundColor: '#f6f7fb',
    autoHideMenuBar: true,
    icon: path.join(__dirname, '..', '..', 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false },
  });
  mainWin.loadFile(path.join(__dirname, '..', 'ui', 'index.html'));
  // Links inside the app open in the normal browser.
  mainWin.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  mainWin.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); } });
  guardWindow(mainWin);
  mainWin.webContents.on('context-menu', (_e, params) => showContextMenu(mainWin, params));
}

// During a timed attempt the window is locked: full screen, on top, and it can't be closed,
// minimised or reloaded. Ctrl+Alt+Del and similar system keys always work; no app can block them.
let locked = false;
function setLocked(on) {
  if (!mainWin || mainWin.isDestroyed()) { locked = false; return; }
  if (locked === on) return;
  locked = on;
  mainWin.setMinimizable(!on);
  mainWin.setAlwaysOnTop(on, 'screen-saver');
  mainWin.setKiosk(on);
  if (on) mainWin.focus();
}
function guardWindow(win) {
  win.on('close', (e) => { if (locked) e.preventDefault(); });
  win.on('query-session-end', () => { locked = false; }); // never hold up a Windows shutdown
  win.on('unresponsive', () => setLocked(false)); // never trap the student in a frozen app
  win.webContents.on('render-process-gone', () => setLocked(false));
  win.webContents.on('before-input-event', (e, input) => {
    if (!locked || input.type !== 'keyDown') return;
    const k = input.key.toLowerCase(), cmd = input.control || input.meta;
    if (['f11', 'f5', 'f12', 'alt'].includes(k) || (input.alt && k === 'f4') || (cmd && ['w', 'q', 'r', 'm', 'h', 'n'].includes(k)) || (input.control && input.meta && k === 'f') || (cmd && (input.shift || input.alt) && k === 'i')) e.preventDefault();
  });
}
app.on('before-quit', (e) => { if (locked) e.preventDefault(); });

// Local file behind a jta://img/<test>/<file> URL, or null.
function imageFileFor(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'jta:') return null;
    const [testId, file] = decodeURIComponent(u.pathname).replace(/^\//, '').split('/');
    const p = store.resolveImage(testId, file);
    return fs.existsSync(p) ? p : null;
  } catch { return null; }
}

// Right-click menu: copy / save images, and normal copy-paste for text.
function showContextMenu(win, params) {
  const items = [];
  if (params.mediaType === 'image' && params.srcURL) {
    const file = imageFileFor(params.srcURL);
    items.push({
      label: 'Copy image',
      click: () => {
        const img = file ? nativeImage.createFromPath(file) : null;
        if (img && !img.isEmpty()) clipboard.writeImage(img);
        else win.webContents.copyImageAt(params.x, params.y);
      },
    });
    if (file) {
      items.push({
        label: 'Save image as…',
        click: async () => {
          const r = await dialog.showSaveDialog(win, { defaultPath: path.basename(file), filters: [{ name: 'Image', extensions: [path.extname(file).slice(1) || 'png'] }] });
          if (!r.canceled && r.filePath) fs.copyFileSync(file, r.filePath);
        },
      });
    }
  }
  if (params.isEditable) {
    if (items.length) items.push({ type: 'separator' });
    items.push({ role: 'cut', enabled: params.editFlags.canCut }, { role: 'copy', enabled: params.editFlags.canCopy },
      { role: 'paste', enabled: params.editFlags.canPaste }, { type: 'separator' }, { role: 'selectAll' });
  } else if (params.selectionText && params.selectionText.trim()) {
    if (items.length) items.push({ type: 'separator' });
    items.push({ role: 'copy' });
  }
  if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
}

app.on('second-instance', () => { if (mainWin) { if (mainWin.isMinimized()) mainWin.restore(); mainWin.focus(); } });

app.whenReady().then(() => {
  store = new Store(DATA_DIR);
  importer = new Importer(store, send);

  // jta://img/<testId>/<file>  -> local image file
  protocol.handle('jta', (req) => {
    const u = new URL(req.url);
    const [testId, file] = decodeURIComponent(u.pathname).replace(/^\//, '').split('/');
    try { return net.fetch(pathToFileURL(store.resolveImage(testId, file)).toString()); }
    catch { return new Response('not found', { status: 404 }); }
  });

  const h = (ch, fn) => ipcMain.handle(ch, async (_e, ...args) => fn(...args));
  h('settings:get', () => store.settings());
  h('settings:save', (s) => store.saveSettings(s));
  h('tests:list', () => store.listTests().map(({ questions, ...t }) => ({ ...t, questions: questions.map(({ n, status, marks, subject, timeSec, analysis, type, correctAnswer }) => ({ n, status, marks, subject, timeSec, analysis, type, correctAnswer })) })));
  h('tests:get', (id) => store.getTest(id));
  h('tests:all', () => store.listTests());
  h('tests:save', (t) => store.saveTest(t));
  h('tests:updateQuestion', (id, n, patch) => store.updateQuestion(id, n, patch));
  h('tests:redetect', (id) => redetect(store, id));
  h('tests:renameSubject', (id, from, to) => { const t = store.getTest(id); let c = 0; for (const q of t.questions) if ((q.subject || null) === (from === 'Unassigned' ? null : from)) { q.subject = to.trim() || null; c++; } store.saveTest(t); return c; });
  h('attempt:start', (id, sec) => store.startAttempt(id, sec));
  h('attempt:answer', (id, aid, n, answer, seen) => store.answerAttempt(id, aid, n, answer, seen));
  h('attempt:analysed', (id, aid, n, first) => store.markAnalysed(id, aid, n, first));
  h('attempt:finish', (id, aid) => store.finishAttempt(id, aid));
  h('attempt:active', () => store.activeAttempt());
  h('attempt:lock', (on) => setLocked(!!on));
  h('att:add', (id, n, att) => store.addAttachment(id, n, att));
  h('att:update', (id, n, attId, patch) => store.updateAttachment(id, n, attId, patch));
  h('att:remove', (id, n, attId) => store.removeAttachment(id, n, attId));
  h('tests:delete', async (id) => {
    const r = await dialog.showMessageBox(mainWin, { type: 'warning', buttons: ['Delete', 'Cancel'], defaultId: 1, cancelId: 1, message: 'Delete this test and all your notes for it?', detail: 'This cannot be undone. Export a backup first if you are unsure.' });
    if (r.response !== 0) return false;
    store.deleteTest(id); return true;
  });
  h('import:start', (url, opts) => importer.run(url, opts));
  h('import:cancel', () => importer.cancel());
  h('import:show', () => importer.showWindow());
  h('platform:logout', () => logoutPlatform());
  h('data:openFolder', () => shell.openPath(DATA_DIR));
  h('data:path', () => DATA_DIR);
  h('backup:export', async () => {
    const r = await dialog.showSaveDialog(mainWin, { defaultPath: `jee-analyzer-backup-${new Date().toISOString().slice(0, 10)}.json`, filters: [{ name: 'Backup', extensions: ['json'] }] });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, JSON.stringify(store.exportAll()));
    return r.filePath;
  });
  h('backup:import', async () => {
    const r = await dialog.showOpenDialog(mainWin, { properties: ['openFile'], filters: [{ name: 'Backup', extensions: ['json'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    return store.importAll(JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8')));
  });

  h('app:version', () => app.getVersion());
  h('update:get', () => updater.getState());
  h('update:check', () => updater.checkNow());
  h('update:install', () => updater.installNow());
  h('clipboard:read', () => readClipboard());
  h('image:copy', (url) => { const f = imageFileFor(url); if (!f) return false; clipboard.writeImage(nativeImage.createFromPath(f)); return true; });

  createWindow();
  powerMonitor.on('shutdown', () => { locked = false; });
  if (!process.env.JTA_E2E) updater.init(send);
  if (process.env.JTA_E2E) mainWin.webContents.once('did-finish-load', () => require('../../test/e2e')({ importer, store, getWin: () => mainWin }));
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

// What the Paste button can use: an image (screenshot / "Copy image"), image files copied in
// the file manager (e.g. a downloaded picture), or plain text.
const IMG_MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
function copiedFilePaths() {
  const out = [];
  try {
    if (process.platform === 'win32') {
      const raw = clipboard.readBuffer('FileNameW');
      if (raw.length) out.push(...raw.toString('ucs2').split('\0').filter(Boolean));
    } else if (process.platform === 'darwin') {
      const u = clipboard.read('public.file-url');
      if (u) out.push(decodeURIComponent(u.replace(/^file:\/\//, '')));
    } else {
      const list = clipboard.read('text/uri-list') || clipboard.readBuffer('x-special/gnome-copied-files').toString();
      out.push(...list.split(/\r?\n/).filter((l) => l.startsWith('file://')).map((l) => decodeURIComponent(l.replace(/^file:\/\//, ''))));
    }
  } catch { /* format not on the clipboard */ }
  return out;
}
function readClipboard() {
  const images = [];
  for (const f of copiedFilePaths()) {
    const mime = IMG_MIME[path.extname(f).toLowerCase()];
    try { if (mime && fs.statSync(f).isFile()) images.push({ data: fs.readFileSync(f).toString('base64'), mime }); } catch { /* unreadable */ }
  }
  if (!images.length) {
    const img = clipboard.readImage();
    if (!img.isEmpty()) images.push({ data: img.toPNG().toString('base64'), mime: 'image/png' });
  }
  return { images, text: images.length ? '' : clipboard.readText() };
}

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
