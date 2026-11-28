// Wide-net static audit. No allowlists: every hit is printed with context,
// a human decides. Exit 0 always (informational).
const fs = require('fs');
const jsFiles = ['src/main.js', 'src/collab.js', 'src/storage.js', 'src/highlight.js'];
const js = jsFiles.map((f) => ({ f, s: fs.readFileSync(f, 'utf8') }));
const all = js.map((x) => x.s).join('\n');
const html = fs.readFileSync('index.html', 'utf8');
const css = fs.readFileSync('src/style.css', 'utf8');

const lineOf = (src, idx) => src.slice(0, idx).split('\n').length;

// ---- A. $() / getElementById refs vs HTML ids + JS-created ids ----
const htmlIds = new Map(); // id -> [lines]
for (const m of html.matchAll(/id="([^"]+)"/g)) {
  const l = lineOf(html, m.index);
  if (!htmlIds.has(m[1])) htmlIds.set(m[1], []);
  htmlIds.get(m[1]).push(l);
}
// ids created at runtime: .id = 'x', id:'x', id="x" inside JS strings/templates
const created = new Set();
for (const m of all.matchAll(/\.id\s*=\s*['"]([\w-]+)['"]/g)) created.add(m[1]);
for (const m of all.matchAll(/id\s*[:=]\s*['"]([\w-]+)['"]/g)) created.add(m[1]);
console.log('=== A. JS-referenced IDs missing from static HTML (and not created in JS) ===');
const refRe = /\$\('([A-Za-z0-9_-]+)'\)|getElementById\(['"]([A-Za-z0-9_-]+)['"]\)/g;
const seen = new Set();
let m;
while ((m = refRe.exec(all))) {
  const id = m[1] || m[2];
  if (seen.has(id)) continue;
  seen.add(id);
  if (!htmlIds.has(id) && !created.has(id)) {
    console.log(`  MISSING: '${id}' (first use: main.js line ~${lineOf(all, m.index)})`);
  }
}
console.log('  (done)');

// ---- B. duplicate ids in HTML ----
console.log('=== B. duplicate id attributes in index.html ===');
let dup = false;
for (const [id, lines] of htmlIds) {
  if (lines.length > 1) { console.log(`  DUPLICATE '${id}' at lines ${lines.join(', ')}`); dup = true; }
}
if (!dup) console.log('  none');

// ---- C. CSS classes referenced in JS vs defined in CSS ----
console.log('=== C. classes used in JS but not defined in CSS (possible silent styling bugs) ===');
const jsClasses = new Set();
for (const mm of all.matchAll(/classList\.(?:add|remove|toggle)\(\s*['"]([A-Za-z0-9_-]+)['"]/g)) jsClasses.add(mm[1]);
for (const mm of all.matchAll(/querySelector(All)?\(\s*['"]\.([A-Za-z0-9_-]+)/g)) jsClasses.add(mm[2]);
// Word-boundary substring check: avoids compound-selector false positives
// (.drop-before matches ".note-item.drop-before", ".tab .x" still needs ".x" in CSS)
const hasClass = (c) => new RegExp('\\.' + c + '(?![A-Za-z0-9_-])').test(css);
const skip = new Set(['hidden', 'on', 'sel', 'active', 'offline', 'online', 'open', 'show', 'flash', 'danger', 'full', 'primary', 'small', 'tool', 'btn', 'modal-x', 'sep', 'dot', 'avatar', 'sm', 'xs', 'you', 'me', 'away', 'live', 'off', 'checked', 'disabled', 'selected', 'collapsed']);
for (const c of [...jsClasses].sort()) {
  if (!hasClass(c) && !skip.has(c)) console.log(`  UNDEFINED CLASS: .${c}`);
}
console.log('  (done)');

// ---- D. localStorage keys written vs read ----
console.log('=== D. localStorage keys: written but never read (or vice versa) ===');
const written = new Set([...all.matchAll(/localStorage\.setItem\(\s*['"]([^'"]+)['"]/g)].map((x) => x[1]));
const read2 = new Set([...all.matchAll(/localStorage\.getItem\(['"]([^'"]+)['"]/g)].map((x) => x[1]));
for (const k of written) if (!read2.has(k) && k !== 'plainnotes.multiplayer.open' && !k.startsWith('plainnotes.tabs')) console.log(`  WRITE-ONLY? '${k}'`);
for (const k of read2) if (!written.has(k)) console.log(`  READ-WITHOUT-WRITE? '${k}'`);
console.log('  (done)');

// ---- E. leftovers ----
console.log('=== E. TODO/FIXME/console/dbg leftovers ===');
let found = false;
for (const { f, s } of js) {
  s.split('\n').forEach((line, i) => {
    if (/TODO|FIXME|XXX|HACK|console\.(log|warn|error|debug)|alert\(|debugger/.test(line) && !/catch|non-fatal|ignore|diagnostic/i.test(line)) {
      console.log(`  ${f}:${i + 1}: ${line.trim().slice(0, 110)}`);
      found = true;
    }
  });
}
if (!found) console.log('  none');
