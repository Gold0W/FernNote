"""Export a transparent-background variant of notebook-05.
Standalone (no imports from the candidate generator): pages + outline +
ruled lines + bold sprout, all composited on transparency.
Usage: python make_transparent_icon.py"""
import math
import os

from PIL import Image, ImageDraw

S = 512
CREAM = (238, 232, 216, 255)
CREAM2 = (228, 220, 202, 255)
LINE = (200, 192, 172, 255)
SEAM = (190, 182, 160, 255)
OUTLINE = (38, 38, 44, 255)
STEM = (28, 70, 52, 255)
LEAF = (46, 130, 88, 255)
LEAF_TOP = (58, 145, 100, 255)


def leaf_tile(length, width, fill):
    w = int(length + 8)
    h = int(width * 2 + 8)
    tile = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    ImageDraw.Draw(tile).ellipse([4, 4, 4 + length, 4 + width * 2], fill=fill)
    return tile


def stamp(img, cx, cy, length, width, angle_deg, fill):
    tile = leaf_tile(length, width, fill)
    tile = tile.rotate(-angle_deg, expand=True, resample=Image.BICUBIC)
    img.paste(tile, (int(cx - tile.width / 2), int(cy - tile.height / 2)), tile)


img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
d.rounded_rectangle([106, 141, 256, 406], 18, fill=CREAM)
d.rounded_rectangle([256, 141, 406, 406], 18, fill=CREAM2)
d.line([(256, 141), (256, 406)], fill=SEAM, width=4)
d.rounded_rectangle([106, 141, 406, 406], 18, outline=OUTLINE, width=10)
for xx in (136, 286):
    for yy in (190, 232, 274, 316, 358):
        d.line([(xx, yy), (xx + 90, yy)], fill=LINE, width=3)
d.line([(S // 2, 300), (S // 2, 205)], fill=STEM, width=17)
stamp(img, S // 2 - 40, 222, 62, 21, -38, LEAF)
stamp(img, S // 2 + 40, 194, 62, 21, 38, LEAF)
stamp(img, S // 2, 168, 56, 19, 90, LEAF_TOP)

out = r'C:\Users\bliks\.vscode\Folders\AI notebook online\public\icon.png'
img.save(out)
print('wrote', out, img.mode, img.size)
