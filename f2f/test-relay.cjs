// Dev test: proves the f2f relay forwards pub/sub between two peers and
// measures the local handshake round-trip.
// Usage: node f2f/test-relay.cjs [port]   (starts its own relay on that port)
// Exit 0 = both peers saw each other's announce. Prints round-trip ms.
const { spawn } = require('child_process');
const http = require('http');

const port = Number(process.argv[2] || 43111);

function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function health() {
  return new Promise((resolve, reject) => {
    http.get(`http://127.0.0.1:${port}/health`, (res) => {
      let d = '';
      res.on('data', (c) => { d += c; });
      res.on('end', () => {
        try {
          resolve(JSON.parse(d));
        } catch (e) {
          reject(new Error('bad health json'));
        }
      });
    }).on('error', reject);
  });
}

function client(name, topic) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    const seen = [];
    const t0 = Date.now();
    const timer = setTimeout(() => {
      try { ws.close(); } catch (e) { /* ignore */ }
      reject(new Error(name + ' timed out waiting for peer announce'));
    }, 8000);
    ws.addEventListener('open', () => {
      ws.send(JSON.stringify({ type: 'subscribe', topics: [topic] }));
      // announce AFTER subscribing, like y-webrtc does
      setTimeout(() => {
        ws.send(JSON.stringify({ type: 'publish', topic, data: { announce: true, from: name } }));
      }, 100);
    });
    ws.addEventListener('message', (ev) => {
      let m = null;
      try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m && m.type === 'publish' && m.topic === topic && m.data && m.data.announce && m.data.from !== name) {
        seen.push(m.data.from);
        clearTimeout(timer);
        const ms = Date.now() - t0;
        try { ws.close(); } catch (e) { /* ignore */ }
        resolve({ name, peer: m.data.from, ms });
      }
    });
    ws.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error(name + ' websocket error'));
    });
  });
}

async function main() {
  const relay = spawn(process.execPath, ['f2f/relay.cjs', String(port)], { stdio: 'ignore' });
  const stop = () => { try { relay.kill(); } catch (e) { /* ignore */ } };
  process.on('exit', stop);
  try {
    // wait for health
    let h = null;
    for (let i = 0; i < 50; i++) {
      try {
        h = await health();
        break;
      } catch (e) {
        await wait(100);
      }
    }
    if (!h || !h.ok) throw new Error('relay never became healthy');
    console.log(`relay healthy (rooms=${h.rooms} peers=${h.peers})`);
    const t0 = Date.now();
    const [a, b] = await Promise.all([
      client('alice', 'plainnotes-speedtest'),
      client('bob', 'plainnotes-speedtest')
    ]);
    const total = Date.now() - t0;
    console.log(`alice saw ${a.peer} in ${a.ms}ms; bob saw ${b.peer} in ${b.ms}ms`);
    console.log(`RESULT: peer discovery round-trip ~${total}ms on localhost`);
    console.log('PASS');
    process.exitCode = 0;
  } catch (e) {
    console.log('FAIL: ' + e.message);
    process.exitCode = 1;
  } finally {
    stop();
    setTimeout(() => process.exit(process.exitCode || 0), 200).unref();
  }
}

main();
