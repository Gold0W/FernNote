"""Render promo vid 1: 1920x1080/30p motion graphics from one real screenshot.

Visuals: PIL-rendered title cards + Ken Burns moves over assets/app-main.png
+ callout chips + burned-in captions from voiceover.srt.
Audio: assembled in a second pass (voiceover + ducked bed) — see mix step below.
Usage: python make_video.py   (run from repo root OR from promo vid 1/)
Requires: pillow, numpy, imageio-ffmpeg (pip).
"""
import json
import os
import re
import subprocess

import imageio_ffmpeg
from PIL import Image, ImageDraw, ImageFont, ImageFilter

FF = imageio_ffmpeg.get_ffmpeg_exe()

W, H, FPS = 1920, 1080, 30
FONT = r'C:\Windows\Fonts\segoeui.ttf'
FONTB = r'C:\Windows\Fonts\segoeuib.ttf'
ACCENT = (216, 180, 106)


def base_dir():
    c = os.getcwd()
    if os.path.basename(c) == 'promo vid 1':
        return c
    return os.path.join(c, 'promo video', 'promo vid 1')


HERE = base_dir()
ASSETS = os.path.join(HERE, 'assets')
VOX = os.path.join(HERE, 'voiceover')
REVIEW = os.path.join(HERE, 'review')
os.makedirs(REVIEW, exist_ok=True)

MANIFEST = json.load(open(os.path.join(VOX, 'manifest.json'), encoding='utf-8'))
SEGS = MANIFEST['segments']
TOTAL = MANIFEST['duration'] + 1.2  # tail for end card
NFRAMES = int(TOTAL * FPS)

REPO = os.path.dirname(os.path.dirname(HERE))


def font(size, bold=False):
    return ImageFont.truetype(FONTB if bold else FONT, size)


def srt_time(s):
    m = re.match(r'(\d+):(\d+):(\d+),(\d+)', s.strip())
    return int(m.group(1)) * 3600 + int(m.group(2)) * 60 + int(m.group(3)) + int(m.group(4)) / 1000.0


def parse_srt(path):
    raw = open(path, encoding='utf-8').read().strip().split('\n\n')
    out = []
    for block in raw:
        lines = block.strip().split('\n')
        a, b = lines[1].split('-->')
        out.append((srt_time(a), srt_time(b), ' '.join(lines[2:])))
    return out


CAPS = parse_srt(os.path.join(VOX, 'voiceover.srt'))

SHOT = Image.open(os.path.join(ASSETS, 'app-main.png')).convert('RGB')
ICON = Image.open(os.path.join(REPO, 'public', 'icon.png')).convert('RGBA')


def cover(img, w, h):
    s = max(w / img.width, h / img.height)
    return img.resize((int(img.width * s + 0.5), int(img.height * s + 0.5)), Image.LANCZOS)


# work canvas for screenshot moves: 2x cover for headroom
BASE = cover(SHOT, W * 2, H * 2)

CHIPS = {
    '01-hook': [],
    '02-write': ['Folders & tabs', 'Instant search', 'Autosaves as you type'],
    '03-together': ['One-click sync rooms', 'Password locked', 'Live cursors'],
    '04-power': ['Code blocks', 'Real diagnostics', 'Advanced checks'],
    '05-close': [],
}

# crop windows as fractions of BASE (x0, y0, x1, y1), start -> end per scene
MOVES = {
    # 02: wide -> drift toward left sidebar + tabs
    '02-write': ((0.30, 0.22, 0.80, 0.80), (0.24, 0.16, 0.74, 0.74)),
    # 03: top bar / toolbar region, slow pan right
    '03-together': ((0.30, 0.02, 0.80, 0.60), (0.38, 0.06, 0.88, 0.64)),
    # 04: push into editor + toolbar
    '04-power': ((0.35, 0.10, 0.85, 0.68), (0.42, 0.16, 0.84, 0.66)),
}


def ease(t):
    return t * t * (3 - 2 * t)


def crop_move(key, t):
    (x0a, y0a, x1a, y1a), (x0b, y0b, x1b, y1b) = MOVES[key]
    e = ease(max(0.0, min(1.0, t)))
    bw, bh = BASE.size
    x0 = int((x0a + (x0b - x0a) * e) * bw)
    y0 = int((y0a + (y0b - y0a) * e) * bh)
    x1 = int((x1a + (x1b - x1a) * e) * bw)
    y1 = int((y1a + (y1b - y1a) * e) * bh)
    return BASE.crop((x0, y0, x1, y1)).resize((W, H), Image.LANCZOS)


