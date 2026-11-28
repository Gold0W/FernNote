// PlainNotes f2f relay — our own tiny signaling server for y-webrtc rooms.
// Same wire protocol as the reference y-webrtc signaling server, so any
// y-webrtc client can use it. No database, no accounts, no content storage:
// it only introduces peers ("you're both in room X") and forwards handshake
// envelopes. Note content always travels peer-to-peer, encrypted.
//
// Usage:
//   node f2f/relay.cjs [port]        (default 4444, env PORT wins)
// Health:
//   GET http://127.0.0.1:4444/health -> {"ok":true,"rooms":N,"peers":M,"uptimeSec":S}
const { WebSocketServer } = require('ws');
const http = require('http');

const OPEN = 1;
const PING_MS = 30000;

const port = Number(process.argv[2] || process.env.PORT || 4444);
const startedAt = Date.now();

// topic -> Set<ws>
const topics = new Map();

function send(conn, message) {
  if (conn.readyState !== OPEN) {
    try { conn.close(); } catch (e) { /* already gone */ }
    return;
  }
  try {
    conn.send(JSON.stringify(message));
  } catch (e) {
    try { conn.close(); } catch (err) { /* already gone */ }
  }
}

function onConnection(conn) {
  const subscribed = new Set();
  let closed = false;
  let pongReceived = true;
  const pingTimer = setInterval(() => {
    if (!pongReceived) {
      try { conn.close(); } catch (e) { /* already gone */ }
      clearInterval(pingTimer);
      return;
    }
    pongReceived = false;
    try {
      conn.ping();
    } catch (e) {
      try { conn.close(); } catch (err) { /* already gone */ }
    }
  }, PING_MS);
  try { pingTimer.unref(); } catch (e) { /* older node */ }

  conn.on('pong', () => { pongReceived = true; });
  conn.on('close', () => {
    closed = true;
    clearInterval(pingTimer);
    for (const name of subscribed) {
      const subs = topics.get(name);
      if (subs) {
        subs.delete(conn);
        if (subs.size === 0) topics.delete(name);
      }
    }
    subscribed.clear();
  });
  conn.on('message', (raw) => {
    let message = raw;
    if (typeof message === 'string' || message instanceof Buffer) {
      try {
        message = JSON.parse(message);
      } catch (e) {
        return; // not our protocol — ignore
      }
    }
    if (!message || !message.type || closed) return;
    switch (message.type) {
      case 'subscribe':
        for (const name of message.topics || []) {
          if (typeof name !== 'string' || name.length > 200) continue;
          let subs = topics.get(name);
          if (!subs) {
            subs = new Set();
            topics.set(name, subs);
          }
          subs.add(conn);
          subscribed.add(name);
        }
        break;
      case 'unsubscribe':
        for (const name of message.topics || []) {
          const subs = topics.get(name);
          if (subs) {
            subs.delete(conn);
            if (subs.size === 0) topics.delete(name);
          }
          subscribed.delete(name);
        }
        break;
      case 'publish':
        if (typeof message.topic === 'string') {
          const receivers = topics.get(message.topic);
          if (receivers) {
            message.clients = receivers.size;
            for (const receiver of receivers) send(receiver, message);
          }
        }
        break;
      case 'ping':
        send(conn, { type: 'pong' });
        break;
      default:
        break; // unknown frame — ignore
    }
  });
}

const wss = new WebSocketServer({ noServer: true });
wss.on('connection', onConnection);

const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    let peers = 0;
    for (const subs of topics.values()) peers += subs.size;
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*'
    });
    res.end(JSON.stringify({
      ok: true,
      rooms: topics.size,
      peers,
      uptimeSec: Math.floor((Date.now() - startedAt) / 1000)
    }));
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('plainnotes f2f relay');
});

server.on('upgrade', (req, socket, head) => {
  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit('connection', ws, req);
  });
});

server.listen(port, '127.0.0.1', () => {
  console.log(`plainnotes f2f relay on ws://127.0.0.1:${port} (health: http://127.0.0.1:${port}/health)`);
});
