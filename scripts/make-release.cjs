// Packs a share-ready zip: double-clickable exe + everything it needs.
// Usage: node scripts/make-release.cjs   (run AFTER node scripts/build-safe.cjs)
// Output: release/PlainNotes-win64.zip   (git-ignored, attach it to a GitHub release)
const { execSync } = require('child_process');
const fs = require('fs');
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
const stage = path.join(root, 'release', 'stage', 'PlainNotes');
fs.rmSync(path.dirname(stage), { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });
for (const f of ['plainnotes-win_x64.exe', 'resources.neu']) {
  fs.copyFileSync(path.join(dist, f), path.join(stage, f));
}
fs.copyFileSync(path.join(root, 'public', 'icon.png'), path.join(stage, 'icon.png'));
const readme =
  'PlainNotes\r\n' +
  '==========\r\n' +
  '\r\n' +
  'Double-click plainnotes-win_x64.exe to start. No install, no admin rights.\r\n' +
  'Keep all files in this folder together.\r\n' +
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
