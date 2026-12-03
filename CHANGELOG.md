# Changelog

## 1.5.8 — simpler mac name
- The mac download is now just `FernNote-mac.tar.gz` (same universal build inside); the updater follows the new name

## 1.5.7 — macOS joins, web retires
- New `FernNote-mac-universal.tar.gz` (Apple Silicon + Intel): the main download now covers Windows, Linux, and macOS — no separate builds to hunt for
- The web zip is gone from releases; the in-app updater now knows the mac asset too
- macOS first launch: right-click → Open once past Gatekeeper, then double-click normally

## 1.5.6 — trash safety + hunt verification
- Deleting a Trash entry forever now asks first — it used to destroy on one click with no undo
- Verified end to end this round: diff LCS, undo/redo wiring, version dedupe, search filter, appearance apply, confirm dialog both ways, full trash round-trip

## 1.5.5 — split-view redirect
- Opening the active note in split view always picks the other note instead of showing the same note twice

## 1.5.4 — close/open race guard
- The open animation's starvation guard can't fire into a newer close fold anymore (it reopened the book mid-close); open and close now carry generation tags
- Pong's Space serve picks a random side like every other serve

## 1.5.3 — bug hunt
- Wheel scrolls app panels again instead of dying on the locked pager
- Space can no longer flash the spread back open mid-close
- Start buttons release keyboard focus so Space never double-toggles a match

## 1.5.2 — OpenFern polish
- OpenFern is v1.1.2 now — stamped on the folded cover and the spread mark
- Pong paddle answers Up/Down and W/S only, no mouse
- Hand-drawn app icons (diary, paddles, palette, snake); the spine sprig stays on the paper behind the tiles and headers
- Snake runs 1x/2x/3x plus a custom 0.5–5x speed, grows eyes that look where it goes, and hunts on checkered ground
- Pong paddle follows the mouse from the title screen and answers touch too
- Games open with a right-to-left page turn; Esc always backs out; Space skips the unfold and the turn
- The book rises from the bottom of the screen and sinks back down on close

## 1.5.0 — OpenFern apps
- The book turns foldable: Diary, Pong, Paint, and Snake live on the home grid — game on the left leaf, stats and settings on the right
- Diary keeps infinite dated pages (editor left, entries right); Pong plays 1972 rules to 7 with machine levels; Paint packs brush, eraser, fill, line, rect, oval, spray, undo, and PNG save; Snake is the Nokia classic with speeds and a best score
- Page arrows are bare ‹ › now — no circles behind them

## 1.4.1 — cover folds over the front
- Closing the book folds the green cover over the front of the pages again instead of sliding behind the paper

## 1.4.0 — OpenFern home screen
- The spread is a phone-like home screen: 3×5 app grids per half, starting with a Test app
- Turn pages three ways — scroll wheel, side arrows, or the 1/2 indicator counts along — with a real leaf-turn animation in both directions

## 1.3.14 — clean OpenFern cover
- The folded cover shows only the icon, the OpenFern name, and its version — title, app version, and tagline are gone

## 1.3.13 — OpenFern v1
- The book spread is its own thing now: stamped OpenFern v1 on the paper and the folded cover, with its own version to bump when the design changes

## 1.3.12 — bigger fern
- The book's fern sprig is bigger on the open spread and the folded cover, matching the icon's presence

## 1.3.11 — the book unfolds from the middle
- The closed book is the left page folded onto the right; opening unfolds it leftward from the spine, blur-click folds it shut again
- The old full-width swinging cover is gone — the cover art now lives on the folded leaf

## 1.3.10 — button-free spread, animated close
- The open spread is pure notebook now — the two buttons are gone (tour still lives in Settings → Recommended)
- Clicking the blur swings the cover shut before the book hides, mirroring the opening animation

## 1.3.9 — quiet book
- The open spread is just lined paper, the fern, and the two buttons — no more text, no hints underneath, no scrollbar bar

