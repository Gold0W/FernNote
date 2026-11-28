# Promo Vid 1 — plan (60 s, 1920x1080, 30 fps)

Voice: warm confident product narrator, single voice throughout.
Music: low bed under narration, ducked. Captions: burned in.

| # | id | seconds | visual | VO line |
|---|----|---------|--------|---------|
| 1 | 01-hook | 0–5 | App icon lockup on dark, title card "PlainNotes" | Meet PlainNotes. The notes app that lives on your computer, not in someone else's cloud. |
| 2 | 02-write | 5–19 | App window: folders, tabs, typing (Ken Burns drift) | Folders, tabs, and instant search. Everything saves as you type, and it all works offline — because it's yours. |
| 3 | 03-together | 19–35 | Room panel close-up, invite copy, second cursor | Hit one button to sync with a friend. Your own relay introduces you, a password locks the room, and you see each other's cursors live. |
| 4 | 04-power | 35–49 | Code block close-up, diagnostic badge, advanced row | Code blocks with real diagnostics — and an advanced tier that calls out loose comparisons, bare excepts, and unused imports. |
| 5 | 05-close | 49–60 | Icon lockup + tagline card | PlainNotes. Your notes, your machine, your friends. Free, local-first, and ready when you are. |

Render: per-scene stills (PNG) -> Ken Burns to scene-length clips -> concat ->
voiceover mix (-14 LUFS-ish) -> captions -> YouTube 1080p export + contact-sheet review.

Files in this folder:
- script.json ......... TTS render script (voiceover/ output next to it)
- script.md ........... human-readable version of the table above
- assets/ ............ stills, cards, icon (inputs)
- voiceover/ ......... per-scene wavs + combined + srt + manifest (generated)
- music/ ............. bed + license note
- promo.mp4 ........... final (generated)
- review/ ............ contact sheets + frame grabs (generated)
- BUILDLOG.md ........ what was run, with what, and the numbers
