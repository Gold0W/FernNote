# PlainNotes f2f — run your own sync relay

f2f is PlainNotes' private sync mode: your notes sync through **your own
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
and prints the peer-discovery round-trip (about 175 ms on localhost,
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
envelopes; note content stays peer-to-peer.

## 2. The app prefers your relay automatically

`src/collab.js` lists your relay **first**, public servers after. Nothing to
configure for local use: with the relay running, two app windows find each
other through it in milliseconds. If your relay is offline, the app quietly
falls back to the public servers so sync keeps working.

Room settings shows the live state: **own relay online** or
**own relay offline — public fallback**.

## 3. Try it with two windows

1. Start the relay: `node f2f/relay.cjs` (leave it running).
2. Launch PlainNotes twice (run the exe two times).
3. In window A: Multiplayer → **Copy invite** (invites carry the room
   password as `code.secret`).
4. In window B: Multiplayer → paste the invite → **Join**.
5. Type in either window — text, cursors and presence sync through your relay.
6. Stop the relay mid-session: already-connected windows keep syncing;
   only new joins need it back.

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
