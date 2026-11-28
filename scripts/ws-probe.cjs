// Dev tool: verifies the Neutralino handshake works end to end.
// Usage: node scripts/ws-probe.cjs [port]
// Opens a raw WebSocket to the local server using the token from
// /__neutralino_globals.js and reports whether the handshake succeeds.
// Exit 0 = 101 Switching Protocols (framework accepted us).
const http = require('http');
const net = require('net');
const crypto = require('crypto');

const port = Number(process.argv[2]);
if (!port) {
  console.error('usage: node scripts/ws-probe.cjs <port>');
  process.exit(2);
}

function getGlobals() {
  return new Promise((resolve, reject) => {
    http.get(`http://127.0.0.1:${port}/__neutralino_globals.js`, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => resolve(data));
    }).on('error', reject);
  });
}

async function main() {
  const body = await getGlobals();
  const m = body.match(/NL_TOKEN='([^']*)'/);
  const token = m ? m[1] : '';
  console.log('globals token length:', token.length);
  if (!token) {
    console.log('RESULT: no token served (one-time already consumed or server issue)');
    process.exit(1);
  }
  const key = crypto.randomBytes(16).toString('base64');
  const connectToken = token.includes('.') ? token.split('.')[1] : token;
  const req =
    `GET /?connectToken=${connectToken} HTTP/1.1\r\n` +
    `Host: 127.0.0.1:${port}\r\n` +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Key: ${key}\r\n` +
    'Sec-WebSocket-Version: 13\r\n\r\n';
  await new Promise((resolve, reject) => {
    const sock = net.connect(port, '127.0.0.1', () => sock.write(req));
    let buf = '';
    const done = (ok, msg) => { sock.destroy(); console.log(msg); process.exit(ok ? 0 : 1); };
    sock.setTimeout(8000, () => done(false, 'RESULT: timeout waiting for handshake'));
    sock.on('data', (d) => {
      buf += d.toString('latin1');
      if (buf.includes('\r\n\r\n')) {
        const status = buf.split('\r\n')[0];
        console.log('handshake status:', status);
        done(/^HTTP\/1\.1 101/.test(status), /^HTTP\/1\.1 101/.test(status) ? 'RESULT: handshake accepted' : 'RESULT: handshake rejected');
      }
    });
    sock.on('error', (e) => done(false, 'RESULT: socket error: ' + e.message));
  });
}

main().catch((e) => { console.error('RESULT: probe failed: ' + e.message); process.exit(1); });
