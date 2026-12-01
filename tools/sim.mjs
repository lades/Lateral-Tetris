// A fake BUSY Bar for Lateral: a virtual clock, the bar's API as the app uses it (draw, audio, settings, volume),
// checks modelled on the firmware's (XPM2 parsing, element types, sizes, element count), and a bot that plays.
//
//   node tools/sim.mjs [--games N] [--seed S] [--frames out.json] [--sound effects|music|off] [--quiet]
//
// The app's time on the bar is modelled from the emulator's measurements of a BUSY Bar on firmware 1.3.1: a
// request to the bar's own API answers in 25.6 ms + 0.0089 ms per byte of its body.

import { readFileSync, existsSync, writeFileSync, writeSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const APP_DIR = join(ROOT, "src");
const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const GAMES = Number(arg("--games", 3));
const FRAMES = arg("--frames", null);
const SOUND = arg("--sound", "music");
const QUIET = args.includes("--quiet");
let seed = Number(arg("--seed", 7));
const random = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x80000000;
};

// ---------------------------------------------------------------------------------------------------- the clock

let now = 1_800_000_000_000;
let timerSeq = 0;
const timers = new Map();
function setTimeoutV(fn, ms) {
  const id = ++timerSeq;
  timers.set(id, { at: now + Math.max(0, ms || 0), fn, id });
  return id;
}
function clearTimeoutV(id) {
  if (!timers.has(id)) problems.push(`clearTimeout of a timer that is not pending (${id})`);
  timers.delete(id);
}
const microtasks = () => new Promise((r) => setImmediate(r));
let events = 0;
const realStart = Date.now();
async function runUntil(t) {
  for (;;) {
    if (++events % 20000 === 0 && process.env.TRACE) writeSync(2, `events ${events} virtual ${((now - 1_800_000_000_000) / 1000).toFixed(1)} s, timers ${[...timers.values()].map((x) => x.fn.name + "@" + (x.at - now)).join(" ")}\n`);
    await microtasks();
    let next = null;
    for (const tm of timers.values()) if (!next || tm.at < next.at || (tm.at === next.at && tm.id < next.id)) next = tm;
    if (!next || next.at > t) break;
    timers.delete(next.id);
    now = Math.max(now, next.at);
    try {
      next.fn();
    } catch (err) {
      problems.push(`timer threw: ${err.stack}`);
    }
  }
  now = Math.max(now, t);
  await microtasks();
}

// ---------------------------------------------------------------------------------------------------- the bar

const problems = [];
let busySession = false; // a BUSY session has the display: the bar refuses the app's draws with 409
const canvas = new Map(); // id -> element
const log = { draws: 0, drawBytes: 0, deletes: 0, sounds: [], maxElements: 0, apiMs: 0, requests: 0 };
let volume = 60;
const storage = new Map();
const manifest = JSON.parse(readFileSync(join(APP_DIR, "appmeta/manifest.json"), "utf8"));

