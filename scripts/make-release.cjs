// Packs share-ready releases: double-clickable app + everything it needs.
// Usage: node scripts/make-release.cjs   (run AFTER node scripts/build-safe.cjs)
// Output: release/PlainNotes-win64.zip + release/PlainNotes-linux-x64.tar.gz
//   (git-ignored, attach them to a GitHub release). The tarball (not zip)
//   is used for Linux because zip does not preserve the executable bit.
const { execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist', 'plainnotes');

for (const f of ['plainnotes-win_x64.exe', 'resources.neu']) {
  if (!fs.existsSync(path.join(dist, f))) {
    console.error('missing ' + f + ' — run node scripts/build-safe.cjs first');
    process.exit(1);
  }
}
if (!fs.existsSync(path.join(root, 'public', 'icon.png'))) {
  console.error('missing public/icon.png');
  process.exit(1);
}

// Stage only what a friend needs (never the live log or storage).
// The exe ships as PlainNotes.exe with our icon stamped on it.
const stage = path.join(root, 'release', 'stage', 'PlainNotes');
fs.rmSync(path.dirname(stage), { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });
fs.copyFileSync(path.join(dist, 'plainnotes-win_x64.exe'), path.join(stage, 'PlainNotes.exe'));
fs.copyFileSync(path.join(dist, 'resources.neu'), path.join(stage, 'resources.neu'));
fs.copyFileSync(path.join(root, 'public', 'icon.png'), path.join(stage, 'icon.png'));
try {
  execSync(
    `"${path.join(root, 'scripts', 'tools', 'rcedit-x64.exe')}" "${path.join(stage, 'PlainNotes.exe')}" --set-icon "${path.join(root, 'public', 'icon.ico')}"`,
    { stdio: 'pipe', shell: true }
  );
  console.log('stamped PlainNotes.exe with the app icon');
} catch (e) {
  console.log('icon stamping skipped (rcedit unavailable) — exe still works, just with the default icon');
}
const readme =
  'PlainNotes\r\n' +
  '==========\r\n' +
  '\r\n' +
  '1. Unzip this folder anywhere you like.\r\n' +
  '2. Double-click PlainNotes.exe to start. That is the whole install.\r\n' +
  '   (No setup, no admin rights. Keep all files in this folder together.)\r\n' +
  '\r\n' +
  'First launch needs WebView2 (ships with Windows 10/11).\r\n' +
  'Everything is stored on your computer; sync is peer-to-peer.\r\n' +
  '\r\n' +
  'Syncing with a friend? One of you runs the f2f relay from the repo:\r\n' +
  '  node f2f/relay.cjs\r\n' +
  'then share your room invite from the Multiplayer panel.\r\n' +
  'See docs/f2f.md in the repo for the full guide.\r\n';
fs.writeFileSync(path.join(stage, 'ReadMe-first.txt'), readme);

const zip = path.join(root, 'release', 'PlainNotes-win64.zip');
if (fs.existsSync(zip)) fs.rmSync(zip);
execSync(
  'powershell -NoProfile -Command "Compress-Archive -Path \'' + stage + '\' -DestinationPath \'' + zip + '\' -Force"',
  { stdio: 'inherit', shell: true }
);
fs.rmSync(path.join(root, 'release', 'stage'), { recursive: true, force: true });
console.log('release ready: ' + zip + ' (' + (fs.statSync(zip).size / 1048576).toFixed(1) + ' MB)');

// ---- Linux tarball ----
const linBin = 'plainnotes-linux_x64';
if (!fs.existsSync(path.join(dist, linBin))) {
  console.error('missing ' + linBin + ' — run node scripts/build-safe.cjs first');
  process.exit(1);
}
const linStage = path.join(root, 'release', 'stage-lin', 'PlainNotes');
fs.rmSync(path.dirname(linStage), { recursive: true, force: true });
fs.mkdirSync(linStage, { recursive: true });
fs.copyFileSync(path.join(dist, linBin), path.join(linStage, 'plainnotes'));
fs.copyFileSync(path.join(dist, 'resources.neu'), path.join(linStage, 'resources.neu'));
fs.copyFileSync(path.join(root, 'public', 'icon.png'), path.join(linStage, 'icon.png'));
const linReadme = [
  'PlainNotes',
  '==========',
  '',
  '1. Extract this folder anywhere you like.',
  '2. Double-click Start-PlainNotes.sh (or run ./plainnotes). That is the whole install.',
  '   (No setup, no root needed. Keep all files in this folder together.',
  '   If it refuses to launch, run: chmod +x plainnotes Start-PlainNotes.sh)',
  '',
  'Linux needs WebKit2GTK for the app window — e.g. on Debian/Ubuntu:',
  '  sudo apt install libwebkit2gtk-4.1-0',
  '(if that package is unknown on your distro, look for libwebkit2gtk-4.0 instead).',
  'Everything is stored on your computer; sync is peer-to-peer.',
  '',
  'Syncing with a friend? One of you runs the f2f relay from the repo:',
  '  node f2f/relay.cjs',
  'then share your room invite from the Multiplayer panel.',
  'See docs/f2f.md in the repo for the full guide.',
  ''
].join('\n');
fs.writeFileSync(path.join(linStage, 'ReadMe-first.txt'), linReadme);
fs.writeFileSync(
  path.join(linStage, 'Start-PlainNotes.sh'),
  '#!/bin/sh\ncd "$(dirname "$0")"\nexec ./plainnotes "$@"\n'
);
fs.writeFileSync(
  path.join(linStage, 'PlainNotes.desktop'),
  '[Desktop Entry]\nType=Application\nName=PlainNotes\nComment=Tiny local-first notes app\nExec=sh -c "cd $(dirname %k) && ./Start-PlainNotes.sh"\nIcon=icon.png\nCategories=Office;\nTerminal=false\n'
);
const linTgz = path.join(root, 'release', 'PlainNotes-linux-x64.tar.gz');
if (fs.existsSync(linTgz)) fs.rmSync(linTgz);
const pyfile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'plainnotes-tar-')), 'mk.py');
fs.writeFileSync(pyfile, [
  'import tarfile, os, sys',
  'stage, out = sys.argv[1], sys.argv[2]',
  'execs = {"plainnotes", "Start-PlainNotes.sh", "PlainNotes.desktop"}',
  'with tarfile.open(out, "w:gz") as t:',
  '    for name in ["plainnotes", "resources.neu", "icon.png", "ReadMe-first.txt", "Start-PlainNotes.sh", "PlainNotes.desktop"]:',
  '        p = os.path.join(stage, name)',
  '        ti = t.gettarinfo(p, arcname=os.path.join("PlainNotes", name))',
  '        ti.mtime = int(ti.mtime)',
  '        ti.uid = ti.gid = 0',
  '        ti.uname = ti.gname = ""',
  '        ti.mode = 0o755 if name in execs else 0o644',
  '        with open(p, "rb") as f:',
  '            t.addfile(ti, f)',
  'print("tarball ok")'
].join('\n'));
try {
  execSync(`python "${pyfile}" "${linStage}" "${linTgz}"`, { stdio: 'pipe', shell: true });
} catch (e) {
  console.error('python tarball failed (is python installed?) — shipping zip instead, run chmod +x after unzipping');
  execSync(
    'powershell -NoProfile -Command "Compress-Archive -Path \'' + linStage + '\' -DestinationPath \'' +
    path.join(root, 'release', 'PlainNotes-linux-x64.zip') + '\' -Force"',
    { stdio: 'inherit', shell: true }
  );
}
fs.rmSync(path.dirname(pyfile), { recursive: true, force: true });
fs.rmSync(path.join(root, 'release', 'stage-lin'), { recursive: true, force: true });
if (fs.existsSync(linTgz)) {
  console.log('release ready: ' + linTgz + ' (' + (fs.statSync(linTgz).size / 1048576).toFixed(1) + ' MB)');
}