## 1.3.8 — Relay Auto that actually finds friends
- Auto now prefers the fastest shareable address (so the box really fills in), probes each candidate twice, and sweeps your LAN for a friend's relay
- It tells you when the relay only answers on this PC and gives the exact restart command (node f2f/relay.cjs 4444 0.0.0.0)
- Invites carry the relay address (@ ws://host:port) — joining adopts it, so both sides match with no typing

## 1.3.7 — lighter notebook lines
- The book's ruled lines are a lighter wash now — same notebook feel, easier on the text

## 1.3.6 — book matches the icon
- The open book now looks like the app icon: lined notebook pages, spine, and the fern sprig across the top; cover shows the full notebook emblem bigger

## 1.3.5 — one avatar only
- Removed the extra avatar next to the Account title — your photo lives in the profile block below, alone and unmistakable

## 1.3.4 — profile block aligns left
- The Account profile controls (avatar, photo buttons, name, colors) now sit at the left under the title instead of floating centered

## 1.3.3 — quieter Account panel
- Removed the "Profile" title and description text — avatar, name, and colors speak for themselves

## 1.3.2 — slimmer settings, avatar by the Account title
- Trash and Backup are gone from the settings sidebar: Trash lives in Settings → This project → Open Trash, Backups moved into Settings → Account
- The Account heading now shows your big avatar next to it, and the little person icon is gone from the Profile row

## 1.3.1 — updater stays in the app
- Update & restart now downloads with live progress, verifies the SHA256 hash, and installs without ever opening the browser
- Failed downloads/installs show what happened in the popup with a retry instead of kicking out to the website
- The manual-download fallback (browser link) only remains where the app physically cannot self-install: the web build

## 1.3.0 — the logo opens a book
- Click the logo top-left: blurred backdrop, book-cover swing, About pages inside
- Click the blur (or Esc) to close; Tour and Settings buttons work from the pages

## 1.2.17 — school-safe web version + hashes
- New `FernNote-web.zip`: the same app as static files, no exe, nothing for SmartScreen to block — unzip, open index.html
- Every release ships `SHA256SUMS.txt` so school IT can allowlist by hash
- README explains the "can't open on this device" warning and the one-time unblock

## 1.2.16 — tags, split view, history diffs, explorer copy/paste
- Tags: type #tag anywhere, click a chip under search to filter the tree
- Split view: second note beside the open one for compare or copy-over, own undo
- History window: snapshot vs live note with red/green diffs, like the Trash window
- Explorer copy/paste: right-click or Ctrl+C / Ctrl+X / Ctrl+V for notes and folders

## 1.2.15 — pins, folder colours, history in This project, slash, light theme
- Pin notes to the top: pin button left of the icon, right-click → Pin, pinned floats above the rest
- Folder Colour studio: right-click a folder → Colour, themed rows + custom hex + live preview
- Settings → This project: counts, version history with Restore, Open Trash in its own window
- Editor → Slash commands toggle: type / for headings, lists, quote and code
- Appearance → Light theme + Zoom slider with Ctrl+= / Ctrl+- / Ctrl+0

## 1.2.14 — start/join by hand, Docs-style toolbar
- No more auto-joining a room on launch: the Multiplayer panel has Start room and Join (reveals the code box), Enter joins
- Toolbar rebuilt the Google Docs way: undo/redo, font + size steppers, bold/italic/underline/strike/sub/superscript, text + highlight colors, align left/center/right/justify, indent/outdent, lists, headings + normal text, quote/code/link
- Every new button toggles in Settings → Toolbar like the old ones

## 1.2.13 — duplicate, sorts, tab drag, Trash, relay dot, backups
- Right-click a note → Duplicate; right-click a folder → Sort ▸ Manual / A–Z / Recently edited
- Tabs drag left/right with the same accent drop lines as the tree
- Deleted notes and folders go to Settings → Trash with size, words, age and days left; Restore, Delete forever, Empty, auto-gone after 30 days
- Status bar shows relay latency and peer count at a glance (green/amber/red)
- Automatic backups on this laptop every 5 minutes; Restore finds the newest copy or says so

## 1.2.12 — Docs-style drag lines, Notepad on taskbar drop
- Drop position is now a full-width accent line (before/after) with a floating pill under the cursor, like Google Docs tabs
- Only the open note gets the outline; selected notes stay flat gray
- Taskbar drop opens the note as .txt in Windows Notepad (checked first, falls back to popping FernNote up)

## 1.2.11 — hunter round 2: editor undo, no lost keystrokes
- Editor body has real undo again (Yjs-backed Ctrl+Z / toolbar), remote peer typing no longer pollutes your stats
- Opening notes fast no longer renders the wrong note or saves into it; peer content gets a beat to arrive before "empty" is decided
- Paste-to-code refuses when the text moved; symbols button works; diagnostics capped; titles don't stutter
- Storage failures say so (no more fake "saved"); close-window saves win on reload via timestamps; dead save/word/peer readouts live in the shell
- Drags are undoable and clear redo; deselect anchor can't over-delete; new projects start with clean history; filtered drops can't misplace

## 1.2.10 — updater grabs the file from GitHub
- Update & restart downloads straight from the version-exact GitHub file link (API asset URL first, download link as backup)
- Download verified by size before installing; failures say why and open the file link

## 1.2.9 — hunter sweep: no more silent empty rooms
- Joining with a bare code into a locked room now warns first (same code + no password = alone in an empty copy)
- Upgrades no longer password-protect old public rooms (old invites keep working); new rooms still get a secret + host
- Relay Auto detects better: any-language ipconfig, skips virtual adapters, tries the saved port on LAN IPs, remembers last-good relay, per-address reasons on hover
- Test/Auto/Check/Skip hardened: no double-run, no stuck buttons, no blank pages, bad JSON and odd tags handled
- Fixed the dead "Room settings" button, stale room-relay readouts, and stale-connection reuse after ICE changes

## 1.2.8 — shorter text, fixed update popup
- Update popup fixed: buttons no longer overflow (Later / Skip /
  Update & restart, wrapping row), and the body is one short line —
  boilerplate stripped, capped at 140 chars
- Relay row shortened and stacked: one-line desc, text above with the
  input box full-width below it, short statuses throughout

## 1.2.7 — Auto message that says what to do
- The Relay Auto "no relay found" status now carries the fix with it
  (start command + "then Auto again") instead of leaving the start step in
  a popup that fades. Also restored the save step so Auto actually switches
  to the winning relay (it showed the best address without applying it).

## 1.2.6 — Auto relay finder
- Relay address row gains an Auto button next to Test: it probes localhost
  + the saved address + this machine's LAN/Tailscale IPs in parallel and
  switches to the fastest online relay (or tells you how to start one).
  Friends still paste the SAME winning address on both sides.

## 1.2.5 — update check + f2f honesty
- Update check fixed: the releases feed URL was missing `/repos/` so every
  check 404'd while claiming you were offline. Now it hits the right
  endpoint, and failures say what actually happened (offline vs feed 404
  vs GitHub rate-limit vs HTTP error) instead of always blaming the network.
- f2f honesty pass: all three hard-coded public signaling servers are dead
  (signaling.yjs.dev no longer resolves, both herokuapp servers 404), so
  they were removed — the app no longer waits on servers that never answer.
  Remote sync now needs ONE shared reachable relay: Settings → Connection →
  Relay address (empty = this machine only). Same-machine windows keep
  working with zero config; different machines paste the SAME ws:// or
  wss:// address on both sides, press Test, and reconnect. Room panel shows
  the relay URL + online/offline, docs and README say the same.
  If H1 was the cause, this build's feed check goes green and a shared relay
  bridges two machines; H4 (local-only relays can't meet) is closed by the
  new setting.

## 1.2.4 — darker page lines
- Ruled lines darkened so they read as lines, not texture

## 1.2.3 — bigger icon
- Icon artwork scaled up to fill the canvas edge to edge (~1.5x; a true
  1.75x would bleed off the square)

## 1.2.2 — transparent icon
- Icon background removed: the notebook now floats on transparency with a
  defining outline, so it reads on light and dark surfaces alike (app,
  exe, README, desktop entry)

## 1.2.1 — the notebook icon
- New app icon (open notebook with a sprout, picked from 10 candidates):
  app window, exe file, taskbar, README and Linux desktop entry

## 1.2.0 — say hello to FernNote
- Renamed PlainNotes → FernNote everywhere you can see (app title, exe,
  releases, repo, docs, invites); internals (storage keys, sync topics)
  untouched so nothing you have breaks
- Updater cleans up previous exe names after installing the new build
- Release artifacts renamed to FernNote-win64.zip / FernNote-linux-x64.tar.gz
- Updater cleans up previous exe names after installing the new build

## 1.1.0
- Single-instance lock: launching twice shows an "already running" card
  with Quit instead of risking storage corruption
- Automatic update checks on launch (GitHub releases feed) with a popup:
  Update & restart, Remind me next launch, or Skip this version
- Self-updating installer (Windows PowerShell + Linux shell updaters;
  manual-download fallback if anything goes wrong)
- Name and all settings persist locally per install

## 1.0.3
- Real download experience: the Windows zip now ships `PlainNotes.exe`
  (proper name, app icon stamped on the file) — no more `.cmd` launcher,
  which is deleted from the repo
- Linux tarball gains a `PlainNotes.desktop` launcher entry
- README rewritten normal-user-first: which file to download, ignoring
  the "Source code" archives, 1-2-3 start steps

## 1.0.2
- Fix Account settings crashing with "Could not load": the Profile block
  used document-wide lookups while settings rows are still detached; all
  lookups are now scoped to the block with null-safe shared renderers

## 1.0.1
- Linux release alongside Windows (`PlainNotes-linux-x64.tar.gz` with a
  `Start-PlainNotes.sh` launcher; needs WebKit2GTK on the system)
- Relay: bind-host option plus per-IP/total/topic/payload caps, and honest
  exposing docs (reverse proxy / Tailscale)
- Repo cleanup: bulky promo-video sources no longer tracked (kept on disk,
  ignored) so the file list only shows what users and contributors need
- App-level undo/redo (Ctrl+Z / Ctrl+Y) for notes, folders and renames;
  folder delete takes its notes with it
- Snug auto-fit note title with double-click / slow-double-click /
  right-click Rename; new folders start collapsed

## 1.0.0 — first public release

- Local-first notes: folders, tabs, instant search, offline autosave
- Rich text (TipTap): formatting, headings, lists, checklists, quote, code
  blocks, links, editor undo/redo
- Code blocks with real diagnostics + optional advanced rule pack
- PlainNotes Lang Engine: hover signatures, Ctrl+Click jump, F2 rename
- f2f multiplayer: own signaling relay, room passwords, live cursors,
  host model, per-project rooms (public fallback kept working until the
  community servers died; removed in 1.2.5)
- App-level undo/redo (Ctrl+Z / Ctrl+Y) for deleted notes, folders,
  renames; folder delete takes its notes with it
- Title editing: auto-fit width, double-click / slow-double-click /
  right-click Rename
- Collapsible folder tree, empty-folder support, snug empty states
- Randomized device identity, ghost-cursor first-run tour, full settings
- Storage-safe builds (`node scripts/build-safe.cjs` — never raw vite build)
