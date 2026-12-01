// Lateral: falling blocks turned on their side, for the BUSY Bar's 72x16 front display.
//
// The well lies along the bar: pieces arrive at the right, by the HUD, and fall to the left. The wheel moves them
// across the eight lanes, OK (pressing the wheel) turns them, START drops them. The music is cut into one file per
// half bar and the app plays them one after another, because the BUSY Bar plays one sound at a time: an effect
// replaces the half bar it lands on, and the music picks up again at the next one.
//
// Plain JavaScript (ES2020), one file with no imports: `busy-cli build` packs it as scripts/main.js, which the BUSY
// Bar runs from top to bottom.

"use strict";

const APP = "com.canett.lateral";
const API = "http://localhost/api/";

// ---------------------------------------------------------------------------------------------------- geometry

const LANES = 8; // across the bar: 8 lanes of 2 px fill its 16 px
const DEPTH = 25; // along the bar: 25 cells of 2 px, from x = 0 (the floor) to x = 49 (the ceiling)
const WELL_W = DEPTH * 2; // 50 px
const HUD_X = WELL_W + 2; // the HUD takes x = 52 to 71

// ---------------------------------------------------------------------------------------------------- the pieces

// Super Rotation System shapes, as [x, y] in their box, y downwards; types are numbered 1 to 7 in this order.
const TYPES = ["I", "J", "L", "O", "S", "T", "Z"];
const SHAPES = [
  null,
  { n: 4, cells: [[0, 1], [1, 1], [2, 1], [3, 1]] }, // I
  { n: 3, cells: [[0, 0], [0, 1], [1, 1], [2, 1]] }, // J
  { n: 3, cells: [[2, 0], [0, 1], [1, 1], [2, 1]] }, // L
  { n: 2, cells: [[0, 0], [1, 0], [0, 1], [1, 1]] }, // O
  { n: 3, cells: [[1, 0], [2, 0], [0, 1], [1, 1]] }, // S
  { n: 3, cells: [[1, 0], [0, 1], [1, 1], [2, 1]] }, // T
  { n: 3, cells: [[0, 0], [1, 0], [1, 1], [2, 1]] }, // Z
];
const COLORS = [null, "#00E0F0", "#2860FF", "#FF8000", "#FFD000", "#20E040", "#B030FF", "#FF2020"];

/** ROT[type][state]: the four cells after `state` clockwise turns. */
const ROT = SHAPES.map((shape) => {
  if (!shape) return null;
  const states = [shape.cells];
  for (let s = 1; s < 4; s++) states.push(states[s - 1].map(([x, y]) => [shape.n - 1 - y, x]));
  return states;
});

// Wall kicks for a clockwise turn from each state, as [lanes, rows up].
const KICKS = [
  [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
];
const KICKS_I = [
  [[0, 0], [-2, 0], [1, 0], [-2, -1], [1, 2]],
  [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]],
  [[0, 0], [2, 0], [-1, 0], [2, 1], [-1, -2]],
  [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]],
];

// ---------------------------------------------------------------------------------------------------- timing and scoring

const LOCK_MS = 500; // a piece on the stack may still slide or turn for this long
const LOCK_RESETS = 15; // ... and that many times
const SOFT_MS = 35; // a row every 35 ms while START is held
const CLEAR_MS = 320; // full lines flash white this long
const READY_MS = 1300;
const POP_MS = 1100;
const LINE_POINTS = [0, 100, 300, 500, 800];
const DANGER_ROWS = 7; // a stack within this many rows of the ceiling: red ceiling, faster music

/** Milliseconds per row at a level, from the usual curve (1 s at level 1, 64 ms at level 10). */
function gravityMs(lvl) {
  const l = Math.min(lvl, 20) - 1;
  return Math.max(16, 1000 * Math.pow(0.8 - l * 0.007, l));
}

// ---------------------------------------------------------------------------------------------------- sound

