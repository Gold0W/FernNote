# FernNote f2f — run your own sync relay

f2f is FernNote' private sync mode: your notes sync through **your own
relay** instead of only depending on public community servers. The relay only
introduces peers ("you're both in room X"); note content always travels
directly between friends, encrypted, and every room has its own password.

## 1. Start the relay (one command)

```text
node f2f/relay.cjs
```

It listens on `ws://127.0.0.1:4444` and reports health at
`http://127.0.0.1:4444/health`:

```text
node f2f/test-relay.cjs
```

That script starts its own relay on a test port, connects two fake peers,
and prints the peer-discovery round-trip (about 150 ms on localhost,
including a built-in 100 ms announce delay — the wire time itself is
single-digit milliseconds). `PASS` means the relay is healthy.

To use another port: `node f2f/relay.cjs 5555` — and point the app at it
(see below). To let a friend outside your machine reach the relay, bind a
LAN or Tailscale address (or `0.0.0.0` for all interfaces) and hand them
`ws://<that-host>:4444`:

```text
node f2f/relay.cjs 4444 0.0.0.0
```

Localhost stays the default so merely running the relay never exposes
anything. The relay caps load (64 connections per IP, 1024 total, 100
topics per connection, 64 KB max frame), but it has no TLS: for internet
use, put it behind a reverse proxy (Caddy/Nginx) and give friends the
`wss://` address — or keep it on a Tailscale/VPN network where transport
is already encrypted. Either way the relay only ever sees handshake
envelopes; note content stays peer-to-peer. Serve it at the domain root:
subpath proxies (`wss://host/relay`) are not supported — the app always
uses `/` and `/health`, and Test/Auto will honestly report those as
offline.

## 2. The app uses ONLY your relay (no public fallback)

`src/collab.js` lists your relay and nothing else. The public community
servers we used to fall back to are all dead (signaling.yjs.dev no longer
resolves; both herokuapp servers answer 404), so they were removed rather
than left to time out. That has one honest consequence:

- **Same machine / same relay = sync works.** Two app windows on one PC
  meet through `ws://127.0.0.1:4444` with zero config.
- **Different machines = you must share ONE reachable relay.** Each PC's
  own localhost relay cannot introduce the other side. Put one relay where
  both friends can reach it, then paste the SAME address on both sides in
  Settings → Connection → Relay address (e.g. `ws://192.168.1.5:4444` on a
  LAN, `ws://100.x.y.z:4444` on Tailscale, `wss://relay.example.com` behind
  Caddy/Nginx on a VPS), press Test, and reconnect. The room panel shows
  `relay online (url)` or explains what is missing — never a silent fallback.

Room settings shows the live state: the relay URL plus online/offline,
for example **relay offline — start it: node f2f/relay.cjs**.

## 3. Try it with two windows (same machine)

1. Start the relay: `node f2f/relay.cjs` (leave it running).
2. Launch FernNote twice (run the exe two times).
3. In window A: Multiplayer → **Copy invite** (invites carry the room
   password as `code.secret`).
4. In window B: Multiplayer → paste the invite → **Join**.
5. Type in either window — text, cursors and presence sync through your relay.
6. Stop the relay mid-session: already-connected windows keep syncing;
   only new joins need it back.

## 3b. Try it with a friend (different machines)

1. Put ONE relay where you both can reach it. Easiest first: Tailscale
   (both install it, then `node f2f/relay.cjs 4444 0.0.0.0` on one side and
   share `ws://<that-Tailscale-IP>:4444`). Same-LAN works the same way with
   the host's LAN IP. Internet without a VPN needs a VPS + Caddy/Nginx for
   `wss://`.
2. On the host: Settings → Connection → Relay address → **Auto**. It scans
   your machine plus the local network, picks the fastest shareable
   address, and fills the box (empty = this PC only, which friends can
   never reach). If it says the relay ignores the LAN, restart it as
   `node f2f/relay.cjs 4444 0.0.0.0` and press Auto again.
3. Copy invite → Join exactly like the two-window flow above. The invite
   carries the relay address (`code.secret @ ws://host:port`), so joining
   sets it on the friend's side automatically — no typing needed. If the
   friend joined with an older invite, they paste the same address by hand,
   press Test (must say "relay online"), and reconnect.
3. Copy invite → Join exactly like the two-window flow above.
4. If either side shows "relay offline", sync cannot start — the relay is
   the meeting point, there is no public fallback anymore.

## 4. Passwords

Every project gets a random 128-bit room password on first boot after this
update (older projects are migrated automatically). The password encrypts
the signaling handshake, so even a relay you don't trust can't hijack or
read the sync.

- **Copy** under Room password copies the secret alone.
- **New** (host only) rotates it — connected friends must rejoin with the
  fresh invite afterwards.
- Joining with just a code (no `.secret`) connects without a password.
  Only use that for rooms you know are unprotected.

## 5. Going further (later, not required)

- Put the relay on a cheap VPS so friends connect without your PC on.
- Add a TURN relay next to it for strict school/office networks
  (the app already accepts custom ICE servers — see `peerOpts` in
  `src/collab.js`).
- Longer room codes and per-friend passwords are a UI change away;
  the plumbing (`password` per project) already supports them.
