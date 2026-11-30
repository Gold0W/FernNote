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
   `FernNote-linux-x64.tar.gz` (Linux).
2. Unzip it anywhere you like.
3. Double-click **FernNote.exe** (Windows) or **Start-FernNote.sh**
   (Linux). That is the whole install — no setup, no admin rights, no
   account. Keep all the files in the folder together.

First launch needs a web view: ships with Windows 10/11; on Linux install
WebKit2GTK first (e.g. `sudo apt install libwebkit2gtk-4.1-0`). Everything
is stored on your computer; sync is peer-to-peer.

<details>
<summary>Running from source (developers)</summary>

`node scripts/build-safe.cjs`, then
`dist/plainnotes/plainnotes-win_x64.exe` (keep `resources.neu` next to
it). Never ship with a raw `vite build` — it wipes app storage.
</details>

## What you get

- **Rich text, minimal chrome** — bold / italic / underline / strike, H1–H3,
  fonts, sizes, text + highlight colors, alignment, indent, bullets,
  numbers, checklists, quote, code, links, sub/superscript, undo/redo. Every button
  can be toggled in Settings → Toolbar (the sliders button at the far right
  of the formatting bar jumps straight there)
- **Folders + tabs** — collapsible folder tree with indent guides, ungrouped
  notes living at the top in plain sight, open notes as tabs. Folders start
  collapsed and open on click; empty ones render fine. Deleting a folder
  deletes the notes inside it too (Ctrl+Z brings everything back). New folders
  get an automatic name — right-click to rename inline, Sort, or open the Colour
  studio. Single click selects, double-click opens. Ctrl-click toggles,
  Shift-click picks a range (files XOR folders), drag-and-drop reorders and
  moves everything, right-click for more. Pins float to the top of their folder
- **Multiplayer rail** — panel on the right, hidden until you open it from the
  Multiplayer button in the status bar: live status, room code with
  Copy / Copy invite / New / Join, everyone in the room by name with a HOST
  badge on the host, room password with Copy / New, and a relay line showing
  whether you're on your relay (which address, online/offline). Live dots mark
  the exact notes and folders each person is editing
- **f2f sync** — the app ships its own signaling relay (`f2f/relay.cjs`, one
  command to run). Sync traffic goes straight between friends, encrypted;
  every room carries its own password, baked into the invite
  (`code.secret`). The relay only introduces peers, it never sees content.
  There is no public fallback: remote sync needs one shared reachable relay
  (Settings → Connection → Relay address) — see `docs/f2f.md`
- **Realtime co-editing** — Yjs CRDT + WebRTC, muted live cursors with names
  and photos. "Show others' cursors" (on by default, in Settings → Editor)
  toggles remote carets and selections; the tree and rail always show who is
  where
- **Hosts & room settings** — whoever starts a fresh code becomes host
  (HOST badge next to their name). Only the host can change room settings
  (leaderboard toggle, fresh codes, new passwords, max peers) — everyone else
  sees them read-only. If the host leaves, the rail says so and anyone present
  can claim host; the mesh keeps syncing peer-to-peer in the meantime
- **Leaderboard** (per project, toggle it from the Multiplayer panel) — ranks
  everyone who edited the open note: 1st/2nd/3rd, Written / Pasted / Time /
  Edits columns you sort by clicking, pages, and the rules behind the ?
  button. Identity is your device (a random ID, no accounts), so renames
  never split your stats
- **Settings window** — opens on **Recommended** (replay the tutorial,
  updates, kill-switch for multiplayer), then This project (counts, version
  history with Restore, Open Trash in its own window), General, Connection, Editor
  (slash commands toggle), Toolbar, Code blocks, Appearance (light theme + zoom),
  Account. Live search across everything
- **First-run tour** — new installs get a guided walkthrough: a ghost cursor
  flies from your mouse to each control (new note, write, new folder, sync).
  Skip steps or all of it; replay anytime from Recommended → Replay tutorial
- **Code blocks, Docs-style** — language picker (20 languages), syntax
  colors, Tab indent, auto-closing brackets, bracket diagnostics, trailing
  whitespace and mixed-indent warnings, JSON validation + duplicate keys +
  one-click Format, paste detection that asks instead of converting
- **Advanced diagnostics** (Settings → Code blocks) — a stricter rule pack
  with technical names per language: abstract-equality, legacy-var,
  bare-except, singleton-comparison, mutable-default-arg, unused-import,
  debug-call, unsafe-eval, invalid-operator, wildcard-projection,
  legacy-substitution, important-override, duplicate-property, tag-balance,
  plus line-length and blank-line hygiene. Turning it on asks for
  confirmation first
- **FernNote Lang Engine** — a tiny built-in tokenizer → symbols →
  providers pipeline: hover any name for its signature and reference count,
  Ctrl+Click jumps to definitions or opens URLs, F2 renames across the block,
  the symbol button lists everything. Backspace/Delete can never eat a code
  block
- **Projects** — separate workspaces with own notes, tabs, and room. The
  New-project popup (name + optional disk folder) scaffolds exactly
  `<name>/Notes/Welcome.txt` — one folder with one plain text file, nothing
  else
- **Local-first** — notes, settings, and projects live in Neutralino storage
  on your machine (browser storage and offline doc copies as fallback). The
  only thing that ever leaves your machine is live P2P sync text. Builds
  preserve your data via `node scripts/build-safe.cjs` — never ship with a
  raw `vite build`
- **Automatic updates** — checks GitHub releases on launch and offers
  Update & restart, Remind me next launch, or Skip this version (also
  check manually from Settings → Recommended → Updates)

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
