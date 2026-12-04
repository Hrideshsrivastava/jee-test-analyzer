// Launches the real Electron app in test mode against the fixture site.
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const electron = require('electron'); // path to the binary

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jta-e2e-'));
const args = ['.'];
// Chromium's sandbox can't start as root or on CI runners (e.g. Ubuntu 24.04 blocks it), so turn it off for tests only.
if (process.platform === 'linux' && ((process.getuid && process.getuid() === 0) || process.env.CI)) args.push('--no-sandbox');
let cmd = electron, cmdArgs = args;
if (process.platform === 'linux' && !process.env.DISPLAY) { cmd = 'xvfb-run'; cmdArgs = ['-a', '-s', '-screen 0 1440x1000x24', electron, ...args]; }
const r = spawnSync(cmd, cmdArgs, { cwd: path.join(__dirname, '..'), stdio: 'inherit', env: { ...process.env, JTA_E2E: '1', JTA_DATA_DIR: dataDir } });
fs.rmSync(dataDir, { recursive: true, force: true });
process.exit(r.status ?? 1);