// The music in half bars: sounds/m<n|f><0-15>.snd, n at 144 beats a minute, f at 180 when the stack is high.
const CHUNKS = 16;
const CHUNK_MS = { n: 36750 / 44.1, f: 29400 / 44.1 }; // 833.3 and 666.7 ms, to the sample
// Effects and how long each lasts, ms. The small ones play only when the music is off: they would chop it.
const SFX = {
  move: 45, turn: 65, lock: 95, drop: 135, // small
  clear1: 495, clear2: 550, clear3: 605, quad: 1180, level: 1160, start: 1220, over: 2010, best: 1390, pause: 160,
};
const SMALL_SFX = { move: true, turn: true, lock: true, drop: true };
const MUSIC_LEAD_MS = 30; // a half bar is asked for this early: the request's own time, and the 10 ms fade before it

// ---------------------------------------------------------------------------------------------------- the device

function report(err) {
  console.error(`${APP}: ${err && err.message ? err.message : String(err)}`);
}

/** One request to the bar's own API. The answer is read to the end: the firmware keeps it until the app takes it. */
async function api(method, path, body) {
  const init = { method, headers: { "Content-Type": "application/json" } };
  if (body !== undefined) init.body = body;
  const response = await fetch(API + path, init);
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text}`);
  return text;
}

// ---------------------------------------------------------------------------------------------------- XPM pictures

// XPM2 as the firmware reads it: lines separated by exactly one "\n", no blank line, rows exactly as wide as declared.
const XPM_CHARS = ".abcdefgw"; // none, the seven pieces, white
const XPM_COLORS = `. c none\n${COLORS.slice(1).map((c, i) => `${XPM_CHARS[i + 1]} c ${c}`).join("\n")}\nw c #FFFFFF`;
const PAIRS = XPM_CHARS.split("").map((ch) => ch + ch);

/** The well: the stack in 50x16 px, with the rows in `flash` drawn white. */
function wellXpm(board, flash) {
  const lines = [`! XPM2\n${WELL_W} ${LANES * 2} ${XPM_CHARS.length} 1\n${XPM_COLORS}`];
  const parts = new Array(DEPTH);
  for (let c = 0; c < LANES; c++) {
    for (let r = 0; r < DEPTH; r++) parts[r] = flash && flash.indexOf(r) >= 0 && board[r][c] ? "ww" : PAIRS[board[r][c]];
    const row = parts.join("");
    lines.push(row, row);
  }
  return lines.join("\n");
}

/** A piece in one state as it shows on the bar, cropped to its cells: { data, dx, dy, w, h } (dx, dy from the box). */
const pieceCache = {};
function pieceXpm(type, state) {
  const key = type * 4 + state;
  if (pieceCache[key]) return pieceCache[key];
  const cells = ROT[type][state];
  let minX = 9, maxX = -1, minY = 9, maxY = -1;
  for (const [x, y] of cells) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  // Box rows go along the bar (y downwards = to the left), box columns across it.
  const w = (maxY - minY + 1) * 2;
  const h = (maxX - minX + 1) * 2;
  const rows = [];
  for (let py = 0; py < h; py++) {
    let row = "";
    for (let px = 0; px < w; px++) {
      const x = minX + (py >> 1);
      const y = maxY - (px >> 1);
      row += cells.some((cell) => cell[0] === x && cell[1] === y) ? "a" : ".";
    }
    rows.push(row);
  }
  const data = `! XPM2\n${w} ${h} 2 1\n. c none\na c ${COLORS[type]}\n${rows.join("\n")}`;
  return (pieceCache[key] = { data, minX, maxY, w, h });
}

/** The title's picture: a small sideways stack. */
const LOGO = (() => {
  const art = [
    // 16 px tall, 18 wide: each letter is a 2x2 cell (I, J, L, O, S, T, Z), "." is empty
    "IIIIOO.",
    "JJJOO..",
    "JTTTL..",
    "TTSSL..",
    "ZZSSLL.",
    "ZZZ....",
    "LLLT...",
    "LTTTI..",
  ];
  const ch = (k) => (k === "." ? "." : XPM_CHARS[TYPES.indexOf(k) + 1]);
  const rows = [];
  for (const line of art) {
    let row = "";
    for (const k of line) row += ch(k) + ch(k);
    rows.push(row, row);
  }
  return `! XPM2\n${art[0].length * 2} 16 ${XPM_CHARS.length} 1\n${XPM_COLORS}\n${rows.join("\n")}`;
})();

