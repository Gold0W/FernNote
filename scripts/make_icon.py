"""Hand-built PlainNotes icon: charcoal rounded square + paper mark.
Renders at 4x supersampling in pure Python, then downsamples to a crisp
256px RGBA PNG. No external dependencies, works fully offline.
Also writes a matching SVG master.
"""
import math
import struct
import zlib

SIZE = 512
SS = 2
N = SIZE * SS  # 1024 grid, same artwork scale as before

BG = (30, 30, 30)
PAPER = (184, 176, 161)
FOLD = (148, 141, 128)
INK = (30, 30, 30)

# geometry in 1024 space
BG_BOX = (64, 64, 960, 960, 200)
PAPER_BOX = (312, 240, 712, 784, 30)
FOLD_TRI = ((572, 240), (712, 240), (712, 380))
BARS = [
    (392, 460, 632, 22),
    (392, 545, 632, 22),
    (392, 630, 556, 22),
]


def rr_cover(px, py, box):
    x0, y0, x1, y1, r = box
    if px < x0 or px > x1 or py < y0 or py > y1:
        return 0
    if x0 + r <= px <= x1 - r:
        return 1
    if y0 + r <= py <= y1 - r:
        return 1
    cx = x0 + r if px < x0 + r else x1 - r
    cy = y0 + r if py < y0 + r else y1 - r
    return 1 if (px - cx) ** 2 + (py - cy) ** 2 <= r * r else 0


def tri_cover(px, py, tri):
    (ax, ay), (bx, by), (cx, cy) = tri

    def sign(x1, y1, x2, y2, x3, y3):
        return (x1 - x3) * (y2 - y3) - (x2 - x3) * (y1 - y3)

    d1 = sign(px, py, ax, ay, bx, by)
    d2 = sign(px, py, bx, by, cx, cy)
    d3 = sign(px, py, cx, cy, ax, ay)
    neg = (d1 < 0) or (d2 < 0) or (d3 < 0)
    pos = (d1 > 0) or (d2 > 0) or (d3 > 0)
    return 0 if (neg and pos) else 1


def bar_cover(px, py, bar):
    x0, yc, x1, h = bar
    r = h / 2
    cx = x0 + r if px < x0 + r else (x1 - r if px > x1 - r else px)
    return 1 if (px - cx) ** 2 + (py - yc) ** 2 <= r * r and x0 <= px <= x1 else 0


def render():
    acc = bytearray(N * N * 4)
    for y in range(N):
        row = y * N * 4
        for x in range(N):
            if not rr_cover(x + 0.5, y + 0.5, BG_BOX):
                continue
            col = BG
            if rr_cover(x + 0.5, y + 0.5, PAPER_BOX):
                col = PAPER
                if tri_cover(x + 0.5, y + 0.5, FOLD_TRI):
                    col = FOLD
                else:
                    for b in BARS:
                        if bar_cover(x + 0.5, y + 0.5, b):
                            col = INK
                            break
            o = row + x * 4
            acc[o] = col[0]
            acc[o + 1] = col[1]
            acc[o + 2] = col[2]
            acc[o + 3] = 255
    # box downsample to SIZE
    out = bytearray(SIZE * SIZE * 4)
    for y in range(SIZE):
        for x in range(SIZE):
            sr = sg = sb = sa = 0
            for dy in range(SS):
                base = ((y * SS + dy) * N + x * SS) * 4
                for dx in range(SS):
                    o = base + dx * 4
                    sr += acc[o]
                    sg += acc[o + 1]
                    sb += acc[o + 2]
                    sa += acc[o + 3]
            o = (y * SIZE + x) * 4
            k = SS * SS
            out[o] = sr // k
            out[o + 1] = sg // k
            out[o + 2] = sb // k
            out[o + 3] = sa // k
    return bytes(out)


def write_png(path, px):
    def chunk(ctype, data):
        c = struct.pack('>I', len(data)) + ctype + data
        return c + struct.pack('>I', zlib.crc32(ctype + data) & 0xFFFFFFFF)

    raw = b''.join(b'\x00' + px[y * SIZE * 4:(y + 1) * SIZE * 4] for y in range(SIZE))
    with open(path, 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\n')
        f.write(chunk(b'IHDR', struct.pack('>IIBBBBB', SIZE, SIZE, 8, 6, 0, 0, 0)))
        f.write(chunk(b'IDAT', zlib.compress(raw, 9)))
        f.write(chunk(b'IEND', b''))


SVG = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">
  <rect x="16" y="16" width="224" height="224" rx="50" fill="#1e1e1e"/>
  <rect x="78" y="60" width="100" height="136" rx="7.5" fill="#b8b0a1"/>
  <polygon points="143,60 178,60 178,95" fill="#948d80"/>
  <rect x="98" y="115" width="60" height="5.5" rx="2.75" fill="#1e1e1e"/>
  <rect x="98" y="136.25" width="60" height="5.5" rx="2.75" fill="#1e1e1e"/>
  <rect x="98" y="157.5" width="46" height="5.5" rx="2.75" fill="#1e1e1e"/>
</svg>
"""

if __name__ == '__main__':
    write_png('public/icon.png', render())
    with open('public/icon.svg', 'w', encoding='utf-8') as f:
        f.write(SVG)
    print('wrote public/icon.png + public/icon.svg')
