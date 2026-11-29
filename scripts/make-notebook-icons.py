"""FernNote icon candidates v2: notebook-first, plant accent. Flat geometric
design (rectangles, lines, simple leaves) — what PIL draws crisply.
Usage: python make_notebook_icons.py  (writes Downloads/icons-fernnote-v2/)
"""
import math
import os

from PIL import Image, ImageDraw, ImageFilter

OUT = r'C:\Users\bliks\Downloads\icons-fernnote-v2'
os.makedirs(OUT, exist_ok=True)
S = 512
DARK = (26, 26, 31)
BEIGE = (216, 180, 106)
CREAM = (238, 232, 216)
GREEN = (74, 160, 110)
DEEPGREEN = (38, 92, 70)


def base():
    img = Image.new('RGB', (S, S), (0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([8, 8, S - 8, S - 8], 120, fill=DARK)
    return img


def leaf_tile(length, width, fill):
    w = int(length + 8)
    h = int(width * 2 + 8)
    tile = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    td = ImageDraw.Draw(tile)
    td.ellipse([4, 4, 4 + length, 4 + width * 2], fill=fill + (255,))
    return tile


def stamp_leaf(img, cx, cy, length, width, angle_deg, fill):
    tile = leaf_tile(length, width, fill)
    tile = tile.rotate(-angle_deg, expand=True, resample=Image.BICUBIC)
    layer = Image.new('RGBA', img.size, (0, 0, 0, 0))
    layer.paste(tile, (int(cx - tile.width / 2), int(cy - tile.height / 2)), tile)
    img.paste(Image.alpha_composite(img.convert('RGBA'), layer).convert('RGB'), (0, 0))


def sprig(img, x0, y0, height, lean, fill, leaves=5, width=9):
    d = ImageDraw.Draw(img, 'RGBA')
    top = (x0 + lean, y0 - height)
    d.line([(x0, y0), top], fill=fill + (255,), width=width, joint='curve')
    for k in range(leaves):
        t = 0.25 + 0.75 * k / max(1, leaves - 1)
        px = x0 + lean * t
        py = y0 - height * t
        size = height * (0.20 - 0.10 * t)
        side = 1 if k % 2 == 0 else -1
        ang = side * 52
        dx = math.cos(math.radians(ang)) * size
        dy = -math.sin(math.radians(ang)) * size * 0.9
        tile = leaf_tile(size, max(3, int(size * 0.32)), fill)
        rot = math.degrees(math.atan2(-dy, dx))
        tile = tile.rotate(-rot, expand=True, resample=Image.BICUBIC)
        layer = Image.new('RGBA', img.size, (0, 0, 0, 0))
        layer.paste(tile, (int(px + dx * 0.5 - tile.width / 2), int(py + dy * 0.5 - tile.height / 2)), tile)
        img.paste(Image.alpha_composite(img.convert('RGBA'), layer).convert('RGB'), (0, 0))
    d = ImageDraw.Draw(img, 'RGBA')
    d.ellipse([top[0] - 6, top[1] - 6, top[0] + 6, top[1] + 6], fill=fill + (255,))


def cover(img, x, y, w, h, fill, spine=None, radius=26):
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([x, y, x + w, y + h], radius, fill=fill)
    if spine:
        d.rounded_rectangle([x, y, x + spine, y + h], radius, fill=(30, 30, 34))
        d.rectangle([x + spine - radius, y, x + spine, y + h], fill=(30, 30, 34))
    return d


def pages_edge(img, x, y, w, h):
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([x, y, x + w, y + h], 14, fill=CREAM)
    for i in range(1, 4):
        yy = y + 10 + i * ((h - 20) // 4)
        d.line([(x + 8, yy), (x + w - 8, yy)], fill=(200, 192, 172), width=2)
    return d


def elastic(img, x, y_top, y_bot, color=(30, 30, 34), width=10):
    d = ImageDraw.Draw(img)
    d.line([(x, y_top), (x, y_bot)], fill=color, width=width)


def icon01():
    img = base()
    cover(img, 141, 106, 230, 300, BEIGE, spine=34)
    sprig(img, 225, 330, 150, 40, DEEPGREEN, leaves=5, width=9)
    return img


def icon02():
    img = base()
    pages_edge(img, 170, 120, 200, 272)
    cover(img, 141, 106, 200, 300, GREEN, spine=30)
    stamp_leaf(img, 256, 250, 64, 22, -35, CREAM)
    stamp_leaf(img, 256, 250, 64, 22, 35, CREAM)
    return img


def icon03():
    img = base()
    cover(img, 141, 106, 230, 300, CREAM, spine=34)
    elastic(img, 320, 106, 406, color=(60, 60, 66))
    sprig(img, 210, 340, 170, 30, DEEPGREEN, leaves=5, width=9)
    return img


def icon04():
    img = base()
    pages_edge(img, 160, 140, 210, 260)
    cover(img, 141, 106, 210, 300, (36, 36, 42), spine=30)
    stamp_leaf(img, 256, 250, 70, 24, -30, BEIGE)
    stamp_leaf(img, 256, 250, 70, 24, 30, BEIGE)
    return img


def icon05():
    img = rounded_bg((26, 26, 31))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([31, 57, 256, 463], 27, fill=CREAM)
    d.rounded_rectangle([256, 57, 481, 463], 27, fill=(228, 220, 202))
    d.line([(256, 57), (256, 463)], fill=(190, 182, 160), width=6)
    d.rounded_rectangle([31, 57, 481, 463], 27, outline=(38, 38, 44), width=12)
    for xx in (76, 301):
        for yy in (148, 211, 274, 337, 400):
            d.line([(xx, yy), (xx + 135, yy)], fill=(145, 135, 110), width=4)
    d.line([(256, 313), (256, 171)], fill=(28, 70, 52), width=24)
    for cx, cy, ln, wd, ang, col in [
        (196, 199, 93, 32, -38, (46, 130, 88)),
        (316, 157, 93, 32, 38, (46, 130, 88)),
        (256, 115, 84, 29, 90, (58, 145, 100)),
    ]:
        tile = leaflet(img, ln, wd, col)
        tile = tile.rotate(-ang, expand=True, resample=Image.BICUBIC)
        img.paste(tile, (int(cx - tile.width / 2), int(cy - tile.height / 2)), tile)
    return img


def icon06():
    img = base()
    cover(img, 141, 106, 230, 300, (44, 44, 52), spine=34)
    d = ImageDraw.Draw(img)
    for i, yy in enumerate(range(140, 380, 34)):
        d.ellipse([128, yy, 152, yy + 24], outline=(150, 150, 160), width=5)
    sprig(img, 250, 340, 150, 25, GREEN, leaves=4, width=9)
    return img


def icon07():
    img = base()
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([141, 106, 371, 406], 26, outline=BEIGE, width=10)
    d.line([(175, 141), (175, 371)], fill=BEIGE, width=4)
    sprig(img, 250, 340, 140, 20, BEIGE, leaves=4, width=8)
    return img


def icon08():
    img = base()
    pages_edge(img, 175, 135, 200, 265)
    cover(img, 141, 121, 200, 280, GREEN, spine=30)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([111, 106, 251, 246], 24, fill=CREAM)
    d.rounded_rectangle([111, 106, 251, 246], 24, outline=(30, 30, 34), width=5)
    sprig(img, 172, 218, 84, 16, DEEPGREEN, leaves=4, width=8)
    return img


def icon09():
    img = base()
    pages_edge(img, 165, 150, 190, 250)
    cover(img, 141, 136, 190, 280, GREEN, spine=30)
    d = ImageDraw.Draw(img)
    d.ellipse([S // 2 - 72, 188, S // 2 + 72, 188 + 144], fill=CREAM)
    d.ellipse([S // 2 - 72, 188, S // 2 + 72, 188 + 144], outline=(30, 30, 34), width=6)
    sprig(img, S // 2 - 6, 300, 88, 18, DEEPGREEN, leaves=4, width=9)
    return img

def icon10():
    img = base()
    cover(img, 171, 86, 170, 340, BEIGE, spine=26, radius=22)
    elastic(img, 315, 86, 426, color=(60, 60, 66), width=9)
    d = ImageDraw.Draw(img)
    cx = 256
    for i, (r, col) in enumerate([(46, GREEN), (36, (90, 175, 120)), (26, (120, 200, 145))]):
        for k in range(6):
            a = k * 60 + i * 20
            x = cx + int(r * 0.55 * math.cos(math.radians(a)))
            y = 200 + int(r * 0.55 * math.sin(math.radians(a)))
            d.ellipse([x - 13, y - 13, x + 13, y + 13], fill=col)
    d.ellipse([cx - 13, 187, cx + 13, 213], fill=(150, 210, 160))
    return img


for i, fn in enumerate([icon01, icon02, icon03, icon04, icon05, icon06, icon07, icon08, icon09, icon10], 1):
    out = os.path.join(OUT, 'notebook-%02d.png' % i)
    fn().save(out)
    print('wrote', out)
