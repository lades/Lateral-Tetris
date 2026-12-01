"""Lateral's music and effects, synthesized: src/sounds/*.snd (raw 16-bit mono PCM at 44100 Hz, the BUSY Bar's format).

    python3 tools/sounds.py [--preview out_dir]

The music is "Korobeiniki", the 19th-century Russian folk song that falling-block games made famous, in a new
two-voice arrangement for pulse waves (melody and an octave-jumping bass). Folk melody, public domain; arrangement
and every effect here are original, made by this script.

The BUSY Bar plays one sound at a time, so the loop is cut into one file per half bar (m<n|f><0-15>.snd): n at 144
beats a minute, f at 180 for when the stack gets high. Every cut falls between two notes, and every note lets go
24 ms early, so the files join where the music is silent anyway. Every file goes through the firmware's own speaker equalizer
(scripts/audio_eq.txt of busybar-firmware, the curve its scripts/audio.py applies to the bar's sounds) and is
levelled against the bar's stock sounds.
"""
import os, subprocess, sys, tempfile
import numpy as np

RATE = 44100
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'src', 'sounds')

# The firmware's speaker curve (Audacity FilterCurve points, frequency in Hz and gain in dB), sorted by frequency.
EQ = [(1414.3246, 0.14151001), (1521.8771, 6.1556606), (1569.5744, 12.028301), (1606.3258, 12.240566),
      (1612.5341, 21.155661), (1663.0727, 12.240566), (1708.5915, 11.816038), (1768.9512, 6.1556606),
      (2001.3595, 2.9716988), (2503.1788, 4.5990562), (2865.0156, 2.9716988), (3191.7956, 15.14151),
      (3317.3246, 20.731133), (3528.5201, 12.240566), (3738.7113, 8.9858494), (4038.5709, -0.14151001),
      (4534.0508, 0), (4748.8653, 6.0849056), (4973.8572, 0.070755005), (5372.7805, 3.2547169),
      (5803.699, -3.1132088), (6269.1788, -2.9009438), (6490.651, 3.60849), (6719.9472, 14.85849),
      (7203.1268, 6.0141506), (7993.8108, 6.0141506)]

NOTES = {'C': -9, 'C#': -8, 'D': -7, 'D#': -6, 'E': -5, 'F': -4, 'F#': -3, 'G': -2, 'G#': -1, 'A': 0, 'A#': 1, 'B': 2}


def hz(name):
    """'E5' -> 659.26 Hz (A4 = 440)."""
    pitch, octave = name[:-1], int(name[-1])
    return 440.0 * 2 ** ((NOTES[pitch] + 12 * (octave - 4)) / 12)


# ---------------------------------------------------------------------------------------------------- oscillators

def pulse(freq, n, duty=0.25, phase0=0.0, vib=0.0, vib_rate=5.5):
    """A band-limited pulse wave: its harmonics summed up to 16 kHz, so it does not alias."""
    t = np.arange(n) / RATE
    f = freq * (1 + vib * np.sin(2 * np.pi * vib_rate * t)) if vib else np.full(n, freq)
    phase = phase0 + np.cumsum(f) / RATE
    out = np.zeros(n)
    kmax = max(1, int(16000 / freq))
    for k in range(1, kmax + 1):
        a = 2 / (k * np.pi) * np.sin(k * np.pi * duty)
        if abs(a) < 1e-4:
            continue
        out += a * np.cos(2 * np.pi * k * phase)
    return out - out.mean() * 0


def sweep(f0, f1, n, duty=0.5, curve=1.0):
    """A pulse gliding from f0 to f1 (exponentially), for chirps and drops."""
    x = np.linspace(0, 1, n) ** curve
    f = f0 * (f1 / f0) ** x
    phase = np.cumsum(f) / RATE
    out = np.zeros(n)
    kmax = max(1, int(16000 / max(f0, f1)))
    for k in range(1, kmax + 1):
        out += 2 / (k * np.pi) * np.sin(k * np.pi * duty) * np.cos(2 * np.pi * k * phase)
    return out


def noise(n, seed, color=0.0):
    """White noise, or darker with color in (0, 1): a one-pole low-pass."""
    rng = np.random.default_rng(seed)
    w = rng.uniform(-1, 1, n)
    if color:
        out = np.zeros(n)
        acc = 0.0
        for i in range(n):
            acc += (w[i] - acc) * (1 - color)
            out[i] = acc
        return out / (np.abs(out).max() + 1e-9)
    return w