/** The volume gauge of the pause screen: ten bars of 1 px, a gap between them, rising from 1 to 5 px. */
function volumeXpm(volume) {
  const lit = Math.round(volume / 10);
  const rows = [];
  for (let y = 0; y < 5; y++) {
    let row = "";
    for (let i = 0; i < 10; i++) {
      const tall = 5 - y <= 1 + Math.floor(i / 2.5);
      row += (tall ? (i < lit ? "a" : "b") : ".") + (i < 9 ? "." : "");
    }
    rows.push(row);
  }
  return `! XPM2\n19 5 3 1\n. c none\na c #FFFFFF\nb c #383838\n${rows.join("\n")}`;
}

// ---------------------------------------------------------------------------------------------------- elements

const WHITE = "#FFFFFFFF";
const GRAY = "#8890A0FF";
const AMBER = "#FFB020FF";
const CYAN = "#20E0F0FF";
const RED = "#FF3030FF";

function text(id, value, font, color, x, y, align, z) {
  return { id, type: "text", text: value, font, color, x, y, align: align || "top_left", z_index: z || 6 };
}

function xpm(id, data, x, y, z, opacity) {
  const e = { id, type: "xpmbitmap", data, x, y, align: "top_left", z_index: z };
  if (opacity !== undefined && opacity !== 100) e.opacity = opacity;
  return e;
}

/** A score in five characters at most: 12345, then 123K. */
function shortNumber(n) {
  return n < 100000 ? String(n) : `${Math.floor(n / 1000)}K`;
}

// ---------------------------------------------------------------------------------------------------- the app

