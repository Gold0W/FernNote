<img src="public/icon.svg" width="96" alt="FernNote icon" />

# FernNote

A tiny dark desktop notes app for writing together. No accounts, no cloud.
Near-black like Obsidian, with a folder tree and tabs inspired by it — not a copy.

Built with AI assistance — see the note at the bottom.

## Run it (no building needed)

1. Download the file for your computer from the
   [releases page](https://github.com/Gold0W/FernNote/releases) —
   **ignore the "Source code" files at the bottom, those are for developers.**
   You want `FernNote-win64.zip` (Windows) or
   `FernNote-linux-x64.tar.gz` (Linux). On a locked-down school laptop,
   grab `FernNote-web.zip` instead — no `.exe`, see below.
2. Unzip it anywhere you like.
3. Double-click **FernNote.exe** (Windows) or **Start-FernNote.sh**
   (Linux). That is the whole install — no setup, no admin rights, no
   account. Keep all the files in the folder together.

First launch needs a web view: ships with Windows 10/11; on Linux install
WebKit2GTK first (e.g. `sudo apt install libwebkit2gtk-4.1-0`). Everything
is stored on your computer; sync is peer-to-peer.

## School laptop says it can't open this?

That warning ("Windows protected your PC" / "not allowed on this device")
is not about FernNote being unsafe — it appears because the app is
**unsigned**: no big-company certificate, so SmartScreen and school policies
treat every fresh `.exe` as suspicious. Three ways through:

1. **Easiest: use the web version.** Download `FernNote-web.zip`, unzip,
   double-click `index.html`. No install, no `.exe`, nothing to block.
   Notes live in that browser on that machine. (It can't see notes from
   the desktop app — copy text across if you use both.)
2. **On your own PC: unblock it once.** Right-click `FernNote.exe` →
   Properties → check **Unblock** → OK. Or on the blue warning click
   **More info → Run anyway**. Windows remembers after the first run.
3. **For school IT:** every release ships `SHA256SUMS.txt` with hashes of
   all three downloads — they can allowlist by hash.

<details>
<summary>Running from source (developers)</summary>

`node scripts/build-safe.cjs`, then
`dist/plainnotes/plainnotes-win_x64.exe` (keep `resources.neu` next to
it). Never ship with a raw `vite build` — it wipes app storage.
</details>

## What you get

- Write now — rich text, folders + tabs, pins, folder colours, slash menu, dark / light + zoom
- Find it — tags, search, split view for two notes at once, history diffs
- Move it — explorer Copy / Cut / Paste for notes and folders, drag-and-drop still works
- Never lose work — Trash (30 days), version history, auto-backups every 5 min
- Opens like a book (OpenFern v1) — click the logo top-left, blurred backdrop, left page unfolds from the middle
- Write together — P2P rooms with password, live cursors, no accounts, no cloud
- Stays yours — notes live on your machine; friends connect through one shared relay you run
- Keeps itself updated from GitHub releases — downloads and installs inside the app, no browser needed

<details>
<summary>Full feature list (for the curious)</summary>

- Rich text with toggleable toolbar buttons, H1–H3, fonts, colors, alignment, lists, quote, code, links
- Folders (Sort, Colour studio, rename), tabs, drag-and-drop, pins on top
- Multiplayer rail, room passwords baked into invites, host controls, presence dots
- Yjs + WebRTC co-editing, self-hosted relay (`f2f/relay.cjs`), no public servers
- Leaderboard, Settings search, first-run tour, 20-language code blocks with diagnostics
- Projects, local-first Neutralino storage, storage-safe builds

</details>

## Share with a friend (different machines need one shared relay)

1. Put ONE relay where you both can reach it: on a LAN `node f2f/relay.cjs 4444 0.0.0.0`
   and share `ws://<host-IP>:4444`; over the internet use Tailscale (same pattern
   with the Tailscale IP) or a VPS + Caddy/Nginx for `wss://`.
2. Both sides paste the SAME address in Settings → Connection → Relay address,
   press Test (must say "relay online"), and reconnect.
3. Open the **Multiplayer** panel (button, bottom-right) and press
   **Copy invite** — it carries the room code and password.
4. Your friend pastes the invite → **Join**.
5. You both see each other's cursors. **New** starts a fresh private room.

Same machine needs no setup (both windows use `ws://127.0.0.1:4444` —
and two windows on one PC even sync with the relay stopped, through the
browser itself, so always verify remote sync with your friend, not a
second window). Both people must be online. No accounts, no central server holding your
notes. There is no public fallback anymore — the old public signaling servers
are dead, so without a shared relay two machines can never find each other.

## Keyboard shortcuts

| Keys | Does |
|---|---|
| Double-click note | Open it (single click selects) |
| Ctrl+Click / Shift+Click | Toggle / range-select notes and folders |
| Drag note / folder | Reorder, or drop into a folder to move it |
| Ctrl+B / I / U | Bold / italic / underline |
| Ctrl+Z / Ctrl+Y (in text) | Undo / redo typing |
| Ctrl+Z / Ctrl+Y (outside text) | Undo / redo deleted notes, folders, renames |
| Double-click title (or right-click → Rename) | Rename the open note |
| Ctrl+Space (in code) | Word + keyword completion |
| Tab (in code) | Indent (2/4 spaces, see Settings) |
| F2 (in code) | Rename symbol across the block |
| Ctrl+Click (in code) | Jump to definition / open link |
| Ctrl+S | Save now |
| Esc | Close menus and popups |

## Build from source

```sh
npm install
npm run dev     # browser preview at http://localhost:5173
npm run dist    # storage-safe production build into dist/plainnotes/
npm run f2f     # start the f2f relay (ws://127.0.0.1:4444)
```

`npm run dist` backs up app storage before wiping `dist/` and restores it
after packaging — that step exists because a plain build deletes the folder
your notes live in.

Stack: Neutralino (OS WebView shell, ~2.5 MB binary) + TipTap + Yjs.
The icon is hand-built: `scripts/make_icon.py` regenerates
`public/icon.svg` + `public/icon.png` with zero dependencies.

## Files

- `index.html` — shell layout (sidebar / tabs / topbar / toolbar / page / statusbar / multiplayer rail / modals)
- `src/style.css` — the whole dark theme
- `src/main.js` — notes, folders, tabs, selection, TipTap wiring, Lang Engine UI, settings registry, projects
- `src/tutorial.js` — first-run interactive tour (spotlight + ghost cursor)
- `src/collab.js` — one shared Y.Doc + IndexedDB + WebRTC session per project, your relay only (dead public servers removed)
- `src/highlight.js` — slim highlighter (only the 20 offered languages)
- `src/storage.js` — Neutralino storage with localStorage fallback
- `f2f/relay.cjs` — the f2f signaling relay; `f2f/test-relay.cjs` proves it works
- `docs/f2f.md` — run-it-yourself guide for the relay
- `scripts/build-safe.cjs` — the only safe way to build (preserves storage)
- `scripts/audit-wide.cjs`, `scripts/audit-ids.cjs` — static cross-checks
- `scripts/nl-read.cjs`, `scripts/ws-probe.cjs` — dev probes for the running app
- `neutralino.config.json` — window, permissions, binary name
- `scripts/make_icon.py` — regenerates the app icon

## Limits, honestly stated

- WebView pages cost ~25 MB baseline (Chromium). The app trims what it
  controls (slim highlight bundle, no framework); GPU/manager processes in
  Task Manager are shared browser overhead.
- Joining a code merges live docs (last-writer-wins per keystroke via CRDT —
  no conflicts, no locks). A wrong or missing room password silently puts you
  in a separate empty room — double-check the full invite.
- Pasting code asks first; pasting inside a code block never asks.
- The own-relay setup covers your network. Friends behind strict
  school/office NATs may still need a TURN relay (wired for, not bundled).

## A note on how this was built

FernNote was written with heavy AI assistance (Muse Spark, guided by its
human). Every feature above was reviewed, built, and verified running on a
real machine before it shipped. If something looks odd, open an issue with
what you clicked and what you saw.

## License

MIT — see [LICENSE](LICENSE).
