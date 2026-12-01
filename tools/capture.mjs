// Screenshots of the BUSY Bar's front display, for the catalog: PNG, 72x16, as the bar shows it.
//
//   node tools/capture.mjs --addr 192.168.1.50 [--password <pass>] [--every 1500] [--count 40] [--out screenshots/raw]
//
// Over USB the address is 10.0.4.20 and no password is needed. Start the script, then play: it saves a frame every
// 1.5 s (only when the screen changed), and you keep the best ones as screenshots/1.png, 2.png...
// No dependency: Node.js 18 or later.
//
// The bar answers GET /api/screen?display=0 with the frame in base64 (raw BGR, 72x16x3 bytes), and may close the
// connection as it sends it: the request is made on a plain socket and the answer read to the end, whatever ends it.

import { mkdirSync, writeFileSync } from "node:fs";
import net from "node:net";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
};
const addr = arg("--addr", "10.0.4.20");
const password = arg("--password", null);
const every = Number(arg("--every", 1500));
const count = Number(arg("--count", 40));
const out = arg("--out", join("screenshots", "raw"));
const W = 72, H = 16;
const [host, port] = addr.includes(":") ? [addr.split(":")[0], Number(addr.split(":")[1])] : [addr, 80];

/** GET on a plain socket: { status, headers, body } from whatever arrived before the bar closed the connection. */
function get(path) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port });
    const chunks = [];
    let done = false;
    const finish = (err) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.destroy();
      const raw = Buffer.concat(chunks);
      const split = raw.indexOf("\r\n\r\n");
      if (split < 0) return reject(err || new Error(`no HTTP answer (${raw.length} bytes${err ? "" : ", connection closed"})`));
      const head = raw.subarray(0, split).toString("latin1").split("\r\n");
      const headers = {};
      for (const line of head.slice(1)) {
        const i = line.indexOf(":");
        if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
      }
      let body = raw.subarray(split + 4);
      if (/chunked/i.test(headers["transfer-encoding"] || "")) body = unchunk(body);
      resolve({ status: Number(head[0].split(" ")[1]), statusLine: head[0], headers, body, cut: err ? err.code || err.message : null });
    };
    const timer = setTimeout(() => finish(new Error("no answer within 5 s")), 5000);
    socket.on("connect", () => {
      socket.write(`GET ${path} HTTP/1.1\r\nHost: ${host}\r\n${password ? `X-API-Token: ${password}\r\n` : ""}Connection: close\r\n\r\n`);
    });
    socket.on("data", (d) => {
      chunks.push(d);
      // Done as soon as the whole body is in, without waiting for the bar to close.
      const raw = Buffer.concat(chunks);
      const split = raw.indexOf("\r\n\r\n");
      const length = /content-length:\s*(\d+)/i.exec(raw.subarray(0, Math.max(0, split)).toString("latin1"));
      if (split >= 0 && length && raw.length - split - 4 >= Number(length[1])) finish(null);
    });
    socket.on("end", () => finish(null));
    socket.on("close", () => finish(null));
    socket.on("error", (err) => finish(err));
  });
}

function unchunk(body) {
  const parts = [];
  let at = 0;
  while (at < body.length) {
    const eol = body.indexOf("\r\n", at);
    if (eol < 0) break;
    const size = parseInt(body.subarray(at, eol).toString(), 16);
    if (!size) break;
    parts.push(body.subarray(eol + 2, eol + 2 + size));
    at = eol + 2 + size + 2;
  }
  return Buffer.concat(parts);
}

/** The frame's bytes: base64 text as the bar sends it, or raw bytes. */
function frameBytes(body) {
  const text = body.toString("latin1").trim();
  if (/^[A-Za-z0-9+/=\s]+$/.test(text) && text.length >= 4) return Buffer.from(text, "base64");
  return body;
}

/** The front display as RGB: raw BGR (72x16x3 bytes), BGRA (x4), or a BMP. */
function toRgb(bytes) {
  const rgb = Buffer.alloc(W * H * 3);
  const step = bytes.length === W * H * 3 ? 3 : bytes.length === W * H * 4 ? 4 : 0;
  if (step) {
    for (let i = 0; i < W * H; i++) {
      rgb[i * 3] = bytes[i * step + 2];
      rgb[i * 3 + 1] = bytes[i * step + 1];
      rgb[i * 3 + 2] = bytes[i * step];
    }
    return rgb;
  }
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
    const offset = bytes.readUInt32LE(10);
    const width = bytes.readInt32LE(18);
    const height = bytes.readInt32LE(22);
    const bpp = bytes.readUInt16LE(28);
    if (width !== W || Math.abs(height) !== H || (bpp !== 24 && bpp !== 32)) throw new Error(`unexpected BMP ${width}x${height}, ${bpp} bits`);
    const stride = Math.ceil((width * bpp) / 32) * 4;
    for (let y = 0; y < H; y++) {
      const row = offset + (height > 0 ? H - 1 - y : y) * stride;
      for (let x = 0; x < W; x++) {
        const p = row + x * (bpp / 8);
        rgb[(y * W + x) * 3] = bytes[p + 2];
        rgb[(y * W + x) * 3 + 1] = bytes[p + 1];
        rgb[(y * W + x) * 3 + 2] = bytes[p];
      }
    }
    return rgb;
  }
  throw new Error(`a frame of ${bytes.length} bytes, expected ${W * H * 3}`);
}

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(buf) {
  let c = -1;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])));
  return Buffer.concat([head, data, crc]);
}
/** An 8-bit RGB PNG, as the catalog takes it. */
function png(rgb) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bits per channel
  ihdr[9] = 2; // RGB
  const raw = Buffer.alloc(H * (1 + W * 3));
  for (let y = 0; y < H; y++) rgb.copy(raw, y * (1 + W * 3) + 1, y * W * 3, (y + 1) * W * 3);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

mkdirSync(out, { recursive: true });
const path = "/api/screen?display=0";
console.log(`Capturing http://${addr}${path} every ${every} ms, ${count} frames at most, into ${out}. Play now; Ctrl+C to stop.`);
let last = "";
let saved = 0;
let failures = 0;
for (let i = 0; i < count; i++) {
  let answer = null;
  try {
    answer = await get(path);
    if (answer.status !== 200) throw new Error(`${answer.statusLine}: ${answer.body.toString("utf8").slice(0, 200)}`);
    const rgb = toRgb(frameBytes(answer.body));
    failures = 0;
    const key = rgb.toString("base64");
    if (key !== last && rgb.some((v) => v > 0)) {
      last = key;
      const file = join(out, `${String(++saved).padStart(3, "0")}.png`);
      writeFileSync(file, png(rgb));
      console.log(file);
    }
  } catch (err) {
    failures++;
    console.error(`Frame ${i + 1}: ${err.message}`);
    if (answer) {
      console.error(`  ${answer.statusLine}; ${JSON.stringify(answer.headers)}; body ${answer.body.length} bytes${answer.cut ? `, cut by ${answer.cut}` : ""}: ${JSON.stringify(answer.body.toString("latin1").slice(0, 80))}`);
    }
    if (failures >= 3) {
      console.error("Three failures in a row: stopping. Send these lines to whoever helps you.");
      process.exit(1);
    }
  }
  await new Promise((r) => setTimeout(r, every));
}
console.log(`${saved} screenshots. Keep the best as screenshots/1.png, 2.png...`);
