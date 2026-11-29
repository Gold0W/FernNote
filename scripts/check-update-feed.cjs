// Phase 5 regression — update feed must be GREEN (uses curl.exe, avoids Node fetch crash on Win).
const { execFileSync } = require('child_process');
const fs = require('fs');
const src = fs.readFileSync('src/main.js', 'utf8');
const m = src.match(/UPDATE_FEED_DEFAULT\s*=\s*'([^']+)'/);
if (!m) { console.log('FAIL: UPDATE_FEED_DEFAULT not found'); process.exit(1); }
const url = m[1];
console.log('FEED_URL=' + url);
try {
  const out = execFileSync('curl.exe', ['-s', '--max-time', '15', '-H', 'Accept: application/vnd.github+json', '-H', 'User-Agent: FernNote-healthcheck', url], { encoding: 'utf8', maxBuffer: 64 * 1024 });
  const j = JSON.parse(out);
  if (j.tag_name && Array.isArray(j.assets)) {
    console.log('HTTP=200 TAG=' + j.tag_name + ' ASSETS=' + j.assets.length);
    console.log('RESULT=GREEN');
  } else if (j.message) {
    console.log('BODY=' + out.slice(0, 200));
    console.log('RESULT=RED (GitHub error: ' + j.message + ')');
    process.exit(2);
  } else {
    console.log('RESULT=RED (bad feed shape)');
    process.exit(2);
  }
} catch (e) {
  console.log('RESULT=RED (' + (e.message || e).slice(0, 200) + ')');
  process.exit(2);
}
