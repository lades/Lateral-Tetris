"""Draws frames recorded by tools/sim.mjs as the BUSY Bar's front display would show them.

    python3 tools/render.py frames.json out_dir [--scale 10] [--led] [--gif out.gif]

Texts use the bar's own bitmap fonts (tools/fonts), XPM and rectangles are drawn as the firmware reads them.
"""
import json, os, sys
from PIL import Image, ImageDraw

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from binfont import Font

W, H = 72, 16
FONTS = {}


def font(name):
    if name not in FONTS:
        FONTS[name] = Font(name)
    return FONTS[name]


def rgba(hexstr):
    h = hexstr.lstrip('#')
    if len(h) == 3:
        h = ''.join(c * 2 for c in h)
    r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
    a = int(h[6:8], 16) if len(h) >= 8 else 255
    return r, g, b, a


def blend(img, x, y, color, alpha):
    if 0 <= x < W and 0 <= y < H and alpha > 0:
        r, g, b = img[y][x]
        a = alpha
        img[y][x] = (round(r + (color[0] - r) * a), round(g + (color[1] - g) * a), round(b + (color[2] - b) * a))


def anchor(e, w, h):
    x, y = e.get('x', 0), e.get('y', 0)
    align = e.get('align', 'top_left')
    if align.endswith('right'):
        x -= w
    elif align.endswith('mid') or align == 'center':
        x -= w // 2
    if align.startswith('bottom'):
        y -= h
    elif align.startswith('mid') or align == 'center':
        y -= h // 2
    return x, y


def draw_xpm(img, e):
    lines = e['data'].split('\n')
    w, h, n, cpp = map(int, lines[1].split())
    colors = {}
    for line in lines[2:2 + n]:
        key, rest = line[:cpp], line[cpp:].split()
        colors[key] = None if rest[1] == 'none' else rgba(rest[1])
    x0, y0 = anchor(e, w, h)
    op = e.get('opacity', 100) / 100
    for yy, row in enumerate(lines[2 + n:2 + n + h]):
        for xx in range(w):
            c = colors[row[xx * cpp:(xx + 1) * cpp]]
            if c:
                blend(img, x0 + xx, y0 + yy, c, op * c[3] / 255)


def draw_rect(img, e):
    w, h = e['width'], e['height']
    x0, y0 = anchor(e, w, h)
    if e.get('fill', 'none') == 'solid':
        c = rgba(e['fill_colors'][0])
        for yy in range(h):
            for xx in range(w):
                blend(img, x0 + xx, y0 + yy, c, c[3] / 255)
    bw = e.get('border_width', 1)
    if bw:
        c = rgba(e.get('border_color', '#FFFFFFFF'))
        for yy in range(h):
            for xx in range(w):
                if xx < bw or yy < bw or xx >= w - bw or yy >= h - bw:
                    blend(img, x0 + xx, y0 + yy, c, c[3] / 255)


def draw_text(img, e):
    f = font(e['font'])
    w = f.width(e['text'])
    h = f.ascent - f.descent
    x0, y0 = anchor(e, w, h)
    c = rgba(e.get('color', '#FFFFFFFF'))
    f.draw(lambda px, py, lv: blend(img, px, py, c, lv * c[3] / 255), e['text'], x0, y0)


def frame_image(elements):
    img = [[(0, 0, 0)] * W for _ in range(H)]
    order = sorted(enumerate(elements), key=lambda ie: (ie[1].get('z_index', 0), ie[0]))
    for _, e in order:
        {'xpmbitmap': draw_xpm, 'rectangle': draw_rect, 'text': draw_text}[e['type']](img, e)
    return img


def to_png(img, scale=10, led=True):
    """An enlarged picture; with led=True each pixel is a lit square on a dark board, as on the bar."""
    out = Image.new('RGB', (W * scale + scale, H * scale + scale), (14, 14, 16))
    d = ImageDraw.Draw(out)
    pad = max(1, scale // 6) if led else 0
    for y in range(H):
        for x in range(W):
            r, g, b = img[y][x]
            x0, y0 = scale // 2 + x * scale, scale // 2 + y * scale
            if led:
                base = (24, 24, 28) if (r, g, b) == (0, 0, 0) else (r, g, b)
                d.rounded_rectangle([x0 + pad, y0 + pad, x0 + scale - pad - 1, y0 + scale - pad - 1], radius=max(1, scale // 5), fill=base)
            else:
                d.rectangle([x0, y0, x0 + scale - 1, y0 + scale - 1], fill=(r, g, b))
    return out


def raw_png(img):
    out = Image.new('RGB', (W, H))
    out.putdata([px for row in img for px in row])
    return out


if __name__ == '__main__':
    src, dst = sys.argv[1], sys.argv[2]
    scale = int(sys.argv[sys.argv.index('--scale') + 1]) if '--scale' in sys.argv else 10
    os.makedirs(dst, exist_ok=True)
    frames = json.load(open(src))
    for i, fr in enumerate(frames):
        img = frame_image(fr['elements'])
        to_png(img, scale).save(os.path.join(dst, f"{i:03d}-{fr['label']}.png"))
        raw_png(img).save(os.path.join(dst, f"{i:03d}-{fr['label']}-72x16.png"))
    print(len(frames), 'frames ->', dst)
