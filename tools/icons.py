"""The app's icons: src/appmeta/icon_front_8x8.png (colour) and appmeta/icon_back_11x11.png (greyscale)."""
import os
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# A small sideways stack: an I lying on the floor, an O on it, and a T on its way down. 4x4 cells.
CELLS = ["C..T",
         "C.TT",
         "COOT",
         "COO."]
RGB = {'C': (0, 224, 240), 'O': (255, 208, 0), 'T': (176, 48, 255)}
GREY = {'C': 150, 'O': 255, 'T': 100}

front = Image.new('RGB', (8, 8))
back = Image.new('L', (11, 11))
for r, line in enumerate(CELLS):
    for c, k in enumerate(line):
        if k == '.':
            continue
        for dy in range(2):
            for dx in range(2):
                front.putpixel((c * 2 + dx, r * 2 + dy), RGB[k])
                back.putpixel((c * 3 + dx, r * 3 + dy), GREY[k])
front.save(os.path.join(ROOT, 'src/appmeta/icon_front_8x8.png'))
back.save(os.path.join(ROOT, 'src/appmeta/icon_back_11x11.png'))
print('icons written')
