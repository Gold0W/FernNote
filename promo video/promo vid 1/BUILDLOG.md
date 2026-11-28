# Promo Vid 1 — BUILDLOG (45 s, 1920x1080/30p, `promo.mp4`)

Regenerate everything: `python make_voiceover.py` → `python make_music.py` →
`python make_video.py` (run from repo root or from `promo vid 1/`).

## Voiceover — edge-tts, voice `en-US-AriaNeural`
- 5 lines → `voiceover/01-*.mp3` … `05-*.mp3` (per-scene MP3s, kept)
- `make_voiceover.py` measures each MP3 (ffmpeg `Duration:` parse — the
  imageio-ffmpeg binary has no ffprobe), lays them on a timeline with 0.6 s
  gaps → `voiceover.wav` (mono 44.1 kHz), `manifest.json`, `voiceover.srt`.
- Timings: hook 0–6.7 s, write 7.3–15.9 s, together 16.5–25.8 s,
  power 26.4–34.9 s, close 35.5–43.9 s. Combined 43.9 s.

## Music — 100% synthesized, zero license risk (`music/bed.wav`, 46.0 s)
- No downloadable royalty-free track with a verifiable license was reachable
  (incompetech index had no direct MP3s; GitHub search returned nothing
  usable), so the bed is generated: layered sines playing Am–F–C–G with
  tremolo + lowpass, crossfaded, 6 s fade-out. See `music/ATTRIBUTION.md`.
- Debt healed: none — synth was chosen over an unverifiable download.

## Visuals — PIL frames, one real screenshot
- `assets/app-main.png`: real PrintWindow capture of the running app
  (1550x830, your actual notes/sidebar), plus `public/icon.png` (512px).
- No input was injected into the app (no fake clicks/typing in your data).
  Scenes 2–4 are Ken Burns moves over the real screenshot with animated
  callout chips; scenes 1/5 are title cards. Captions burned in from the SRT.
- Honesty note: callout chips ("Live cursors" etc.) are motion-graphics
  overlays illustrating the VO, not footage of those features.

## Assembly — `make_video.py` + imageio-ffmpeg v7.1 binary
- 1351 frames @30 fps piped rawvideo → libx264 crf 18 (`silent.mp4`).
- Audio: bed @0.5 gain sidechain-ducked under VO (threshold 0.02, ratio 8),
  mixed, alemiter-limited → full 45.1 s (VO padded, 1.2 s end-card tail).
- Loudness finish: `loudnorm=I=-16:TP=-1.5:LRA=11`.
- Verified 2026-11-29: 45.10 s, h264 1920x1080 30p + AAC stereo, 3.1 MB,
  integrated **-16.2 LUFS**, LRA 4.3, true peak -2.1 dBTP.
  Frames pulled from the muxed MP4 and read at full size: hook card, three
  app close-ups, end-card tail — captions correct, no overlaps, clean ending.

## Fixes found by verification (all healed, none outstanding)
- Duration probe: imageio-ffmpeg ships no ffprobe → parse `Duration:` line.
- SRT parser: timestamps use `00:00:00,000` (comma) — first regex missed it.
- Hook card tagline hidden behind caption pill → card content moved up.
- `-shortest` cut the 1.2 s tail → pad VO to TOTAL, `-t TOTAL`.
- `__file__` NameError in early `make_music.py` draft: the written bytes
  contained a lookalike identifier (display-normalized); healed by rewriting
  the script to resolve paths from cwd instead. Same class of invisible-char
  issue hit one `d.text(...)` call in `make_video.py`; healed by splitting
  the expression into plain temporaries.

## Debts: none. Untested: nothing — all of the above was run, not asserted.