function main() {
  // Settings, read once at the start: the settings page offers to restart the app after saving.
  const opts = { sound: "music", ghost: true, reverse: false, level: 1 };
  let stopped = false;
  let unbind = null;

  // --- the game
  let phase = "loading"; // loading, title, ready, play, clear, pause, over
  let board = [];
  let queue = [];
  let cur = null; // { t, s, c, r }: type, state, lane of the box's left column, row of its top row
  let score = 0, lines = 0, level = 1, startLevel = 1, backToBack = false;
  let nextFall = 0, lockAt = 0, lockResets = 0, lowest = DEPTH;
  let softDrop = false, startLong = false, startArmed = false;
  let boardVersion = 0; // goes up whenever the stack changes, so the well is rebuilt only then
  let flash = null, clearEnd = 0, readyEnd = 0, overAt = 0;
  let pausedFrom = null, pausedAt = 0; // the phase a pause interrupted (play, clear or ready), and when
  let pop = null; // { text, color, until }
  let danger = false;
  let best = { score: 0, lines: 0, level: 1 };
  let newBest = false;
  let volume = 50;
  let blink = false;

  // --- timers: clearing one that was never set makes the firmware log a warning
  let gameTimer, musicTimer, blinkTimer, retryTimer;
  const cancel = (t) => { if (t !== undefined) clearTimeout(t); return undefined; };

  // ------------------------------------------------------------------------------------------------ storage

  function loadBest() {
    try {
      const saved = JSON.parse(localStorage.getItem("best") || "null");
      if (saved && typeof saved.score === "number") best = saved;
      const lvl = Number(localStorage.getItem("level"));
      if (lvl >= 1 && lvl <= 15) startLevel = lvl;
    } catch (err) {
      // nothing kept yet
    }
  }

  function save(key, value) {
    try {
      localStorage.setItem(key, typeof value === "string" ? value : JSON.stringify(value));
    } catch (err) {
      report(err);
    }
  }

  // ------------------------------------------------------------------------------------------------ sound

  let musicOn = false, musicChunk = 0, musicAt = 0, sfxUntil = 0;

  function play(path) {
    api("POST", "audio/play", JSON.stringify({ application_name: APP, path })).catch(report);
  }

  function silence() {
    api("DELETE", "audio/play").catch(() => {}); // 410 when nothing plays
  }

  function sfx(name) {
    if (opts.sound === "off" || stopped) return;
    if (SMALL_SFX[name] && opts.sound === "music") return;
    sfxUntil = Date.now() + SFX[name];
    play(`sounds/${name}.snd`);
  }

  function musicStart(from) {
    musicTimer = cancel(musicTimer);
    musicOn = opts.sound === "music";
    if (!musicOn) return;
    // From the start of a bar; an effect playing (the start jingle) is let finish first.
    musicChunk = (from - (from % 2)) % CHUNKS;
    musicAt = Math.max(Date.now() + 40, sfxUntil);
    queueChunk();
  }

  function musicStop() {
    musicOn = false;
    musicTimer = cancel(musicTimer);
  }

  function queueChunk() {
    musicTimer = setTimeout(playChunk, Math.max(0, musicAt - Date.now() - MUSIC_LEAD_MS));
  }

  function playChunk() {
    musicTimer = undefined;
    if (!musicOn || stopped) return;
    const now = Date.now();
    // Far behind (the bar was busy): start again from now rather than rushing through half bars.
    if (now - musicAt > 250) musicAt = now;
    const speed = danger ? "f" : "n";
    // An effect still sounding keeps this half bar: the music goes on silently under it.
    if (now >= sfxUntil - 60) play(`sounds/m${speed}${musicChunk}.snd`);
    musicAt += CHUNK_MS[speed];
    musicChunk = (musicChunk + 1) % CHUNKS;
    queueChunk();
  }

  // ------------------------------------------------------------------------------------------------ the board

  function fits(t, s, c, r) {
    const cells = ROT[t][s];
    for (let i = 0; i < 4; i++) {
      const lane = c + cells[i][0];
      const row = r - cells[i][1];
      if (lane < 0 || lane >= LANES || row < 0 || row >= DEPTH) return false;
      if (board[row][lane]) return false;
    }
    return true;
  }

  function emptyRow() {
    const row = new Array(LANES);
    for (let i = 0; i < LANES; i++) row[i] = 0;
    return row;
  }

  /** Seven pieces in a shuffled bag, then the next seven: never a long wait for the I. */
  function refill() {
    while (queue.length < 7) {
      const bag = [1, 2, 3, 4, 5, 6, 7];
      for (let i = bag.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const k = bag[i]; bag[i] = bag[j]; bag[j] = k;
      }
      queue = queue.concat(bag);
    }
  }

  function stackHeight() {
    for (let r = DEPTH - 1; r >= 0; r--) {
      for (let c = 0; c < LANES; c++) if (board[r][c]) return r + 1;
    }
    return 0;
  }

  function checkDanger() {
    danger = stackHeight() > DEPTH - DANGER_ROWS;
  }

  /** Where the piece would land; kept until the piece or the stack changes (it is asked for at every draw). */
  let ghostKey = "", ghostAt = 0;
  function ghostRow() {
    const key = `${cur.t}${cur.s},${cur.c},${cur.r},${boardVersion}`;
    if (key !== ghostKey) {
      let r = cur.r;
      while (fits(cur.t, cur.s, cur.c, r - 1)) r--;
      ghostKey = key;
      ghostAt = r;
    }
    return ghostAt;
  }

  // ------------------------------------------------------------------------------------------------ the game

  function newGame() {
    board = [];
    for (let r = 0; r < DEPTH; r++) board.push(emptyRow());
    boardVersion++;
    queue = [];
    refill();
    cur = null;
    score = 0; lines = 0; level = startLevel; backToBack = false;
    flash = null; pop = null; danger = false; newBest = false;
    softDrop = false; startLong = false;
    phase = "ready";
    readyEnd = Date.now() + READY_MS;
    musicStop();
    sfx("start");
    schedule();
  }

  function spawn() {
    const t = queue.shift();
    refill();
    cur = { t, s: 0, c: t === 4 ? 3 : 2, r: DEPTH - 1 + (t === 1 ? 1 : 0) };
    lockAt = 0; lockResets = 0; lowest = cur.r;
    nextFall = Date.now() + gravityMs(level);
    if (!fits(cur.t, cur.s, cur.c, cur.r)) gameOver();
  }

  /** After a move or a turn: a piece resting on the stack gets its lock delay again, a limited number of times. */
  function moved() {
    if (!fits(cur.t, cur.s, cur.c, cur.r - 1)) {
      if (lockResets < LOCK_RESETS) {
        lockAt = Date.now() + LOCK_MS;
        lockResets++;
      }
    } else {
      lockAt = 0;
    }
  }

  function shift(dir) {
    if (fits(cur.t, cur.s, cur.c + dir, cur.r)) {
      cur.c += dir;
      moved();
      sfx("move");
      return true;
    }
    return false;
  }

  function turn() {
    if (cur.t === 4) return; // the O turns in place
    const next = (cur.s + 1) % 4;
    const kicks = (cur.t === 1 ? KICKS_I : KICKS)[cur.s];
    for (let i = 0; i < kicks.length; i++) {
      const c = cur.c + kicks[i][0];
      const r = cur.r + kicks[i][1];
      if (fits(cur.t, next, c, r)) {
        cur.s = next; cur.c = c; cur.r = r;
        moved();
        sfx("turn");
        return;
      }
    }
  }

  function hardDrop() {
    let rows = 0;
    while (fits(cur.t, cur.s, cur.c, cur.r - 1)) { cur.r--; rows++; }
    score += 2 * rows;
    lock("drop");
  }

  /** Gravity, soft drop and the lock delay, up to `now`. */
  function fall(now) {
    const every = softDrop ? Math.min(SOFT_MS, gravityMs(level)) : gravityMs(level);
    let guard = 0;
    while (now >= nextFall && guard++ < DEPTH) {
      if (!fits(cur.t, cur.s, cur.c, cur.r - 1)) break;
      cur.r--;
      if (softDrop) score += 1;
      nextFall += every;
      if (cur.r < lowest) { lowest = cur.r; lockResets = 0; }
    }
    if (nextFall <= now) nextFall = now + every; // never a deadline in the past: the timer would spin
    if (fits(cur.t, cur.s, cur.c, cur.r - 1)) {
      lockAt = 0;
    } else {
      if (!lockAt) lockAt = now + LOCK_MS;
      if (now >= lockAt) lock("lock");
    }
  }

  function lock(sound) {
    const cells = ROT[cur.t][cur.s];
    for (let i = 0; i < 4; i++) board[cur.r - cells[i][1]][cur.c + cells[i][0]] = cur.t;
    boardVersion++;
    cur = null;
    const full = [];
    for (let r = 0; r < DEPTH; r++) if (board[r].indexOf(0) < 0) full.push(r);
    if (full.length === 0) {
      sfx(sound);
      checkDanger();
      spawn();
      return;
    }
    // Points at the level the lines were made on; four lines after four lines are worth half again.
    const n = full.length;
    let points = LINE_POINTS[n] * level;
    if (n === 4 && backToBack) points = Math.floor(points * 1.5);
    backToBack = n === 4;
    score += points;
    lines += n;
    const before = level;
    level = Math.max(level, startLevel + Math.floor(lines / 10));
    flash = full;
    clearEnd = Date.now() + CLEAR_MS;
    phase = "clear";
    if (level > before) {
      pop = { text: `LEVEL ${level}`, color: AMBER, until: Date.now() + POP_MS };
      sfx("level");
      led("#FFB020FF");
    } else if (n === 4) {
      pop = { text: "4 LINES!", color: CYAN, until: Date.now() + POP_MS };
      sfx("quad");
      led("#20E0F0FF");
    } else {
      pop = { text: `+${points}`, color: WHITE, until: Date.now() + POP_MS };
      sfx(`clear${n}`);
    }
  }

  function endClear() {
    const kept = board.filter((row, r) => flash.indexOf(r) < 0);
    while (kept.length < DEPTH) kept.push(emptyRow());
    board = kept;
    boardVersion++;
    flash = null;
    phase = "play";
    checkDanger();
    spawn();
  }

  function gameOver() {
    phase = "over";
    overAt = Date.now();
    softDrop = false;
    musicStop();
    if (score > best.score) {
      best = { score, lines, level };
      newBest = score > 0;
      save("best", best);
    }
    if (newBest) {
      sfx("best");
      led("#FFD000FF");
    } else {
      sfx("over");
      led("#FF3030FF");
    }
  }

  function pause(quiet) {
    pausedFrom = phase;
    pausedAt = Date.now();
    phase = "pause";
    softDrop = false;
    musicStop();
    if (quiet || opts.sound === "off") silence();
    else sfx("pause"); // replaces the half bar that plays
    api("GET", "audio/volume")
      .then((t) => {
        const v = JSON.parse(t).volume;
        if (typeof v === "number") { volume = Math.round(v); render(); }
      })
      .catch(report);
  }

  function resume() {
    const now = Date.now();
    // A flash or READY goes on for what was left of it.
    phase = pausedFrom || "play";
    if (phase === "clear") clearEnd += now - pausedAt;
    if (phase === "ready") readyEnd += now - pausedAt;
    nextFall = now + gravityMs(level);
    if (lockAt) lockAt = now + LOCK_MS;
    if (phase !== "ready") musicStart(musicChunk);
  }

  function toTitle() {
    phase = "title";
    cur = null; flash = null; pop = null;
    musicStop();
    silence();
  }

  // ------------------------------------------------------------------------------------------------ the clock

  /** The one game timer: it wakes for the next fall, the end of a lock delay, a flash or a message. */
  function schedule() {
    gameTimer = cancel(gameTimer);
    if (stopped) return;
    const now = Date.now();
    const at = [];
    if (phase === "play" && cur) {
      at.push(nextFall);
      if (lockAt) at.push(lockAt);
    }
    if (phase === "clear") at.push(clearEnd);
    if (phase === "ready") at.push(readyEnd);
    if (phase === "over" && now < overAt + 900) at.push(overAt + 900);
    if (pop) at.push(pop.until);
    if (at.length === 0) return;
    gameTimer = setTimeout(wake, Math.max(4, Math.min.apply(null, at) - now));
  }

  function wake() {
    gameTimer = undefined;
    if (stopped) return;
    const now = Date.now();
    if (pop && now >= pop.until) pop = null;
    if (phase === "ready" && now >= readyEnd) {
      phase = "play";
      spawn();
      musicStart(0);
    }
    if (phase === "clear" && now >= clearEnd) endClear();
    if (phase === "play" && cur) fall(now);
    schedule();
    render();
  }

  // ------------------------------------------------------------------------------------------------ the screen

  const shown = {}; // element id -> what was sent
  let drawing = false, dirty = false, ledColor = null, failures = 0, wipe = false;
  let wellKey = "", wellElement = null;

  function led(color) {
    ledColor = color;
  }

  /** Everything the front display should show now. */
  function compose() {
    const out = [];
    if (phase === "loading") return out;
    if (phase === "title") {
      out.push(xpm("logo", LOGO, 0, 0, 1));
      out.push(text("b1", "LATERAL", "bold", WHITE, 18, -1));
      const showBest = blink && best.score > 0;
      out.push(text("b2", showBest ? `BEST ${best.score}` : `LV ${startLevel}`, "tiny", showBest ? AMBER : GRAY, 18, 9));
      out.push(text("b3", blink ? " " : "START", "tiny", WHITE, 71, 9, "top_right"));
      return out;
    }
    const hidden = phase === "pause";
    if (!hidden) {
      // The well is the largest element: it is built again only when the stack changes.
      const key = `${phase === "over" ? "o" : "p"}${boardVersion}${flash ? "f" : ""}`;
      if (key !== wellKey) {
        wellKey = key;
        wellElement = xpm("well", wellXpm(board, flash), 0, 0, 1, phase === "over" ? 18 : 100);
      }
      out.push(wellElement);
    }
    out.push({ id: "ceil", type: "rectangle", x: WELL_W, y: 0, width: 1, height: 16, fill: "solid", fill_colors: [danger ? "#C01818FF" : "#283040FF"], border_width: 0, z_index: 2 });
    if (cur && (phase === "play")) {
      const p = pieceXpm(cur.t, cur.s);
      const y = 2 * (cur.c + p.minX);
      if (opts.ghost) {
        const g = ghostRow();
        if (g !== cur.r) out.push(xpm("ghost", p.data, 2 * (g - p.maxY), y, 3, 30));
      }
      out.push(xpm("piece", p.data, 2 * (cur.r - p.maxY), y, 4));
    }
    if (queue.length && phase !== "pause") {
      const p = pieceXpm(queue[0], 0);
      out.push(xpm("next", p.data, HUD_X + 1 + ((4 - p.w) >> 1), 7 + ((8 - p.h) >> 1), 4));
    }
    out.push(text("score", shortNumber(score), "small", WHITE, 72, -2, "top_right"));
    out.push(text("level", `L${level}`, "small", danger ? RED : AMBER, 72, 9, "top_right"));
    // Under the falling piece, over the stack: the piece is never hidden by it.
    if (pop && phase !== "pause" && phase !== "over") out.push(text("pop", pop.text, "tiny", pop.color, WELL_W - 1, 11, "top_right", 2));
    if (phase === "ready") out.push(text("b1", "READY", "small", WHITE, 13, 2, "top_left", 7));
    if (phase === "pause") {
      out.push(text("b1", "PAUSE", "small", WHITE, 2, -1, "top_left", 7));
      out.push(text("b2", "BACK: QUIT", "tiny", GRAY, 2, 9, "top_left", 7));
      out.push(xpm("vol", volumeXpm(volume), 30, 1, 7));
    }
    if (phase === "over") {
      out.push(text("b1", "GAME OVER", "small", WHITE, 4, -1, "top_left", 7));
      out.push(text("b2", newBest ? "NEW BEST!" : `BEST ${shortNumber(best.score)}`, "tiny", newBest ? AMBER : GRAY, 4, 9, "top_left", 7));
    }
    return out;
  }

  /** Sends what changed since the last draw, one draw at a time: a request made meanwhile is folded into the next. */
  function render() {
    dirty = true;
    if (!drawing && !stopped) flush().catch(report);
  }

  async function flush() {
    drawing = true;
    while (dirty && !stopped) {
      dirty = false;
      if (wipe) {
        wipe = false;
        await api("DELETE", "display/draw", JSON.stringify({ application_name: APP })).catch(() => {});
      }
      const elements = compose();
      const present = {};
      const changed = [];
      for (const e of elements) {
        const json = e === wellElement && shown.well && shown.well.ref === e ? null : JSON.stringify(e);
        present[e.id] = true;
        if (json !== null && (!shown[e.id] || shown[e.id].json !== json)) changed.push({ e, json });
      }
      const gone = Object.keys(shown).filter((id) => !present[id]);
      const color = ledColor;
      ledColor = null;
      try {
        if (gone.length) {
          await api("DELETE", "display/draw", JSON.stringify({ application_name: APP, element_ids: gone }));
          for (const id of gone) delete shown[id];
        }
        if (changed.length || color) {
          if (changed.length === 0) changed.push({ e: elements[0], json: JSON.stringify(elements[0]) });
          const head = `{"application_name":"${APP}","priority":50,${color ? `"led_notification_color":"${color}",` : ""}"elements":[`;
          await api("POST", "display/draw", head + changed.map((x) => x.json).join(",") + "]}");
          for (const x of changed) shown[x.e.id] = { json: x.json, ref: x.e };
        }
        failures = 0;
      } catch (err) {
        if (failures++ === 0) report(err);
        for (const id of Object.keys(shown)) delete shown[id];
        if (/ 409 /.test(String(err && err.message))) {
          // Something with a higher priority has the display (a BUSY session): the game waits for its player, and
          // the screen is tried again every 2 s until it is ours again.
          if (phase === "play" || phase === "clear" || phase === "ready") {
            pause(true);
            schedule();
          }
          retryTimer = cancel(retryTimer);
          retryTimer = setTimeout(() => { retryTimer = undefined; render(); }, 2000);
          dirty = false;
        } else if (failures <= 3) {
          // Firmware 1.3.1 refuses a delete naming an id it no longer has (a short Back clears the app's screen
          // there): start again from an empty screen.
          await api("DELETE", "display/draw", JSON.stringify({ application_name: APP })).catch(() => {});
          dirty = true;
        }
      }
    }
    drawing = false;
  }

  /**
   * After a short Back: firmware 1.3.1 clears the app's screen then, later firmware does not. Either way the next
   * draw clears what is left and sends everything again.
   */
  function forget() {
    for (const id of Object.keys(shown)) delete shown[id];
    wipe = true;
  }

  // ------------------------------------------------------------------------------------------------ the title's blink

  function blinkLoop() {
    blinkTimer = undefined;
    if (stopped) return;
    if (phase === "title") {
      blink = !blink;
      render();
    }
    blinkTimer = setTimeout(blinkLoop, blink ? 1600 : 1100);
  }

  // ------------------------------------------------------------------------------------------------ the controls

  function quit() {
    stopped = true;
    gameTimer = cancel(gameTimer);
    blinkTimer = cancel(blinkTimer);
    retryTimer = cancel(retryTimer);
    musicStop();
    silence();
    api("DELETE", "display/draw", JSON.stringify({ application_name: APP })).catch(() => {});
    // Not detached from inside the handler itself: that would stop the app while the handler still runs.
    setTimeout(() => { if (unbind) unbind(); }, 0);
  }

  function setVolume(delta) {
    volume = Math.max(0, Math.min(100, volume + delta * 10));
    api("POST", `audio/volume?volume=${volume}&silent=1`).catch(report);
    if (opts.sound !== "off") play("sounds/turn.snd"); // heard at the new volume, music or not
  }

  function onInput(event) {
    if (stopped || phase === "loading") return;
    const key = event.key;
    const action = event.action;
    if (key === "back") {
      if (action !== "short") return;
      forget();
      if (phase === "title") return quit();
      if (phase === "play" || phase === "clear" || phase === "ready") pause();
      else toTitle();
    } else if (key === "encoder") {
      const dir = event.delta > 0 ? 1 : -1;
      if (phase === "play" && cur) shift(opts.reverse ? -dir : dir);
      else if (phase === "title") {
        startLevel = Math.max(1, Math.min(15, startLevel + dir));
        blink = false;
      } else if (phase === "pause") setVolume(dir);
      else return;
    } else if (key === "ok") {
      if (phase === "play" && cur) {
        if (action === "press") turn();
        else return;
      } else if (action === "short") {
        if (!startOrResume()) return;
      } else return;
    } else if (key === "start") {
      // Tap: hard drop. Hold: soft drop. Only a press made during play counts, not one left over from READY.
      if (action === "press") {
        startArmed = phase === "play" && cur !== null;
        startLong = false;
        return;
      }
      if (phase === "play" && cur) {
        if (action === "long" && startArmed) { softDrop = true; startLong = true; nextFall = Math.min(nextFall, Date.now() + SOFT_MS); }
        else if (action === "release") { softDrop = false; }
        else if (action === "short" && startArmed && !startLong) { startArmed = false; hardDrop(); }
        else return;
      } else if (action === "release") {
        softDrop = false;
        return;
      } else if (action === "short") {
        if (!startOrResume()) return;
      } else return;
    } else return;
    schedule();
    render();
  }

  function startOrResume() {
    if (phase === "title") {
      save("level", String(startLevel));
      newGame();
    } else if (phase === "pause") resume();
    else if (phase === "over" && Date.now() > overAt + 900) newGame();
    else return false;
    return true;
  }

  // ------------------------------------------------------------------------------------------------ start

  unbind = listen("input", (event) => {
    try {
      onInput(event);
    } catch (err) {
      report(err);
    }
  });

  (async () => {
    try {
      const doc = JSON.parse(await api("GET", `apps/settings?app_id=${APP}`));
      const v = (doc && doc.values) || {};
      if (v.sound === "music" || v.sound === "effects" || v.sound === "off") opts.sound = v.sound;
      if (typeof v.ghost === "boolean") opts.ghost = v.ghost;
      if (typeof v.reverse === "boolean") opts.reverse = v.reverse;
    } catch (err) {
      console.error(`${APP}: settings unavailable, using the defaults: ${err && err.message ? err.message : err}`);
    }
    loadBest();
    await api("DELETE", "display/draw", JSON.stringify({ application_name: APP })).catch(() => {});
    phase = "title";
    render();
    blinkTimer = setTimeout(blinkLoop, 1100);
  })().catch(report);
}

main();
