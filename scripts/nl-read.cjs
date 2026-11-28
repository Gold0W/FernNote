// Dev tool: read Neutralino native storage straight from the running app.
// Usage: node scripts/nl-read.cjs <port> [key]
// Prints the raw stored value for the key (default: projects).
const http = require('http');

const port = Number(process.argv[2]);
const key = process.argv[3] || 'plainnotes.projects.v1';
if (!port) { console.error('usage: node scripts/nl-read.cjs <port> [key]'); process.exit(2); }

function getGlobals() {
  return new Promise((resolve, reject) => {
    http.get(`http://127.0.0.1:${port}/__neutralino_globals.js`, (res) => {
      let d = '';
      res.on('data', (c) => { d += c; });
      res.on('end', () => resolve(d));
    }).on('error', reject);
  });
}

async function main() {
  const body = await getGlobals();
  const m = body.match(/NL_TOKEN='([^']*)'/);
  const token = m ? m[1] : '';
  if (!token) { console.log('NO_TOKEN_SERVED'); process.exit(1); }
  const connectToken = token.includes('.') ? token.split('.')[1] : token;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/?connectToken=${connectToken}`);
  const id = 'read-1';
  const done = (code) => { try { ws.close(); } catch (e) {} process.exit(code); };
  const timer = setTimeout(() => { console.log('TIMEOUT_WAITING_REPLY'); done(1); }, 10000);
  ws.addEventListener('open', () => {
    ws.send(JSON.stringify({ id, method: 'storage.getData', data: { key }, accessToken: token }));
  });
  ws.addEventListener('message', (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch (e) { return; }
    if (msg.id !== id) return;
    clearTimeout(timer);
    if (msg.data && msg.data.error) {
      console.log('NATIVE_ERROR: ' + JSON.stringify(msg.data.error).slice(0, 300));
      done(1); return;
    }
    const val = msg.data && ('returnValue' in msg.data ? msg.data.returnValue : msg.data);
    const s = typeof val === 'string' ? val : JSON.stringify(val);
    console.log('VALUE_LEN=' + (s ? s.length : 0));
    console.log((s || '').slice(0, 4000));
    done(0);
  });
  ws.addEventListener('error', () => { clearTimeout(timer); console.log('WS_ERROR'); done(1); });
}

main().catch((e) => { console.log('PROBE_FAIL: ' + e.message); process.exit(1); });