def env(n, attack=0.003, decay=0.06, sustain=0.75, release=0.018):
    """Attack, decay to sustain, release at the very end of the note."""
    e = np.full(n, float(sustain))
    a = max(1, int(attack * RATE))
    d = max(1, int(decay * RATE))
    r = max(1, int(release * RATE))
    e[:a] = np.linspace(0, 1, a)
    if a + d < n:
        e[a:a + d] = np.linspace(1, sustain, d)
    else:
        e[a:] = np.linspace(1, sustain, n - a)
    e[-r:] *= np.linspace(1, 0, r) ** 1.5
    return e


def expdecay(n, half_life):
    return 0.5 ** (np.arange(n) / (half_life * RATE))


# ---------------------------------------------------------------------------------------------------- the music

# Korobeiniki, the A part: (note, beats); None is a rest.
MELODY = [
    [('E5', 1), ('B4', .5), ('C5', .5), ('D5', 1), ('C5', .5), ('B4', .5)],
    [('A4', 1), ('A4', .5), ('C5', .5), ('E5', 1), ('D5', .5), ('C5', .5)],
    [('B4', 1.5), ('C5', .5), ('D5', 1), ('E5', 1)],
    [('C5', 1), ('A4', 1), ('A4', 1), (None, 1)],
    [(None, .5), ('D5', 1), ('F5', .5), ('A5', 1), ('G5', .5), ('F5', .5)],
    [('E5', 1.5), ('C5', .5), ('E5', 1), ('D5', .5), ('C5', .5)],
    [('B4', 1), ('B4', .5), ('C5', .5), ('D5', 1), ('E5', 1)],
    [('C5', 1), ('A4', 1), ('A4', 1), (None, 1)],
]
# The bass in eighths, jumping an octave on every other one: (root, eighths); a note with its octave stays put.
BASS = [
    [('E', 8)],
    [('A', 8)],
    [('G#', 4), ('E', 4)],
    [('A', 6), ('B2', 1), ('C3', 1)],
    [('D', 8)],
    [('C', 8)],
    [('B', 4), ('E', 4)],
    [('A', 6), ('G#2', 1), ('B2', 1)],
]
GAP = int(0.024 * RATE)
BASS_OCTAVE = {'C': 3, 'D': 2, 'E': 2, 'F': 2, 'G': 2, 'G#': 2, 'A': 2, 'B': 2}


def render_music(bpm):
    beat = round(RATE * 60 / bpm)
    bar = beat * 4
    total = bar * len(MELODY)
    lead = np.zeros(total)
    bass = np.zeros(total)
    for b, notes in enumerate(MELODY):
        at = b * bar
        for name, beats in notes:
            n = int(round(beats * beat))
            if name:
                # A light vibrato on the long notes only, as a player would.
                vib = 0.004 if beats >= 1.5 else 0.0
                m = n - GAP  # every note lets go a little early: the bar ends in silence, where the next file joins
                tone = pulse(hz(name), m, duty=0.25, vib=vib)
                lead[at:at + m] += tone * env(m, decay=0.09, sustain=0.62, release=0.02)
            at += n
    for b, steps in enumerate(BASS):
        at = b * bar
        k = 0
        eighth = beat // 2
        for root, count in steps:
            for _ in range(count):
                note = root if root[-1].isdigit() else f'{root}{BASS_OCTAVE[root] + (k % 2)}'
                m = eighth - GAP
                tone = pulse(hz(note), m, duty=0.5)
                bass[at:at + m] += tone * env(m, decay=0.05, sustain=0.55, release=0.018)
                at += eighth
                k += 1
    mix = 0.55 * lead + 0.42 * bass
    return mix, bar


# ---------------------------------------------------------------------------------------------------- the effects

def seq(notes, step, duty=0.25, decay_hl=0.06, gap=0.0, vib=0.0):
    """Notes one after another, each `step` seconds, ringing down: arpeggios and jingles."""
    parts = []
    for name in notes:
        n = int(step * RATE)
        if name is None:
            parts.append(np.zeros(n))
            continue
        tone = pulse(hz(name), n, duty=duty, vib=vib)
        e = expdecay(n, decay_hl) * env(n, attack=0.002, decay=0.001, sustain=1.0, release=0.01)
        parts.append(tone * e)
    return np.concatenate(parts)


