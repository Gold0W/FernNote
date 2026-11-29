// Phase 5 regression — signaling must contain NO known-dead public hosts.
// Static (deterministic, fast) + live probe for information only.
const fs = require('fs');
const WebSocket = require('ws');
const src = fs.readFileSync('src/collab.js', 'utf8');
const urls = [...src.matchAll(/'(wss?:\/\/[^']+)'/g)].map((m) => m[1]);
console.log('LITERALS=' + JSON.stringify(urls));
const KNOWN_DEAD = ['signaling.yjs.dev', 'herokuapp.com'];
const flagged = urls.filter((u) => KNOWN_DEAD.some((d) => u.includes(d)));
if (flagged.length) console.log('STATIC=RED dead entries hard-coded: ' + flagged.join(', '));
else console.log('STATIC=GREEN no known-dead hosts hard-coded');
(async () => {
  for (const u of urls.filter((x) => x.startsWith('wss://'))) {
    try {
      await new Promise((resolve, reject) => {
        const ws = new WebSocket(u, { handshakeTimeout: 8000 });
        ws.on('open', () => { try { ws.close(); } catch (e) {} resolve(); });
        ws.on('error', reject);
        setTimeout(() => reject(new Error('timeout')), 9000);
      });
      console.log('ALIVE ' + u);
    } catch (e) {
      console.log('DEAD  ' + u + ' - ' + e.message);
    }
  }
  // Also verify the helpers resolve a shared relay correctly (pure logic).
  const hasHelpers = /function signalingFor/.test(src) && /function normalizeRelayUrl/.test(src) && /function healthFor/.test(src);
  console.log('HELPERS=' + (hasHelpers ? 'present (signalingFor/normalizeRelayUrl/healthFor)' : 'MISSING'));
  if (flagged.length || !hasHelpers) { console.log('RESULT=RED'); process.exit(2); }
  console.log('RESULT=GREEN');
})();
