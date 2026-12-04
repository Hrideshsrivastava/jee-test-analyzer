// Automatic updates from GitHub Releases (Windows installer and Linux AppImage).
// The app checks on start and every 4 hours, downloads a newer version in the
// background, then shows "Restart to update". If the student just closes the app,
// the update is installed on quit anyway.
const { app } = require('electron');

let autoUpdater = null;
let state = { status: 'idle', version: null, progress: 0, error: null };
let sendFn = () => {};

function supported() {
  if (!app.isPackaged) return { ok: false, why: 'Updates only work in the installed app (not when running from source; use git pull there).' };
  if (process.platform === 'darwin') return { ok: false, why: 'On Mac, download the new version from the Releases page.' };
  if (process.platform === 'linux' && !process.env.APPIMAGE) return { ok: false, why: 'Auto-update works with the AppImage. For the .deb, install the new version from the Releases page.' };
  return { ok: true };
}

function set(patch) {
  state = { ...state, ...patch };
  sendFn('update:state', state);
}

function init(send) {
  sendFn = send;
  const s = supported();
  if (!s.ok) { state = { ...state, status: 'unsupported', error: s.why }; return; }
  ({ autoUpdater } = require('electron-updater'));
  // Small log next to the data folder, for troubleshooting updates.
  const fs = require('fs'), path = require('path');
  const logFile = path.join(app.getPath('userData'), 'update.log');
  try { if (fs.statSync(logFile).size > 512 * 1024) fs.rmSync(logFile); } catch {}
  const write = (lvl) => (...a) => { try { fs.appendFileSync(logFile, `${new Date().toISOString()} [${lvl}] ${a.map(String).join(' ')}\n`); } catch {} };
  autoUpdater.logger = { info: write('info'), warn: write('warn'), error: write('error'), debug: () => {} };
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => set({ status: 'checking', error: null }));
  autoUpdater.on('update-available', (i) => set({ status: 'downloading', version: i.version, progress: 0 }));
  autoUpdater.on('update-not-available', () => set({ status: 'latest' }));
  autoUpdater.on('download-progress', (p) => set({ status: 'downloading', progress: Math.round(p.percent || 0) }));
  autoUpdater.on('update-downloaded', (i) => set({ status: 'ready', version: i.version, progress: 100 }));
  autoUpdater.on('error', (e) => set({ status: 'error', error: String(e && e.message || e).split('\n')[0] }));
  const check = () => autoUpdater.checkForUpdates().catch(() => {});
  setTimeout(check, 5000);
  setInterval(check, 4 * 60 * 60 * 1000);
}

function checkNow() {
  if (!autoUpdater) return state;
  autoUpdater.checkForUpdates().catch(() => {});
  return state;
}

function installNow() {
  if (autoUpdater && state.status === 'ready') autoUpdater.quitAndInstall(false, true);
}

module.exports = { init, checkNow, installNow, getState: () => ({ ...state, current: app.getVersion() }) };
