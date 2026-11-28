const fs = require('fs');
const js = fs.readFileSync('src/main.js', 'utf8');
const ids = new Set();
const re = /\$\('([A-Za-z0-9_-]+)'\)/g;
let m;
while ((m = re.exec(js))) ids.add(m[1]);
const html = fs.readFileSync('index.html', 'utf8');
const hids = new Set([...html.matchAll(/id="([^"]+)"/g)].map((x) => x[1]));
const dyn = new Set(['hoverTip', 'renameBox', 'complete', 'noticeToast', 'avatarFile', 'avatarUpload', 'avatarRemove', 'profileAvatar', 'profileName', 'colorSwatches', 'autoStartToggle', 'projectNameInput', 'projectDirInput', 'projectBrowse', 'projectCancel', 'projectCreate', 'projectPreview', 'projectError', 'setConnStatus', 'setConnBtn']);
const missing = [...ids].filter((x) => !hids.has(x) && !dyn.has(x));
console.log('JS refs total:', ids.size);
console.log('MISSING:', missing.length ? missing.join(', ') : 'none');
// reverse: HTML ids never referenced
const injs = new Set([...js.matchAll(/getElementById\('([A-Za-z0-9_-]+)'\)|\$\('([A-Za-z0-9_-]+)'\)|getElementById\("([A-Za-z0-9_-]+)"\)/g)].map((x) => x[1] || x[2] || x[3]));
console.log('UNREFERENCED HTML IDS:', [...hids].filter((x) => !injs.has(x) && !['app', 'main'].includes(x)).join(', ') || 'none');