def card_base():
    img = Image.new('RGB', (W, H))
    d = ImageDraw.Draw(img)
    for y in range(H):
        k = y / H
        d.line([(0, y), (W, y)],
               fill=(int(20 + (12 - 20) * k), int(22 + (13 - 22) * k), int(29 + (18 - 29) * k)))
    return img


CARD1 = card_base()
CARD2 = card_base()


def draw_center(d, cx, y, text, f, fill=(245, 245, 245)):
    bb = d.textbbox((0, 0), text, font=f)
    d.text((cx - (bb[2] - bb[0]) / 2, y), text, font=f, fill=fill)


def title_card(img, icon_scale, title, title_size, lines, lines_size, alpha):
    """Alpha 0..1 fade for card content."""
    c = img.copy()
    ic = ICON.resize((int(512 * icon_scale), int(512 * icon_scale)), Image.LANCZOS)
    top = 190
    c.paste(ic, (W // 2 - ic.width // 2, top), ic)
    d = ImageDraw.Draw(c)
    draw_center(d, W // 2, top + ic.height + 40, title, font(title_size, True))
    y = top + ic.height + 40 + title_size + 50
    for ln in lines:
        draw_center(d, W // 2, y, ln, font(lines_size), fill=(200, 200, 205))
        y += lines_size + 24
    if alpha < 1.0:
        c = Image.blend(Image.new('RGB', (W, H)), c, alpha)
    return c


def chip_row(base, items, t, y):
    """items appear staggered; t = seconds into scene."""
    if not items:
        return base
    c = base.copy()
    d = ImageDraw.Draw(c, 'RGBA')
    f = font(38)
    widths = []
    for s in items:
        bb = d.textbbox((0, 0), s, font=f)
        widths.append(bb[2] - bb[0] + 70)
    x = (W - (sum(widths) + 24 * (len(items) - 1))) / 2
    for k, s in enumerate(items):
        a_in = max(0.0, min(1.0, (t - (0.8 + 0.7 * k)) / 0.5))
        if a_in <= 0:
            x += widths[k] + 24
            continue
        a = int(255 * a_in)
        box = [x, y, x + widths[k], y + 78]
        d.rounded_rectangle(box, 39, fill=(255, 255, 255, int(30 * a_in)))
        d.rounded_rectangle(box, 39, outline=ACCENT + (a,), width=3)
        bb = d.textbbox((0, 0), s, font=f)
        tw = bb[2] - bb[0]
        th = bb[3] - bb[1]
        tx = x + (widths[k] - tw) / 2
        ty = y + (78 - th) / 2 - bb[1]
        d.text([tx, ty], s, font=f, fill=(245, 245, 245, a))
        x += widths[k] + 24
    return c


def caption_bar(base, t):
    line = None
    for s, e, txt in CAPS:
        if s <= t < e:
            line = txt
            break
    if not line:
        return base
    c = base.copy()
    d = ImageDraw.Draw(c, 'RGBA')
    f = font(44)
    # wrap
    words, rows, cur = line.split(), [], ''
    for w_ in words:
        trial = (cur + ' ' + w_).strip()
        if d.textbbox((0, 0), trial, font=f)[2] > W - 320:
            rows.append(cur)
            cur = w_
        else:
            cur = trial
    rows.append(cur)
    bh = len(rows) * 62 + 44
    y0 = H - bh - 56
    d.rounded_rectangle([160, y0, W - 160, y0 + bh], 22, fill=(0, 0, 0, 165))
    y = y0 + 22
    for r_ in rows:
        bb = d.textbbox((0, 0), r_, font=f)
        d.text(((W - (bb[2] - bb[0])) / 2, y), r_, font=f, fill=(255, 255, 255, 245))
        y += 62
    return c


def scene_of(t):
    for idx, s in enumerate(SEGS):
        end = SEGS[idx + 1]['start'] if idx + 1 < len(SEGS) else TOTAL
        if s['start'] <= t < end:
            return idx, s, t - s['start'], end - s['start']
    return len(SEGS) - 1, SEGS[-1], TOTAL - SEGS[-1]['start'], 1.0


def render_frame(i):
    t = i / FPS
    idx, seg, tin, dur = scene_of(t)
    key = seg['id']
    if key in ('01-hook',):
        img = title_card(CARD1, 0.55 + 0.04 * ease(min(1.0, tin / dur)),
                         'PlainNotes', 132,
                         ['Your notes live on your machine.', 'Not in someone else\u2019s cloud.'], 50,
                         min(1.0, tin / 0.6))
    elif key == '05-close':
        img = title_card(CARD2, 0.42, 'PlainNotes', 120,
                         ['Free  \u2022  Local-first  \u2022  Yours'], 52,
                         min(1.0, tin / 0.6))
    else:
        img = crop_move(key, tin / dur)
        img = chip_row(img, CHIPS[key], tin, 120)
    img = caption_bar(img, t)
    # fade through black at scene edges (0.3 s)
    fout = max(0.0, min(1.0, (dur - tin) / 0.3))
    fin = max(0.0, min(1.0, tin / 0.3))
    a = min(fin, fout)
    if a < 1.0:
        img = Image.blend(Image.new('RGB', (W, H)), img, a)
    return img


def main():
    silent = os.path.join(HERE, 'silent.mp4')
    # probe encoders for libx264
    r = subprocess.run([FF, '-hide_banner', '-encoders'], capture_output=True, text=True)
    vcodec = 'libx264' if 'libx264' in r.stdout else 'mpeg4'
    cmd = [FF, '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', '%dx%d' % (W, H),
           '-r', str(FPS), '-i', '-', '-an',
           '-c:v', vcodec, '-pix_fmt', 'yuv420p', '-crf', '18', '-preset', 'medium',
           silent]
    p = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.DEVNULL)
    for i in range(NFRAMES):
        p.stdin.write(render_frame(i).tobytes())
        if i % 150 == 0:
            print('frame %d/%d' % (i, NFRAMES), flush=True)
    p.stdin.close()
    p.wait()
    assert p.returncode == 0, 'video encode failed'
    print('wrote ' + silent)

    # --- audio mix: voiceover + ducked bed ---
    vox = os.path.join(VOX, 'voiceover.wav')
    bed = os.path.join(HERE, 'music', 'bed.wav')
    final = os.path.join(HERE, 'promo.mp4')
    filt = ('[1:a]apad=whole_dur=%s[vpad];[vpad]asplit=2[voxsc][voxmix];'
            '[2:a]volume=0.5,apad=whole_dur=%s[bed];'
            '[bed][voxsc]sidechaincompress=threshold=0.02:ratio=8:attack=20:'
            'release=500:makeup=1[duck];'
            '[duck][voxmix]amix=inputs=2:normalize=0,alimiter=limit=0.95[aout]'
            % (TOTAL, TOTAL))
    cmd = [FF, '-y', '-i', silent, '-i', vox, '-i', bed,
           '-filter_complex', filt, '-map', '0:v', '-map', '[aout]',
           '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-ar', '44100',
           '-movflags', '+faststart', '-t', str(TOTAL), final]
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0 or 'sidechaincompress' in r.stderr and 'not found' in r.stderr:
        print('sidechain path failed, falling back to constant bed')
        filt2 = ('[1:a]apad=whole_dur=%s[vox];'
                 '[2:a]volume=0.12,apad=whole_dur=%s[bed];'
                 '[bed][vox]amix=inputs=2:normalize=0,alimiter=limit=0.95[aout]'
                 % (TOTAL, TOTAL))
        cmd = [FF, '-y', '-i', silent, '-i', vox, '-i', bed,
               '-filter_complex', filt2, '-map', '0:v', '-map', '[aout]',
               '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-ar', '44100',
               '-movflags', '+faststart', '-t', str(TOTAL), final]
        r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        print(r.stderr[-2000:])
        raise SystemExit(1)
    # loudness finish: -16 LUFS integrated (YouTube-friendly), video untouched
    normed = os.path.join(HERE, 'promo_norm.mp4')
    r = subprocess.run(
        [FF, '-y', '-i', final, '-filter:a', 'loudnorm=I=-16:TP=-1.5:LRA=11',
         '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k',
         '-movflags', '+faststart', normed],
        capture_output=True, text=True)
    if r.returncode != 0:
        print(r.stderr[-2000:])
        raise SystemExit(1)
    os.replace(normed, final)
    print('wrote ' + final)


if __name__ == '__main__':
    main()
