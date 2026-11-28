"""Synthesize a license-clean ambient pad bed (Am F C G, ~46 s, fades out).
Why synth: no downloadable royalty-free track with a verifiable license was
reachable, and a generated bed has zero attribution risk.
Usage: python make_music.py   (run from repo root OR from promo vid 1/)
"""
import os
import subprocess

import imageio_ffmpeg

FF = imageio_ffmpeg.get_ffmpeg_exe()


def base_dir():
    c = os.getcwd()
    if os.path.basename(c) == 'promo vid 1':
        return c
    return os.path.join(c, 'promo video', 'promo vid 1')


HERE = base_dir()
os.makedirs(os.path.join(HERE, 'music'), exist_ok=True)
OUT = os.path.join(HERE, 'music', 'bed.wav')

# root-position triads + octave (Hz): Am, F, C, G
CHORDS = [
    [110.00, 130.81, 164.81, 220.00],
    [87.31, 130.81, 174.61, 220.00],
    [98.00, 146.83, 196.00, 261.63],
    [98.00, 146.83, 196.00, 246.94],
]
SEG = 13.0

filters = []
for i, ch in enumerate(CHORDS):
    ins = []
    for j, f in enumerate(ch):
        amp = 0.30 / (j + 1)
        filters.append('sine=frequency=%s:duration=%s,volume=%.3f[s%d_%d]' % (f, SEG, amp, i, j))
        ins.append('[s%d_%d]' % (i, j))
    filters.append(
        ''.join(ins) + 'amix=inputs=%d:normalize=0,' % len(ch)
        + 'tremolo=f=0.12:d=0.45,lowpass=f=750,volume=0.5[ch%d]' % i)

filters.append('[ch0][ch1]acrossfade=d=2:c1=tri:c2=tri[x01]')
filters.append('[x01][ch2]acrossfade=d=2:c1=tri:c2=tri[x02]')
filters.append('[x02][ch3]acrossfade=d=2:c1=tri:c2=tri,afade=t=out:st=40:d=6,volume=0.5[music]')

cmd = [FF, '-y', '-filter_complex', ';'.join(filters),
       '-map', '[music]', '-ar', '44100', '-ac', '2', OUT]
r = subprocess.run(cmd, capture_output=True, text=True)
if r.returncode != 0:
    print(r.stderr[-3000:])
    raise SystemExit(1)
print('wrote ' + OUT)
