"""Assemble voiceover: per-scene durations -> manifest.json + combined wav + captions.srt.
Usage: python make_voiceover.py   (run inside promo vid 1/)
Uses the imageio-ffmpeg binary (no system ffmpeg needed)."""
import json
import os
import re
import subprocess
import sys

import imageio_ffmpeg

FF = imageio_ffmpeg.get_ffmpeg_exe()
HERE = os.path.dirname(os.path.abspath(__file__))
VOX = os.path.join(HERE, 'voiceover')
SCRIPT = json.load(open(os.path.join(HERE, 'script.json'), encoding='utf-8'))
PAUSE = float(SCRIPT.get('pause', 0.6))


def duration(path):
    out = subprocess.run(
        [FF, '-v', 'info', '-i', path, '-f', 'null', '-'],
        capture_output=True, text=True)
    m = re.search(r'Duration: (\d+):(\d+):([\d.]+)', out.stderr)
    if not m:
        raise RuntimeError('no duration for ' + path)
    h, mn, s = int(m.group(1)), int(m.group(2)), float(m.group(3))
    return h * 3600 + mn * 60 + s


def main():
    segs = SCRIPT['segments']
    manifest = {'voice': 'en-US-AriaNeural', 'segments': []}
    srt = []
    t = 0.0
    inputs = []
    filters = []
    for i, s in enumerate(segs):
        src = os.path.join(VOX, s['id'] + '.mp3')
        if not os.path.exists(src):
            print('MISSING ' + src)
            sys.exit(1)
        dur = duration(src)
        manifest['segments'].append({
            'id': s['id'], 'file': src, 'start': round(t, 3),
            'end': round(t + dur, 3), 'duration': round(dur, 3),
            'text': s['text']})
        ms = int(t * 1000)
        srt.append(f"{i + 1}\n{fmt(t)} --> {fmt(t + dur)}\n{s['text']}\n")
        inputs += ['-i', src]
        filters.append(f'[{i}:a]aresample=44100,adelay={ms}|{ms}[a{i}]')
        t += dur + PAUSE
    total = t - PAUSE
    manifest['duration'] = round(total, 3)
    manifest['combined'] = os.path.join(VOX, 'voiceover.wav')
    filt = ';'.join(filters) + ';' + ''.join(f'[a{i}]' for i in range(len(segs)))
    filt += f'amix=inputs={len(segs)}:normalize=0[aout]'
    subprocess.run(
        [FF, '-y'] + inputs + ['-filter_complex', filt, '-map', '[aout]',
         '-ar', '44100', '-ac', '1', manifest['combined']],
        check=True, capture_output=True)
    with open(os.path.join(VOX, 'voiceover.srt'), 'w', encoding='utf-8') as f:
        f.write('\n'.join(srt))
    with open(os.path.join(VOX, 'manifest.json'), 'w', encoding='utf-8') as f:
        json.dump(manifest, f, indent=2)
    print(f"combined {total:.1f}s, {len(segs)} scenes")
    for s in manifest['segments']:
        print(f"  {s['id']}: {s['start']:.1f}s - {s['end']:.1f}s ({s['duration']:.1f}s)")


def fmt(t):
    h, r = divmod(t, 3600)
    m, s = divmod(r, 60)
    return f'{int(h):02d}:{int(m):02d}:{int(s):02d},{int(round((s % 1) * 1000)):03d}'


main()
