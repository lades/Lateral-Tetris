# Lateral

**Falling blocks, turned on their side, for the BUSY Bar.** The well lies along the bar's 72x16 front display:
pieces arrive at the right, next to the score, and fall to the left. The wheel moves them across eight lanes,
pressing the wheel turns them, the big START button drops them. With a chiptune Korobeiniki that speeds up when
the stack gets high.

![Lateral in play](docs/play@10x.png)

*The pictures in this README are drawn by the simulator (`tools/render.py`) with the bar's own fonts; the
catalog's screenshots, in `screenshots/`, are captured from a BUSY Bar.*

## Controls

| Control | Title | Game | Pause |
| --- | --- | --- | --- |
| Wheel | Start level (1 to 15) | Move the piece up or down a lane | Volume |
| OK (press the wheel) | Start | Turn the piece clockwise | Resume |
| START, tap | Start | Hard drop | Resume |
| START, hold | | Soft drop, while held | |
| Back | Quit | Pause | Back to the title |

A long Back quits from anywhere (the firmware's own gesture).

## The game

- Eight lanes of 2x2-pixel blocks, 25 rows deep. The seven usual pieces, from a shuffled bag of seven.
- Super Rotation System turns with wall kicks, a ghost piece where the piece will land, half a second to slide or
  turn a piece on the stack (15 times at most).
- 100, 300, 500 or 800 points for 1 to 4 lines, times the level; a four-line clear after another is worth half
  again. Soft drop 1 point a row, hard drop 2. A level every 10 lines; the fall speeds up from 1 s a row to
  near-instant around level 15.
- The ceiling turns red and the music speeds up when the stack is within seven rows of it.
- The best score stays on the bar between games.
- The bar's light flashes once: amber for a new level, cyan for four lines at once, yellow for a new best score,
  red when a game ends without one.
- The wheel in the pause screen sets the bar's own volume, which stays as set after leaving the app. Nothing else
  on the bar is changed.
- If a BUSY session takes the display, the game pauses itself.

| | |
| --- | --- |
| ![Title](docs/title@10x.png) | ![Line clear](docs/clear@10x.png) |
| ![Danger](docs/danger@10x.png) | ![Pause](docs/pause@10x.png) |

## Sound

The music is *Korobeiniki*, the 19th-century Russian folk song falling-block games made famous, in a new
two-voice arrangement for pulse waves: the melody and an octave-jumping bass, at 144 beats a minute, and 180 when
the stack is high. The melody is in the public domain; the arrangement and every effect are original, synthesized
by `tools/sounds.py`.

The BUSY Bar plays one sound at a time. So the music is cut into half bars that the app plays one after another,
and an effect (a line clear, a level up) replaces the half bar it lands on: the music comes back at the next one.
Every cut falls between two notes, where the music is silent anyway. With the music on, the small effects (move,
turn, lock, drop) stay quiet, or they would chop it; *Effects only* plays them all.

Every sound goes through the firmware's own speaker equalizer (the curve in `scripts/audio_eq.txt` of
busybar-firmware) and is levelled against the bar's stock sounds.

## Settings

| Setting | Values |
| --- | --- |
| Sound | Music and effects, effects only, off |
| Ghost piece | On, off |
| Reverse the wheel | Off: clockwise moves the piece down the display |

## Install

From the BUSY Bar Apps catalog, once it is published. Or build it, with Node.js 22 or later:

```sh
npm ci
npx busy-cli build                                                   # dist/com.canett.lateral.tgz
npx busy-cli app install                                             # over USB
npx busy-cli app install --addr <ip> --password <pass>               # over Wi-Fi
```

Then the mode switch on APPS, Lateral, OK. Firmware 1.3.1 or later. `python3 tools/pack.py` makes the same package
without Node.js, and one with the settings in French (`dist/com.canett.lateral-fr.tgz`).

## How it is made

One plain JavaScript file, `src/main.js`, with no dependency: `busy-cli build` packs it as `scripts/main.js`.
The screen is drawn with the bar's `xpmbitmap` elements: the stack is one 50x16 picture, rebuilt only when a piece
locks; the falling piece and its ghost are small pictures that move; the score and level are texts. Only what
changed is sent, one draw at a time.

| Where | What |
| --- | --- |
| `src/` | The app: `main.js`, `appmeta/` (manifest, settings, icons), `sounds/` |
| `locales/fr.json` | The French settings and description |
| `CATALOG.md`, `screenshots/`, `submission/` | The catalog's description and screenshots, the manifest and pull request text |
| `tools/sim.mjs` | A fake BUSY Bar (virtual clock, the firmware's XPM rules, element limits, the bar's measured API speed) and a bot that plays: `npm test` runs 66 checks over three games |
| `tools/capture.mjs` | Screenshots from a BUSY Bar, PNG 72x16 |
| `tools/render.py`, `tools/video.py` | Frames drawn with the bar's own bitmap fonts; a video of a simulated game, with the sound as the bar plays it |
| `tools/sounds.py` | The music and the effects (Python, numpy, ffmpeg) |
| `tools/icons.py`, `tools/pack.py` | The icons; packages without Node.js |

```sh
python3 tools/sounds.py      # src/sounds/*.snd
npm test                     # the simulator's checks
npx busy-cli build           # dist/com.canett.lateral.tgz
```

## Tested

`npm test`: 66 checks in the simulator, on the source and on the minified build alike: three full games by the
bot (up to level 12), a pause during a line clear, a BUSY session taking the display, the sound files against
the app's timings, quitting cleanly.

## License

MIT, see [LICENSE](LICENSE).

An independent project, not affiliated with the maker of the BUSY Bar, nor with The Tetris Company. Tetris is a
trademark of The Tetris Company; Lateral uses neither its name nor its music.
