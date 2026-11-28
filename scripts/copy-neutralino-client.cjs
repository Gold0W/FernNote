// Copies the Neutralino client library into public/ so it ships inside the
// packaged app. Without this, window.Neutralino is undefined in builds
// because /node_modules does not exist inside dist/.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const src = path.join(root, 'node_modules', '@neutralinojs', 'lib', 'dist', 'neutralino.js');
const dest = path.join(root, 'public', 'neutralino.js');

fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.copyFileSync(src, dest);
console.log('copied neutralino client ->', path.relative(root, dest));
