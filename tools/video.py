"""A video of a simulated game: the front display as LEDs and the sound as the BUSY Bar plays it.

    node tools/sim.mjs --movie movie.json --start-level 6 --seconds 45
    python3 tools/video.py movie.json lateral.mp4 [--scale 10]

The sound follows the bar's audio service: one sound at a time, a new one replaces the one playing after a 10 ms
fade, and the amplifier takes 100 ms to wake when it has been idle for 3 s.
"""
import json, os, subprocess, sys, tempfile
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from render import frame_image, W, H
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RATE = 44100


def led_frame(img, scale):
    out = Image.new('RGB', (W * scale + 2 * scale, H * scale + 2 * scale), (10, 10, 12))
    d = ImageDraw.Draw(out)
    pad = max(1, scale // 6)
    for y in range(H):
        for x in range(W):
            c = img[y][x]
            x0, y0 = scale + x * scale, scale + y * scale
            fill = (22, 22, 26) if c == (0, 0, 0) else c
            d.rounded_rectangle([x0 + pad, y0 + pad, x0 + scale - pad - 1, y0 + scale - pad - 1], radius=max(1, scale // 5), fill=fill)
    return out


def soundtrack(sounds, seconds):
    out = np.zeros(int(seconds * RATE) + RATE)
    fade = int(0.010 * RATE)
    playing = None  # (start sample, data)
    idle_since = -1e9
    for ev in sorted(sounds, key=lambda e: e['t']):
        at = int(ev['t'] / 1000 * RATE)
        if playing:
            start, data = playing
            end = start + len(data)
            if end > at:  # cut: fade out from `at`
                cut = at - start
                tail = data[cut:cut + fade] * np.linspace(1, 0, min(fade, len(data) - cut))
                data = np.concatenate([data[:cut], tail])
                at = start + len(data)
                playing = (start, data)
            idle_since = start + len(data)
            s, dd = playing
            out[s:s + len(dd)] += dd[:max(0, len(out) - s)]
            playing = None
        if ev['path'] == '(stop)':
            continue
        if at - idle_since > 3 * RATE:
            at += int(0.1 * RATE)  # the amplifier warms up
        data = np.fromfile(os.path.join(ROOT, 'src', ev['path']), dtype='<i2').astype(float) / 32768
        playing = (at, data)
    if playing:
        s, dd = playing
        out[s:s + len(dd)] += dd[:max(0, len(out) - s)]
    return out[:int(seconds * RATE)]


def main():
    src, dst = sys.argv[1], sys.argv[2]
    scale = int(sys.argv[sys.argv.index('--scale') + 1]) if '--scale' in sys.argv else 10
    movie = json.load(open(src))
    fps = 1000 / movie['frameMs']
    seconds = len(movie['frames']) / fps
    with tempfile.TemporaryDirectory() as tmp:
        wav = os.path.join(tmp, 'a.raw')
        (np.clip(soundtrack(movie['sounds'], seconds), -1, 1) * 32767).astype('<i2').tofile(wav)
        first = led_frame(frame_image(movie['frames'][0]), scale)
        w, h = first.size
        proc = subprocess.Popen(['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{w}x{h}', '-r', str(fps), '-i', '-',
                                 '-f', 's16le', '-ar', str(RATE), '-ac', '1', '-i', wav,
                                 '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
                                 '-c:a', 'aac', '-b:a', '128k', '-shortest', '-movflags', '+faststart', dst], stdin=subprocess.PIPE)
        cache = {}
        for elements in movie['frames']:
            key = json.dumps(elements, sort_keys=True)
            if key not in cache:
                cache.clear()
                cache[key] = led_frame(frame_image(elements), scale).tobytes()
            proc.stdin.write(cache[key])
        proc.stdin.close()
        proc.wait()
    print(f'{dst}: {seconds:.1f} s, {os.path.getsize(dst) / 1024:.0f} KiB')


if __name__ == '__main__':
    main()
