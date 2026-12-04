// Creates a desktop shortcut that starts the app with one click (no terminal needed).
//   npm run shortcut
// Use this when running from the source folder. The installer from `npm run dist:*`
// creates its own shortcut, so you don't need this then.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const appDir = path.resolve(__dirname, '..');
const electron = require('electron'); // absolute path to the Electron binary
const name = 'JEE Test Analyzer';

function desktopDir() {
  if (process.platform === 'win32') {
    try {
      return execFileSync('powershell', ['-NoProfile', '-Command', '[Environment]::GetFolderPath("Desktop")'], { encoding: 'utf8' }).trim();
    } catch {}
  }
  if (process.platform === 'linux') {
    try { const d = execFileSync('xdg-user-dir', ['DESKTOP'], { encoding: 'utf8' }).trim(); if (d) return d; } catch {}
  }
  return path.join(os.homedir(), 'Desktop');
}

const desk = desktopDir();
fs.mkdirSync(desk, { recursive: true });

if (process.platform === 'win32') {
  const lnk = path.join(desk, `${name}.lnk`);
  const ps = [
    '$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:JTA_LNK)',
    '$s.TargetPath = $env:JTA_EXE',
    '$s.Arguments = \'"\' + $env:JTA_DIR + \'"\'',
    '$s.WorkingDirectory = $env:JTA_DIR',
    '$s.IconLocation = $env:JTA_ICO',
    '$s.Description = "Analyse your test papers"',
    '$s.Save()',
  ].join('; ');
  execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps], {
    env: { ...process.env, JTA_LNK: lnk, JTA_EXE: electron, JTA_DIR: appDir, JTA_ICO: path.join(appDir, 'build', 'icon.ico') },
    stdio: 'inherit',
  });
  console.log('Created', lnk);
} else if (process.platform === 'darwin') {
  const target = path.join(desk, `${name}.app`);
  const q = (s) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const script = `do shell script "nohup " & quoted form of "${q(electron)}" & " " & quoted form of "${q(appDir)}" & " > /dev/null 2>&1 &"`;
  fs.rmSync(target, { recursive: true, force: true });
  execFileSync('osacompile', ['-o', target, '-e', script], { stdio: 'inherit' });
  try { // use our icon
    const icns = path.join(os.tmpdir(), 'jta.icns');
    const set = path.join(os.tmpdir(), 'jta.iconset');
    fs.mkdirSync(set, { recursive: true });
    for (const s of [16, 32, 128, 256, 512]) execFileSync('sips', ['-z', String(s), String(s), path.join(appDir, 'build', 'icon.png'), '--out', path.join(set, `icon_${s}x${s}.png`)], { stdio: 'ignore' });
    execFileSync('iconutil', ['-c', 'icns', set, '-o', icns]);
    fs.copyFileSync(icns, path.join(target, 'Contents', 'Resources', 'applet.icns'));
  } catch {}
  console.log('Created', target);
} else {
  const entry = [
    '[Desktop Entry]', 'Type=Application', `Name=${name}`, 'Comment=Analyse your test papers',
    `Exec="${electron}" "${appDir}"`, `Icon=${path.join(appDir, 'build', 'icon.png')}`, 'Terminal=false', 'Categories=Education;',
  ].join('\n') + '\n';
  const files = [path.join(desk, 'jee-test-analyzer.desktop'), path.join(os.homedir(), '.local', 'share', 'applications', 'jee-test-analyzer.desktop')];
  for (const f of files) {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, entry, { mode: 0o755 });
    try { execFileSync('gio', ['set', f, 'metadata::trusted', 'true'], { stdio: 'ignore' }); } catch {}
  }
  console.log('Created', files.join(' and '));
}
console.log('Double-click the shortcut to open JEE Test Analyzer.');
