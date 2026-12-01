"""Reads the BUSY Bar's LVGL binary fonts (.font), for previews of what the bar draws."""
import os, struct

HERE = os.path.dirname(os.path.abspath(__file__))
FILES = {'tiny': 'busy_tiny', 'small': 'busy_regular_5', 'normal': 'busy_regular_7',
         'bold': 'busy_bold_7', 'condensed': 'busy_condensed_7'}


class Bits:
    def __init__(self, data, pos=0):
        self.d, self.p = data, pos * 8

    def u(self, n):
        v = 0
        for _ in range(n):
            byte = self.d[self.p >> 3]
            v = (v << 1) | ((byte >> (7 - (self.p & 7))) & 1)
            self.p += 1
        return v

    def s(self, n):
        v = self.u(n)
        return v - (1 << n) if n and v & (1 << (n - 1)) else v


class Font:
    def __init__(self, name):
        data = open(os.path.join(HERE, 'fonts', FILES[name] + '.font'), 'rb').read()
        tables, off = {}, 0
        while off < len(data):
            size = struct.unpack_from('<I', data, off)[0]
            tables[data[off + 4:off + 8].decode()] = (off, size)
            off += size
        h = tables['head'][0] + 8
        (_, _, self.size, self.ascent, self.descent) = struct.unpack_from('<IHHHh', data, h)
        loc_fmt, gid_fmt, adv_fmt, self.bpp, self.xy_bits, self.wh_bits, self.adv_bits, self.comp = data[h + 26:h + 34]
        assert self.comp == 0 and loc_fmt == 0, (loc_fmt, self.comp)
        c = tables['cmap'][0] + 8
        count = struct.unpack_from('<I', data, c)[0]
        self.cmap = {}
        for i in range(count):
            doff, start, length, gid_off, entries, fmt = struct.unpack_from('<IIHHHB', data, c + 4 + i * 16)
            base = tables['cmap'][0] + doff
            if fmt == 2:
                for k in range(length):
                    self.cmap[start + k] = gid_off + k
            elif fmt == 0:
                for k in range(length):
                    g = data[base + k]
                    if g: self.cmap[start + k] = gid_off + g
            elif fmt == 3:
                for k in range(entries):
                    self.cmap[start + struct.unpack_from('<H', data, base + 2 * k)[0]] = gid_off + k
            elif fmt == 1:
                for k in range(entries):
                    code = start + struct.unpack_from('<H', data, base + 2 * k)[0]
                    self.cmap[code] = gid_off + struct.unpack_from('<H', data, base + 2 * entries + 2 * k)[0]
        l = tables['loca'][0] + 8
        n = struct.unpack_from('<I', data, l)[0]
        loca = struct.unpack_from('<%dH' % n, data, l + 4)
        g0 = tables['glyf'][0]
        self.glyphs = {}
        for gid in range(n):
            b = Bits(data, g0 + loca[gid])
            adv = b.u(self.adv_bits)
            if adv_fmt: adv = adv / 16
            x, y, w, hh = b.s(self.xy_bits), b.s(self.xy_bits), b.u(self.wh_bits), b.u(self.wh_bits)
            px = [[b.u(self.bpp) for _ in range(w)] for _ in range(hh)]
            self.glyphs[gid] = (adv, x, y, w, hh, px)

    def glyph(self, ch):
        return self.glyphs.get(self.cmap.get(ord(ch), 0)) or self.glyphs[0]

    def width(self, text):
        return sum(self.glyph(ch)[0] for ch in text)

    def draw(self, put, text, x, y):
        """put(px, py, level): y is the top of the line box; ink rows from the baseline at y + ascent."""
        base = y + self.ascent
        for ch in text:
            adv, gx, gy, w, h, px = self.glyph(ch)
            for r in range(h):
                for c in range(w):
                    if px[r][c]:
                        put(x + gx + c, base - gy - h + r, px[r][c] / ((1 << self.bpp) - 1))
            x += adv


if __name__ == '__main__':
    for name in FILES:
        f = Font(name)
        print(name, 'bpp', f.bpp, 'asc', f.ascent, 'desc', f.descent, 'width(0)', f.glyph('0')[0], f.glyph('0')[1:5], 'W', f.glyph('W')[0])
        rows = [[' '] * 40 for _ in range(12)]
        def put(px, py, lv):
            if 0 <= py < 12 and 0 <= px < 40: rows[py][px] = '#'
        f.draw(put, '0123AB', 0, 0)
        print('\n'.join(''.join(r) for r in rows if ''.join(r).strip()))
