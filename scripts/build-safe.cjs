// Safe production build: vite wipes dist/, which would destroy the app's
// native storage (dist/plainnotes/.storage holds projects, settings, name).
// This script backs it up first and restores it after `neu build`.
// Usage: node scripts/build-safe.cjs
const { execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.resolve(__dirname, '..');
const storageDir = path.join(root, 'dist', 'plainnotes', '.storage');
const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plainnotes-storage-'));

if (fs.existsSync(storageDir)) {
  fs.cpSync(storageDir, backupDir, { recursive: true });
  console.log(`backed up storage (${fs.readdirSync(backupDir).length} files)`);
} else {
  console.log('no storage to back up (first build)');
}

const run = (cmd) => execSync(cmd, { cwd: root, stdio: 'inherit', shell: true });
run('npx vite build');
run('npx neu build');

if (fs.readdirSync(backupDir).length > 0) {
  fs.rmSync(storageDir, { recursive: true, force: true });
  fs.cpSync(backupDir, storageDir, { recursive: true });
  console.log(`restored storage (${fs.readdirSync(storageDir).length} files)`);
}
fs.rmSync(backupDir, { recursive: true, force: true });
console.log('build-safe done');