def held(name, seconds, duty=0.25, hl=0.25, vib=0.006):
    n = int(seconds * RATE)
    return pulse(hz(name), n, duty=duty, vib=vib) * expdecay(n, hl) * env(n, attack=0.004, decay=0.001, sustain=1, release=0.06)


def overlay(*parts):
    n = max(int(at * RATE) + len(p) for p, at in parts)
    out = np.zeros(n)
    for p, at in parts:
        i = int(at * RATE)
        out[i:i + len(p)] += p
    return out


def effects():
    fx = {}
    n = int(0.035 * RATE)
    fx['move'] = pulse(1318.5, n, duty=0.5) * expdecay(n, 0.008) * env(n, attack=0.001, decay=0.001, sustain=1, release=0.004)
    n = int(0.055 * RATE)
    fx['turn'] = sweep(880, 1760, n, duty=0.25) * expdecay(n, 0.02) * env(n, attack=0.001, decay=0.001, sustain=1, release=0.006)
    n = int(0.085 * RATE)
    thump = sweep(330, 90, n, duty=0.5, curve=0.5) * expdecay(n, 0.025)
    fx['lock'] = (0.8 * thump + 0.25 * noise(n, 1, 0.6) * expdecay(n, 0.01)) * env(n, attack=0.001, decay=0.001, sustain=1, release=0.008)
    n = int(0.13 * RATE)
    whoosh = noise(n, 2, 0.3) * np.linspace(0.2, 1, n) ** 2 * expdecay(n, 0.2)
    m = int(0.07 * RATE)
    fx['drop'] = overlay((0.35 * whoosh[:int(0.06 * RATE)], 0), (0.9 * sweep(400, 80, m, duty=0.5, curve=0.5) * expdecay(m, 0.022), 0.055))
    # Line clears: a rising arpeggio, one note more for each line.
    arps = {1: ['C6', 'E6', 'G6'], 2: ['C6', 'E6', 'G6', 'C7'], 3: ['C6', 'E6', 'G6', 'C7', 'E7']}
    for k, notes in arps.items():
        fx[f'clear{k}'] = overlay((seq(notes, 0.055, duty=0.25, decay_hl=0.05), 0), (0.5 * held(notes[-1], 0.32, hl=0.09), 0.055 * len(notes)))
    # Four lines: a run over two octaves, then a held chord that shimmers.
    run = seq(['C5', 'E5', 'G5', 'C6', 'E6', 'G6', 'C7'], 0.045, duty=0.125, decay_hl=0.05)
    chord = held('C6', 0.85, duty=0.25, hl=0.35) + 0.8 * held('E6', 0.85, duty=0.125, hl=0.35) + 0.7 * held('G6', 0.85, duty=0.25, hl=0.35, vib=0.01)
    fx['quad'] = overlay((run, 0), (0.6 * chord, 0.32))
    # Level up: a rising scale and a two-note chime.
    scale = seq(['A5', 'B5', 'C#6', 'D6', 'E6', 'F#6', 'G#6', 'A6'], 0.05, duty=0.25, decay_hl=0.05)
    fx['level'] = overlay((scale, 0), (0.75 * held('E6', 0.5, hl=0.15), 0.42), (0.75 * held('A6', 0.6, hl=0.2), 0.55))
    # Start: three short notes and a long one, like a starting bell.
    fx['start'] = overlay((seq(['A5', None, 'A5', None, 'A5', None], 0.11, duty=0.5, decay_hl=0.04), 0), (0.9 * held('A6', 0.55, duty=0.5, hl=0.2), 0.66))
    # Game over: a slow chromatic fall, then a low buzz.
    fall = seq(['E5', 'D#5', 'D5', 'C#5', 'C5', 'B4', 'A#4', 'A4'], 0.15, duty=0.5, decay_hl=0.09, vib=0.01)
    low = held('A3', 0.75, duty=0.5, hl=0.4, vib=0.015)
    fx['over'] = overlay((fall, 0), (0.8 * low, 1.25))
    # A new best score: a fanfare.
    fan = seq(['G5', 'G5', 'G5', 'C6'], 0.12, duty=0.25, decay_hl=0.07)
    fx['best'] = overlay((fan, 0), (0.7 * (held('E6', 0.9, hl=0.4) + held('C6', 0.9, duty=0.125, hl=0.4)), 0.48))
    n = int(0.15 * RATE)
    fx['pause'] = seq(['E6', 'B5'], 0.075, duty=0.5, decay_hl=0.03)
    return fx


# ---------------------------------------------------------------------------------------------------- the bar's sound

