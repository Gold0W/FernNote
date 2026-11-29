"""FernNote icon candidates — 10 procedurally drawn app icons (PIL only).
License-clean by construction (no stock, no AI model output).
Usage: python make_fern_icons.py   (writes Downloads/icons-fernnote/fern-01..10.png)
"""
import math
import os

from PIL import Image, ImageDraw, ImageFilter

OUT = r'C:\Users\bliks\Downloads\icons-fernnote'
os.makedirs(OUT, exist_ok=True)
S = 512


def canvas(bg):
    img = Image.new('RGB', (S, S), bg)
    d = ImageDraw.Draw(img)
    return img, d


def rounded_bg(bg, radius=120):
    img = Image.new('RGB', (S, S), (0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([8, 8, S - 8, S - 8], radius, fill=bg)
    return img


def leaflet(base, length, width, angle_deg, fill):
    """A single leaflet tile, rotated; returns (tile, offset)."""
    w = int(length + width * 2 + 8)
    h = int(width * 2 + 8)
    tile = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    td = ImageDraw.Draw(tile)
    td.ellipse([4, 4, 4 + length, 4 + width * 2], fill=fill)
    tile = tile.rotate(-angle_deg, expand=True, resample=Image.BICUBIC)
    return tile


def frond(img, x0, y0, height, lean=18, leaflets=13, color=(216, 180, 106), width=9, curl=0.0):
    """Draw a fern frond: curved stem + symmetric shrinking leaflets + tip."""
    overlay = Image.new('RGBA', img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(overlay)
    pts = []
    steps = 60
    for i in range(steps + 1):
        t = i / steps
        x = x0 + lean * math.sin(t * 1.1) + curl * t * t * 120
        y = y0 - height * t
        pts.append((x, y))
    d.line(pts, fill=color + (255,), width=width, joint='curve')
    for k in range(leaflets):
        t = 0.12 + 0.78 * k / max(1, leaflets - 1)
        i = int(t * steps)
        px, py = pts[i]
        size = (1 - t * 0.82) * height * 0.16
        ang = 38 - t * 14
        for side in (-1, 1):
            dx = side * math.cos(math.radians(ang)) * size
            dy = -math.sin(math.radians(ang)) * size * 0.9 - size * 0.25
            tile = leaflet(overlay, size, max(3, int(size * 0.30)), 0, color + (255,))
            rot = math.degrees(math.atan2(-dy, dx))
            tile = tile.rotate(-rot, expand=True, resample=Image.BICUBIC)
            overlay.paste(tile, (int(px + (dx - tile.width / 2) * 0.55), int(py + (dy - tile.height / 2) * 0.55)), tile)
    tx, ty = pts[-1]
    d.ellipse([tx - 7, ty - 7, tx + 7, ty + 7], fill=color + (255,))
    img.paste(Image.alpha_composite(img.convert('RGBA'), overlay).convert('RGB'), (0, 0))


def fiddlehead(img, cx, cy, rmax, color, width=16, turns=2.6):
    d = ImageDraw.Draw(img, 'RGBA')
    pts = []
    for i in range(220):
        t = i / 219
        r = rmax * (1 - t * 0.88)
        a = -math.pi / 2 + t * turns * 2 * math.pi
        pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    d.line(pts, fill=color + (255,), width=width, joint='curve')
    # stem down from spiral start
    sx, sy = pts[0]
    d.line([(sx, sy), (sx - 8, sy + rmax * 1.5)], fill=color + (255,), width=width, joint='curve')


def glow(img, radius=22, opacity=90):
    g = img.filter(ImageFilter.GaussianBlur(radius))
    return Image.blend(img, g, opacity / 255)


ICONS = []


def icon01():
    img = rounded_bg((26, 26, 31))
    frond(img, S // 2 - 10, 430, 330, lean=20, color=(216, 180, 106))
    return img


def icon02():
    img = rounded_bg((16, 24, 20))
    frond(img, S // 2 - 60, 440, 340, lean=26, color=(74, 160, 110), leaflets=15)
    frond(img, S // 2 + 60, 440, 300, lean=-24, color=(52, 130, 88), leaflets=13)
    return img


def icon03():
    img = rounded_bg((24, 22, 30))
    fiddlehead(img, S // 2 + 10, 235, 120, (216, 180, 106), width=20)
    d = ImageDraw.Draw(img, 'RGBA')
    d.line([(S // 2 - 2, 355), (S // 2 - 14, 445)], fill=(216, 180, 106, 255), width=20, joint='curve')
    return img


def icon04():
    img = rounded_bg((18, 26, 34))
    d = ImageDraw.Draw(img, 'RGBA')
    import random
    rnd = random.Random(7)
    greens = [(46, 139, 109), (64, 170, 120), (38, 110, 90), (90, 190, 140)]
    y = 430
    w = 34
    while y > 90:
        w = max(10, w * 0.93)
        x = S // 2 + rnd.uniform(-8, 8)
        c = rnd.choice(greens)
        d.polygon([(x - w, y), (x + w, y), (x + rnd.uniform(-14, 14), y - rnd.uniform(28, 44))], fill=c + (255,))
        y -= 22
    return img


def icon05():
    img = rounded_bg((238, 232, 216))
    frond(img, S // 2 - 10, 430, 330, lean=20, color=(58, 120, 88), width=10)
    return img


def icon06():
    img = rounded_bg((8, 10, 10))
    layer = Image.new('RGB', (S, S), (8, 10, 10))
    frond(layer, S // 2 - 10, 430, 330, lean=20, color=(120, 255, 170), width=10)
    layer = layer.filter(ImageFilter.GaussianBlur(14))
    base = rounded_bg((8, 10, 10))
    frond(base, S // 2 - 10, 430, 330, lean=20, color=(150, 255, 185), width=7)
    return Image.blend(base, layer, 0.45)


def icon07():
    img = rounded_bg((30, 30, 34))
    frond(img, S // 2 + 90, 460, 380, lean=-70, color=(150, 170, 140), width=9)
    return img


def icon08():
    img = rounded_bg((22, 26, 28))
    d = ImageDraw.Draw(img)
    d.ellipse([86, 86, S - 86, S - 86], outline=(232, 226, 208), width=10)
    frond(img, S // 2 - 8, 360, 230, lean=16, color=(96, 180, 130), width=9, leaflets=11)
    return img


def icon09():
    # pixel-art fern on a 32x32 grid
    grid = [[0] * 32 for _ in range(32)]
    for y in range(4, 29):
        t = (y - 4) / 24
        cx = 16 + int(3 * math.sin(t * 2.2))
        half = max(1, int(4 * (1 - t * 0.75)))
        if y % 2 == 1 and t > 0.05:
            grid[y][cx] = 2
            continue
        for x in range(cx - half, cx + half + 1):
            if 0 <= x < 32:
                edge = abs(x - cx) >= half - 1
                if edge and ((x + y) % 2 == 0):
                    continue
                grid[y][x] = 1
        grid[y][cx] = 2
    img = Image.new('RGB', (32, 32), (20, 22, 26))
    px = img.load()
    for y in range(32):
        for x in range(32):
            if grid[y][x] == 1:
                px[x, y] = (74, 160, 110)
            elif grid[y][x] == 2:
                px[x, y] = (190, 200, 170)
    return img.resize((S, S), Image.NEAREST)


def icon10():
    img = rounded_bg((24, 52, 44))
    frond(img, S // 2 - 10, 430, 330, lean=20, color=(212, 175, 105), width=6, leaflets=15)
    return img


for i, fn in enumerate([icon01, icon02, icon03, icon04, icon05, icon06, icon07, icon08, icon09, icon10], 1):
    out = os.path.join(OUT, 'fern-%02d.png' % i)
    fn().save(out)
    print('wrote', out)