function checkXpm(data, where) {
  const lines = data.split("\n");
  if (lines[0].trim().split(/\s+/).join(" ") !== "! XPM2") return problems.push(`${where}: no XPM2 signature`);
  const [w, h, n, cpp] = lines[1].trim().split(/\s+/).map(Number);
  if (!(w >= 1 && h >= 1 && w <= 72 && h <= 16)) problems.push(`${where}: size ${w}x${h} beyond 72x16`);
  if (n > 32 || cpp > 4) problems.push(`${where}: ${n} colors, ${cpp} chars per pixel`);
  const keys = new Map();
  for (let i = 0; i < n; i++) {
    const line = lines[2 + i];
    if (line === undefined) return problems.push(`${where}: missing color ${i}`);
    const key = line.slice(0, cpp);
    const [visual, value] = line.slice(cpp).trim().split(/\s+/);
    if (!["c", "g", "g4", "m", "s"].includes(visual) || !(value === "none" || /^#([0-9a-fA-F]{3}){1,4}$/.test(value))) problems.push(`${where}: color line ${JSON.stringify(line)}`);
    keys.set(key, value);
  }
  const rows = lines.slice(2 + n);
  if (rows.length !== h && !(rows.length === h + 1 && rows[h] === "")) problems.push(`${where}: ${rows.length} rows for ${h}`);
  rows.slice(0, h).forEach((row, y) => {
    if (row.length !== w * cpp) problems.push(`${where}: row ${y} is ${row.length} chars for ${w * cpp}`);
    for (let x = 0; x < row.length; x += cpp) if (!keys.has(row.slice(x, x + cpp))) problems.push(`${where}: unknown key at ${x},${y}`);
  });
  return { w, h, keys, rows: rows.slice(0, h) };
}

const COLOR8 = /^#[0-9A-Fa-f]{8}$/;
function checkElement(e) {
  const where = `element ${e.id}`;
  if (typeof e.id !== "string" || !e.id) problems.push("element without id");
  const old = canvas.get(e.id);
  if (old && old.type !== e.type) problems.push(`${where}: type changed from ${old.type} to ${e.type}`);
  if (!Number.isInteger(e.x ?? 0) || !Number.isInteger(e.y ?? 0)) problems.push(`${where}: x, y not integers`);
  if (e.type === "text") {
    if (!/^[\x20-\x7E]+$/.test(e.text)) problems.push(`${where}: text ${JSON.stringify(e.text)} not printable ASCII`);
    if (!["tiny", "small", "normal", "condensed", "bold", "large", "extra_large", "global", "superscript"].includes(e.font)) problems.push(`${where}: font ${e.font}`);
    if (e.color && !COLOR8.test(e.color)) problems.push(`${where}: color ${e.color}`);
  } else if (e.type === "xpmbitmap") {
    checkXpm(e.data, where);
    if (e.opacity !== undefined && !(e.opacity >= 0 && e.opacity <= 100)) problems.push(`${where}: opacity`);
  } else if (e.type === "rectangle") {
    if (!(e.width >= 1 && e.height >= 1)) problems.push(`${where}: size`);
    for (const c of e.fill_colors || []) if (!COLOR8.test(c)) problems.push(`${where}: fill color ${c}`);
  } else {
    problems.push(`${where}: unexpected type ${e.type}`);
  }
  const aligns = ["top_left", "top_mid", "top_right", "mid_left", "center", "mid_right", "bottom_left", "bottom_mid", "bottom_right"];
  if (e.align && !aligns.includes(e.align)) problems.push(`${where}: align ${e.align}`);
}

function respond(status, body) {
  const text = typeof body === "string" ? body : JSON.stringify(body ?? { result: "OK" });
  return { ok: status >= 200 && status < 300, status, text: async () => text, json: async () => JSON.parse(text) };
}

function handle(method, url, body) {
  const u = new URL(url);
  if (u.hostname !== "localhost") return respond(599, { error: "network" });
  const path = u.pathname.replace(/^\/api\//, "");
  if (method === "POST" && path === "display/draw" && busySession) {
    return respond(409, { error: "Not drawn due to low priority" });
  }
  if (method === "POST" && path === "display/draw") {
    let doc;
    try {
      doc = JSON.parse(body);
    } catch {
      problems.push("draw body is not JSON");
      return respond(400, { error: "bad json" });
    }
    if (doc.application_name !== manifest.id) problems.push("draw with another application_name");
    if (!Array.isArray(doc.elements) || doc.elements.length === 0) {
      problems.push("draw without elements");
      return respond(400, { error: "Elements array is empty" });
    }
    for (const e of doc.elements) {
      checkElement(e);
      canvas.set(e.id, e);
    }
    if (canvas.size > 100) problems.push(`more than 100 elements (${canvas.size})`);
    log.maxElements = Math.max(log.maxElements, canvas.size);
    log.draws++;
    log.drawBytes += body.length;
    if (doc.led_notification_color) log.leds = (log.leds || 0) + 1;
    return respond(200);
  }
  if (method === "DELETE" && path === "display/draw") {
    const doc = body ? JSON.parse(body) : {};
    log.deletes++;
    if (doc.element_ids) {
      for (const id of doc.element_ids) {
        if (!canvas.has(id)) problems.push(`delete of an element that is not there: ${id} (firmware 1.3.1 refuses the whole request)`);
        canvas.delete(id);
      }
    } else canvas.clear();
    return respond(200);
  }
  if (method === "POST" && path === "audio/play") {
    const doc = JSON.parse(body);
    if (!existsSync(join(APP_DIR, doc.path))) problems.push(`sound ${doc.path} is not in the package`);
    log.sounds.push({ t: now, path: doc.path });
    return respond(200);
  }
  if (method === "DELETE" && path === "audio/play") {
    log.sounds.push({ t: now, path: "(stop)" });
    return respond(200);
  }
  if (method === "GET" && path === "apps/settings") {
    if (u.searchParams.get("app_id") !== manifest.id) return respond(403, { error: "app_id" });
    return respond(200, { version: 1, values: { sound: SOUND, ghost: true, reverse: false } });
  }
  if (path === "audio/volume") {
    if (method === "POST") volume = Number(u.searchParams.get("volume"));
    return respond(200, { volume });
  }
  problems.push(`unexpected request ${method} ${path}`);
  return respond(404, { error: "not found" });
}

function fetchV(url, init = {}) {
  const method = init.method || "GET";
  const body = init.body;
  const cost = 25.6 + 0.0089 * (body ? body.length : 0);
  log.apiMs += cost;
  log.requests++;
  return new Promise((resolveFetch) => {
    setTimeoutV(() => resolveFetch(handle(method, url, body)), cost);
  });
}

// ---------------------------------------------------------------------------------------------------- the app

let inputHandler = null;
const consoleLines = [];
const sandbox = {
  fetch: fetchV,
  setTimeout: setTimeoutV,
  clearTimeout: clearTimeoutV,
  listen: (type, handler) => {
    if (type !== "input") throw new TypeError("only input");
    if (inputHandler) throw new TypeError("already listening");
    inputHandler = handler;
    return () => {
      inputHandler = null;
    };
  },
  localStorage: {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
  },
  console: {
    log: (...a) => consoleLines.push(a.join(" ")),
    error: (...a) => {
      if (process.env.TRACE) writeSync(2, "ERROR " + a.join(" ") + "\n");
      consoleLines.push("ERROR " + a.join(" "));
    },
  },
  Math: Object.create(Math, { random: { value: random } }),
  Date: { now: () => now },
  JSON,
  Promise,
  Object,
  Array,
  String,
  Number,
  Error,
  TypeError,
  Infinity,
  NaN,
};
vm.createContext(sandbox);
vm.runInContext(readFileSync(process.env.MAIN_JS || join(APP_DIR, "main.js"), "utf8"), sandbox, { filename: "main.js" });

// ---------------------------------------------------------------------------------------------------- frames

const frames = [];
function snapshot(label) {
  const elements = [...canvas.values()].map((e) => ({ ...e }));
  frames.push({ t: now, label, elements });
}

// ---------------------------------------------------------------------------------------------------- input

const wait = (ms) => (globalThis.__tick ? globalThis.__tick(now + ms) : runUntil(now + ms));
async function key(k, action, delta) {
  if (!inputHandler) return;
  const e = k === "encoder" ? { key: k, action: delta > 0 ? "clockwise" : "counterclockwise", delta } : { key: k, action };
  inputHandler(e);
  await microtasks();
}
async function tap(k, holdMs = 80) {
  await key(k, "press");
  await wait(holdMs);
  await key(k, "short");
  await key(k, "release");
}

// ---------------------------------------------------------------------------------------------------- reading the screen

// The bot plays from what is on the screen, as a person would: the well's XPM and the piece's position.
const LANES = 8, DEPTH = 25;
function readWell() {
  const well = canvas.get("well");
  const grid = [];
  for (let r = 0; r < DEPTH; r++) grid.push(new Array(LANES).fill(0));
  if (!well) return grid;
  const { rows } = checkXpm(well.data, "well");
  for (let c = 0; c < LANES; c++) for (let r = 0; r < DEPTH; r++) grid[r][c] = rows[c * 2][r * 2] !== "." ? 1 : 0;
  return grid;
}
function readPiece() {
  const p = canvas.get("piece");
  if (!p) return null;
  const { rows, w, h } = checkXpm(p.data, "piece");
  const cells = [];
  for (let py = 0; py < h; py += 2) for (let px = 0; px < w; px += 2) if (rows[py][px] !== ".") cells.push([(p.y + py) / 2, (p.x + px) / 2]);
  return cells; // [lane, row]
}

// A small placement search over the app's own rules: the bot turns with OK and moves with the wheel, as given by
// what the screen shows after each step, then taps START.
function evaluate(grid) {
  let holes = 0, height = 0, bump = 0, full = 0;
  const heights = [];
  for (let c = 0; c < LANES; c++) {
    let top = 0;
    for (let r = DEPTH - 1; r >= 0; r--) if (grid[r][c]) { top = r + 1; break; }
    heights.push(top);
    for (let r = 0; r < top; r++) if (!grid[r][c]) holes++;
  }
  for (let r = 0; r < DEPTH; r++) if (grid[r].every(Boolean)) full++;
  for (let c = 0; c < LANES; c++) height += heights[c];
  for (let c = 1; c < LANES; c++) bump += Math.abs(heights[c] - heights[c - 1]);
  return -0.51 * height + 0.76 * full - 0.36 * holes - 0.18 * bump;
}
function drop(grid, cells) {
  let k = 0;
  const ok = (d) => cells.every(([c, r]) => r - d >= 0 && c >= 0 && c < LANES && r - d < DEPTH && !grid[r - d][c]);
  if (!ok(0)) return null;
  while (ok(k + 1)) k++;
  const g = grid.map((row) => row.slice());
  for (const [c, r] of cells) g[r - k][c] = 1;
  return g;
}

async function turnOnce() {
  await key("ok", "press");
  await wait(110); // the screen shows the turn once its draw is through
  await key("ok", "release");
}

async function playPiece(mistakeRate) {
  // Try each of the four turns, reading the piece's shape from the screen after each OK press; aim at a lane.
  const grid = readWell();
  let best = null;
  for (let turns = 0; turns < 4; turns++) {
    const cells = readPiece();
    if (!cells) return false;
    const left = Math.min(...cells.map(([c]) => c));
    for (let lane = 0; lane < LANES; lane++) {
      const moved = cells.map(([c, r]) => [c - left + lane, r]);
      if (moved.some(([c]) => c >= LANES)) continue;
      const g = drop(grid, moved);
      if (!g) continue;
      const score = evaluate(g) + (random() < mistakeRate ? random() * 3 : 0);
      if (!best || score > best.score) best = { score, turns, lane };
    }
    await turnOnce();
  }
  if (!best) return false;
  for (let i = 0; i < best.turns; i++) await turnOnce();
  for (let tries = 0; tries < 12; tries++) {
    const cells = readPiece();
    if (!cells) return false;
    const left = Math.min(...cells.map(([c]) => c));
    if (left === best.lane) break;
    await key("encoder", null, best.lane > left ? 1 : -1);
    await wait(70);
  }
  await wait(40);
  const aimed = readPiece();
  await tap("start", 70);
  await wait(200);
  if (process.env.DEBUG) {
    const after = readWell();
    const want = drop(grid, aimed || []);
    const show = (g) => g ? [...Array(LANES).keys()].map((c) => g.map((row) => (row[c] ? "#" : ".")).join("")).join("\n") : "(none)";
    console.log(`piece turns=${best.turns} lane=${best.lane} aimed=${JSON.stringify(aimed)}\nexpected:\n${show(want)}\nscreen:\n${show(after)}\n`);
  }
  return true;
}

// ---------------------------------------------------------------------------------------------------- the run

const checks = [];
const check = (ok, what) => {
  checks.push({ ok: !!ok, what });
  if (!ok) problems.push(`check failed: ${what}`);
};

// The app's idea of how long each effect lasts, against the files: the music waits for an effect's end.
{
  const src = readFileSync(join(APP_DIR, "main.js"), "utf8");
  const block = src.slice(src.indexOf("const SFX = {"), src.indexOf("};", src.indexOf("const SFX = {")));
  const declared = Object.fromEntries([...block.matchAll(/(\w+): (\d+)/g)].map((m) => [m[1], Number(m[2])]));
  for (const [name, ms] of Object.entries(declared)) {
    const file = join(APP_DIR, "sounds", `${name}.snd`);
    const real = existsSync(file) ? readFileSync(file).length / 2 / 44.1 : -1;
    check(Math.abs(real - ms) <= 20, `sounds/${name}.snd lasts ${Math.round(real)} ms, the app says ${ms}`);
  }
  for (const speed of ["n", "f"]) {
    for (let b = 0; b < 16; b++) {
      const file = join(APP_DIR, "sounds", `m${speed}${b}.snd`);
      const real = existsSync(file) ? readFileSync(file).length / 2 / 44.1 : -1;
      check(Math.abs(real - (speed === "n" ? 833.333 : 666.667)) < 0.1, `sounds/m${speed}${b}.snd is half a bar long`);
    }
  }
}

await runUntil(now + 600);

// --movie out.json: a game from a start level, a frame every 40 ms and every sound, for tools/video.py.
const MOVIE = arg("--movie", null);
if (MOVIE) {
  const level = Number(arg("--start-level", 5));
  const seconds = Number(arg("--seconds", 40));
  for (let i = 1; i < level; i++) {
    await key("encoder", null, 1);
    await runUntil(now + 120);
  }
  await runUntil(now + 700);
  const t0 = now;
  const shots = [];
  const sounds0 = log.sounds.length;
  let shotAt = now;
  const shoot = () => {
    while (shotAt <= now) {
      shots.push([...canvas.values()].map((e) => ({ ...e })));
      shotAt += 40;
    }
  };
  const origRun = runUntil;
  // Shots between the bot's steps: run the clock in 40 ms slices.
  const tick = async (t) => {
    while (now < t) {
      await origRun(Math.min(t, shotAt));
      shoot();
    }
  };
  await tick(now + 1500);
  await tap("start");
  await tick(now + 1600);
  const end = t0 + seconds * 1000;
  while (now < end && canvas.get("b1")?.text !== "GAME OVER") {
    const before = now;
    if (canvas.has("piece")) {
      // The bot, slowed to a person's pace between pieces.
      globalThis.__tick = tick;
      await playPiece(0.02);
    }
    await tick(Math.max(now + 40, before + 40));
  }
  await tick(now + 1500);
  writeFileSync(MOVIE, JSON.stringify({ t0, frameMs: 40, frames: shots, sounds: log.sounds.slice(sounds0).map((x) => ({ t: x.t - t0, path: x.path })) }));
  console.log(`${shots.length} frames, ${log.sounds.length - sounds0} sounds -> ${MOVIE}`);
  process.exit(0);
}

check(canvas.has("b1") && canvas.get("b1").text === "LATERAL", "the title shows LATERAL");
snapshot("title");
await key("encoder", null, 1);
await runUntil(now + 300);
check(canvas.get("b2")?.text === "LV 2", "the wheel raises the start level on the title");
await key("encoder", null, -1);
await runUntil(now + 1300);
check(canvas.get("b2")?.text === "LV 1", "no best score shown before the first game");

const results = [];
for (let game = 0; game < GAMES; game++) {
  await tap("start");
  await runUntil(now + 300);
  if (game === 0) {
    check(canvas.get("b1")?.text === "READY", "READY before the first piece");
    snapshot("ready");
  }
  await runUntil(now + 1300);
  check(canvas.has("piece"), "a piece is on the screen after READY");
  let pieces = 0;
  const mistake = GAMES > 1 && game === GAMES - 1 ? 0.35 : 0;
  let pausedOnce = false, clearShot = false, playShot = 0, dangerShot = false;
  let progressAt = now;
  while (canvas.get("b1")?.text !== "GAME OVER" && pieces < Number(arg("--pieces", 400))) {
    if (now - progressAt > 20000) {
      problems.push(`stuck at piece ${pieces}: ${JSON.stringify([...canvas.keys()])} b1=${canvas.get("b1")?.text}`);
      break;
    }
    if (!canvas.has("piece")) {
      await runUntil(now + 50);
      continue;
    }
    progressAt = now;
    if (process.env.TRACE) writeSync(2, `piece ${pieces} t=${((now - 1_800_000_000_000) / 1000).toFixed(1)} level=${canvas.get("level")?.text} score=${canvas.get("score")?.text}\n`);
    if (!(await playPiece(mistake))) {
      await runUntil(now + 100);
      continue;
    }
    pieces++;
    if (game === 0 && !clearShot && canvas.get("well")?.data.includes("ww")) {
      snapshot("clear");
      clearShot = true;
    }
    if (game === 0 && pieces % 9 === 4 && playShot < 6) {
      await runUntil(now + 400);
      snapshot(`play-${playShot++}`);
    }
    if (canvas.get("ceil")?.fill_colors[0] === "#C01818FF" && !dangerShot) {
      await runUntil(now + 300);
      snapshot("danger");
      dangerShot = true;
    }
    if (game === 1 && pieces === 8) {
      busySession = true;
      await runUntil(now + 3000);
      busySession = false;
      await runUntil(now + 2300); // the app tries again by itself
      check(canvas.get("b1")?.text === "PAUSE", "a BUSY session taking the display pauses the game");
      await tap("start");
      await runUntil(now + 300);
      check(canvas.has("piece"), "START resumes after a BUSY session");
    }
    if (game === 0 && pieces === 30 && !pausedOnce) {
      await tap("back");
      await runUntil(now + 300);
      check(canvas.get("b1")?.text === "PAUSE", "Back pauses");
      check(!canvas.has("well") && !canvas.has("piece"), "the pause hides the well");
      await key("encoder", null, 1);
      await runUntil(now + 200);
      check(volume === 70, "the wheel sets the volume in the pause");
      snapshot("pause");
      await tap("ok");
      await runUntil(now + 300);
      check(canvas.has("piece") && canvas.has("well"), "OK resumes");
      pausedOnce = true;
    }
  }
  await runUntil(now + 1200);
  const score = Number(String(canvas.get("score")?.text).replace("K", "000"));
  results.push({ game, pieces, score, level: canvas.get("level")?.text });
  check(canvas.get("b1")?.text === "GAME OVER", `game ${game + 1} ends with GAME OVER`);
  snapshot(`over-${game}`);
}
await tap("back");
await runUntil(now + 400);
check(canvas.get("b1")?.text === "LATERAL", "Back after a game goes to the title");
check(JSON.parse(storage.get("best") || "{}").score === Math.max(...results.map((r) => r.score)), "the best score is kept");
await tap("back");
await runUntil(now + 400);
check(canvas.size === 0, "Back on the title quits and clears the screen");
check(inputHandler === null, "the input handler is detached on quitting");
check(timers.size === 0 || [...timers.values()].every((t) => t.at > now + 1e9), "no timer left after quitting");

if (FRAMES) writeFileSync(FRAMES, JSON.stringify(frames));

// Sound: every bar of the music in its place.
const bars = log.sounds.filter((s) => /\/m[nf]\d+\.snd$/.test(s.path));
const gaps = [];
for (let i = 1; i < bars.length; i++) gaps.push(bars[i].t - bars[i - 1].t);
const errors = consoleLines.filter((l) => l.startsWith("ERROR") && !/ 409 /.test(l)); // 409: the BUSY session the test plays
const minutes = (now - 1_800_000_000_000) / 60000;
const summary = {
  games: results,
  minutes: +minutes.toFixed(1),
  draws: log.draws,
  drawsPerSecond: +(log.draws / (minutes * 60)).toFixed(1),
  meanDrawBytes: Math.round(log.drawBytes / log.draws),
  deletes: log.deletes,
  maxElements: log.maxElements,
  sounds: log.sounds.length,
  musicBars: bars.length,
  barGapMs: bars.length ? [Math.min(...gaps), Math.max(...gaps)].map(Math.round) : null,
  effects: Object.entries(log.sounds.reduce((m, s) => ((m[s.path] = (m[s.path] || 0) + 1), m), {})).filter(([p]) => !/\/m[nf]\d+/.test(p)),
  leds: log.leds || 0,
  apiBusyShare: +(log.apiMs / (now - 1_800_000_000_000)).toFixed(3),
  checks: `${checks.filter((c) => c.ok).length}/${checks.length}`,
  consoleErrors: errors.slice(0, 5),
  problems: [...new Set(problems)].slice(0, 20),
};
if (!QUIET) console.log(JSON.stringify(summary, null, 1));
process.exit(problems.length || errors.length ? 1 : 0);
