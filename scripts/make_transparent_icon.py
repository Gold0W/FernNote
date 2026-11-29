"""Export the FernNote icon (notebook-05 design) at full-bleed size.
Book fills ~88% of the 512 canvas; transparent background with a
defining outline so it reads on light and dark surfaces.
Usage: python make_transparent_icon.py"""
import math
import os

from PIL import Image, ImageDraw

S = 512
CREAM = (238, 232, 216, 255)
CREAM2 = (228, 220, 202, 255)
LINE = (145, 135, 110, 255)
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
# book block: x 31-481, y 57-463
d.rounded_rectangle([31, 57, 256, 463], 27, fill=CREAM)
d.rounded_rectangle([256, 57, 481, 463], 27, fill=CREAM2)
d.line([(256, 57), (256, 463)], fill=SEAM, width=6)
d.rounded_rectangle([31, 57, 481, 463], 27, outline=OUTLINE, width=12)
# ruled lines, centered per page
for xx in (76, 301):
    for yy in (148, 211, 274, 337, 400):
        d.line([(xx, yy), (xx + 135, yy)], fill=LINE, width=4)
# sprout
d.line([(256, 313), (256, 171)], fill=STEM, width=24)
stamp(img, 196, 199, 93, 32, -38, LEAF)
stamp(img, 316, 157, 93, 32, 38, LEAF)
stamp(img, 256, 115, 84, 29, 90, LEAF_TOP)

out = r'C:\Users\bliks\.vscode\Folders\AI notebook online\public\icon.png'
img.save(out)
ref = r'C:\Users\bliks\Downloads\icons-fernnote-v2\notebook-05.png'
img.convert('RGB').save(ref)
print('wrote icon.png + refreshed notebook-05 reference')