EQ_DELAY = 441  # ffmpeg's firequalizer delays its output by 10 ms; taken back below


def speaker_eq(x, loop=False):
    """The firmware's equalizer, through ffmpeg as in its scripts/audio.py. A loop is equalized as a loop."""
    entries = '; '.join(f'entry({f},{g})' for f, g in EQ)
    pad = 2 * EQ_DELAY
    n = len(x)
    x = np.concatenate([x[-pad:], x, x[:pad]]) if loop else np.concatenate([np.zeros(pad), x, np.zeros(pad)])
    with tempfile.TemporaryDirectory() as tmp:
        src, dst = os.path.join(tmp, 'in.f32'), os.path.join(tmp, 'out.f32')
        x.astype('<f4').tofile(src)
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(RATE), '-ac', '1', '-i', src,
                        '-af', f"firequalizer=gain_entry='{entries}'", '-f', 'f32le', dst], check=True)
        y = np.fromfile(dst, dtype='<f4').astype(float)
    y = np.pad(y, (0, max(0, len(x) + EQ_DELAY - len(y))))
    return y[pad + EQ_DELAY:pad + EQ_DELAY + n]


def loud_half_db(x):
    w = 2205
    wins = np.array([np.sqrt(np.mean(x[i:i + w] ** 2)) for i in range(0, max(1, len(x) - w), w)])
    if len(wins) == 0:
        return 20 * np.log10(np.sqrt(np.mean(x ** 2)) + 1e-12)
    top = np.sort(wins)[len(wins) // 2:]
    return 20 * np.log10(np.sqrt(np.mean(top ** 2)) + 1e-12)


def level(x, target_db, ceiling=0.94):
    """To the loudness asked (as the loud half of the sound), peaks rounded off below the ceiling."""
    x = x * 10 ** ((target_db - loud_half_db(x)) / 20)
    over = np.abs(x) > 0.7 * ceiling
    if over.any():
        k = 0.7 * ceiling
        x = np.where(over, np.sign(x) * (k + (ceiling - k) * np.tanh((np.abs(x) - k) / (ceiling - k))), x)
    return x


def to_pcm(x):
    return (np.clip(x, -1, 1) * 32767).round().astype('<i2')


def main():
    preview = sys.argv[sys.argv.index('--preview') + 1] if '--preview' in sys.argv else None
    os.makedirs(OUT, exist_ok=True)
    # The music: the whole loop equalized and levelled at once, then cut on the bar lines.
    loops = {}
    for speed, bpm in (('n', 144), ('f', 180)):
        mix, bar = render_music(bpm)
        mix = level(speaker_eq(mix, loop=True), -19.0)
        loops[speed] = mix
        half = bar // 2
        for k in range(16):
            to_pcm(mix[k * half:(k + 1) * half]).tofile(os.path.join(OUT, f'm{speed}{k}.snd'))
        print(f'music {speed}: {bpm} bpm, half bar {half} samples = {half / RATE * 1000:.3f} ms')
    targets = {'move': -16, 'turn': -16, 'lock': -14, 'drop': -14, 'pause': -16}
    fx = effects()
    for name, x in fx.items():
        y = level(speaker_eq(np.concatenate([x, np.zeros(int(0.01 * RATE))])), targets.get(name, -15.5))
        to_pcm(y).tofile(os.path.join(OUT, f'{name}.snd'))
        print(f'{name:7} {len(y) / RATE * 1000:6.0f} ms')
    if preview:
        os.makedirs(preview, exist_ok=True)
        def mp3(x, name):
            raw = os.path.join(preview, name + '.raw')
            to_pcm(x).tofile(raw)
            subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 's16le', '-ar', str(RATE), '-ac', '1', '-i', raw,
                            '-codec:a', 'libmp3lame', '-b:a', '128k', os.path.join(preview, name + '.mp3')], check=True)
            os.remove(raw)
        gap = np.zeros(int(0.35 * RATE))
        mp3(np.concatenate([loops['n'], loops['n'], loops['f'], loops['f']]), 'lateral-music')
        order = ['start', 'move', 'turn', 'lock', 'drop', 'clear1', 'clear2', 'clear3', 'quad', 'level', 'pause', 'best', 'over']
        mp3(np.concatenate(sum([[np.fromfile(os.path.join(OUT, n + '.snd'), dtype='<i2') / 32768, gap] for n in order], [])), 'lateral-effects')
        print('previews in', preview)


if __name__ == '__main__':
    main()
