// What a match looks like, read from the game's own memory: the pitch, and every player
// and the ball where the game has them, to a 65536th of a pixel.
//
// The game works out one picture while it shows the one before. So when picture n is on
// the Amiga's screen, its memory already holds picture n + 1: the way from one to the
// other is known, not guessed, and moving smoothly along it adds no delay.
"use strict";
const Scene = (() => {
  const W = 320, H = 272, PW = 672, PH = 880;           // the Amiga's view, and the whole ground
  const SLOW = 0xc00000;
  const MAP = 0x59ed6, COLOURS = 0x2c1ae;               // 42 x 55 tiles of 16 x 16; the copper's colours
  const SPRITES = 0xc1de26, GRAPHICS = 0xc5111e, CAMERA_X = 0xc0dfda, CAMERA_Y = 0xc0dfde;
  const TEAMS = [0xc10182, 0xc1020c];                  // +0 the other team, +4 its player (0: the computer), +32 the man under control
  const TAPE = 0x65868;                                 // where the game is in its recording, for the replays
  const GOALS = [0xc1c92c, 0xc1c99a];
  const BALL = 0xc1ca08, BALL_SHADOW = 0xc1ca76;

  // u8: the emulator's memory. slow, chip: where the Amiga's is in it.
  function create(at) {
    let h = null, slow = 0, chip = 0;
    const byte = (a) => h[a >= SLOW ? a - SLOW + slow : a + chip];
    const word = (a) => { const p = a >= SLOW ? a - SLOW + slow : a + chip; return (h[p] << 8 | h[p + 1]) << 16 >> 16; };
    const long = (a) => { const p = a >= SLOW ? a - SLOW + slow : a + chip; return (h[p] << 24 | h[p + 1] << 16 | h[p + 2] << 8 | h[p + 3]) >>> 0; };
    const fixed = (a) => (long(a) | 0) / 65536;
    const good = (a) => a > 0x400 && a < 0x100000 || a >= SLOW && a < SLOW + 0x80000;
    const refresh = () => { const m = at(); h = m.heap; slow = m.slow; chip = m.chip; return slow > 0 && chip > 0; };

    // Four planes, side by side in each row, to one byte a pixel.
    function planar(a, words, rows, to, stride, from) {
      const p = a >= SLOW ? a - SLOW + slow : a + chip, n = words * 2;
      for (let y = 0, q = p; y < rows; ++y, q += 4 * n) for (let b = 0; b < n; ++b) {
        const c0 = h[q + b], c1 = h[q + n + b], c2 = h[q + 2 * n + b], c3 = h[q + 3 * n + b];
        let o = from + y * stride + b * 8;
        for (let i = 7; i >= 0; --i) to[o++] = c0 >> i & 1 | (c1 >> i & 1) << 1 | (c2 >> i & 1) << 2 | (c3 >> i & 1) << 3;
      }
    }

    // ---- the ground
    const ground = new Uint8Array(PW * PH);
    let sum = 0, version = 0;
    function look() {                                    // has the ground changed?
      let s = 1;
      for (let i = 0; i < 2310; i += 1) { const t = long(MAP + 4 * i); if (t < 0x40000 || t > 0x7fff0) return false; s = Math.imul(s, 31) + t + long(t + 8 * (i & 15)) | 0; }
      if (s !== sum) {
        sum = s;
        for (let r = 0; r < 55; ++r) for (let c = 0; c < 42; ++c) planar(long(MAP + 4 * (r * 42 + c)), 1, 16, ground, PW, r * 16 * PW + c * 16);
        ++version;
      }
      return true;
    }

    function sprite(graphics, pic) {
      if (pic < 0 || pic > 1400) return null;
      const g = long(graphics + 4 * pic);
      if (!good(g)) return null;
      const data = long(g), w = word(g + 10), rows = word(g + 12), words = word(g + 14);
      if (!good(data) || w <= 0 || rows <= 0 || words <= 0 || words > 20 || rows > 200 || w > words * 16) return null;
      return { pic, no: pic, data, w, h: rows, words, ox: word(g + 16), oy: word(g + 18) };
    }

    // The step of a replay just read from the game's recording: the view, marked by its top bit, the score,
    // and then a long for each sprite that was on the Amiga's screen: 12 bits which, 10 across, 10 down.
    const tape = () => long(TAPE);
    function record() {
      let p = tape(), n = 0;
      if (p & 1 || p < 0x1000 || p > 0xffff0) return null;
      while (n < 60 && long(p -= 4) < 0x80000000) ++n;
      if (n >= 60 || n < 2) return null;
      const items = [];
      for (let i = 2; i <= n; ++i) { const v = long(p + 4 * i); items.push([v >>> 20, v << 12 >> 22, v << 22 >> 22]); }
      return { x: word(p) & 0x7fff, y: word(p + 2), items };
    }
    // The same as a state, for when nobody remembers that moment any better.
    function played(r, now) {
      const list = now.list.filter((e) => GOALS.includes(e.p)).map((e) => ({ ...e })), graphics = long(GRAPHICS);
      r.items.forEach(([pic, x, y], i) => {
        const s = sprite(graphics, pic);
        if (!s || list.some((e) => e.no === pic && GOALS.includes(e.p))) return;
        list.push(Object.assign(s, { p: 0, x: r.x + x + s.ox, y: r.y + y + s.oy, z: 0, i: 100 + i, taped: true }));
      });
      return { n: now.n, x: r.x, y: r.y, list, colours: now.colours, own: [] };
    }

    // ---- for the help with reaching the ball: the first player's man, the ball, and how both move
    const POSSESSION = 40, MEN = 0xc1cc2e, MAN = 110;      // eleven men and eleven, each side's keeper first
    function chase() {
      if (long(TEAMS[0]) !== TEAMS[1] || long(TEAMS[1]) !== TEAMS[0]) return null;
      const t = TEAMS.find((a) => word(a + 4) === 1), p = t && long(t + 32);
      if (!p || !good(p)) return null;
      const keeper = MEN + (p >= MEN + 11 * MAN ? 11 * MAN : 0);
      return { p, goal: fixed(keeper + 0x22) < PH / 2 ? 129 : 769, has: !!word(t + POSSESSION), theirs: !!word(long(t) + POSSESSION), x: fixed(p + 0x1e), y: fixed(p + 0x22), bx: fixed(BALL + 0x1e), by: fixed(BALL + 0x22), bz: fixed(BALL + 0x26) };
    }

    // ---- one picture's worth of the game
    function state(n) {
      const list = [], graphics = long(GRAPHICS);
      if (!good(graphics)) return null;
      for (let a = SPRITES, i = 0; i < 80; ++i, a += 4) {
        const p = long(a);
        if (p === 0xffffffff) break;
        if (!good(p) || !word(p + 0x44)) continue;
        const s = sprite(graphics, word(p + 0x46));
        if (s) list.push(Object.assign(s, { p, x: fixed(p + 0x1e), y: fixed(p + 0x22), z: fixed(p + 0x26), i }));
      }
      list.sort((a, b) => Math.floor(a.y) - Math.floor(b.y) || a.i - b.i);
      const colours = new Uint16Array(16);
      for (let i = 0; i < 16; ++i) colours[i] = word(COLOURS + 2 + 4 * i) & 0xfff;
      const own = [];                                    // the men the players control now
      if (long(TEAMS[0]) === TEAMS[1] && long(TEAMS[1]) === TEAMS[0]) for (const t of TEAMS) { const who = word(t + 4); if (who === 1 || who === 2) own.push({ who, p: long(t + 32) }); }
      return { n, x: fixed(CAMERA_X), y: fixed(CAMERA_Y), list, colours, own };
    }

    // ---- sprites, unpacked: kept for as long as their pictures are the same
    const pictures = new Map();
    function picture(s) {
      const n = s.words * 8 * s.h, p = s.data >= SLOW ? s.data - SLOW + slow : s.data + chip;
      let k = s.w * 512 + s.h;
      for (let i = 0; i < n; i += 4) k = Math.imul(k ^ (h[p + i] << 24 | h[p + i + 1] << 16 | h[p + i + 2] << 8 | h[p + i + 3]), 0x01000193) + (k >>> 15) | 0;
      let got = pictures.get(k);
      if (!got) {
        if (pictures.size > 3000) pictures.clear();
        const all = new Uint8Array(s.words * 16 * s.h), px = new Uint8Array(s.w * s.h);
        planar(s.data, s.words, s.h, all, s.words * 16, 0);
        for (let y = 0; y < s.h; ++y) px.set(all.subarray(y * s.words * 16, y * s.words * 16 + s.w), y * s.w);
        got = { k, w: s.w, h: s.h, px };
        pictures.set(k, got);
      }
      return got;
    }
    // Fixed while the state is fresh: the game may unpack another picture over this one.
    const settle = (s) => { for (const o of s.list) o.pic = picture(o); return s; };

    // The Amiga's own picture again, as colour numbers.
    const again = new Uint8Array(W * H);
    function draw(s) {
      const cx = Math.floor(s.x), cy = Math.floor(s.y);
      for (let y = 0; y < H; ++y) {
        const gy = y + cy;
        if (gy < 0 || gy >= PH || cx < 0 || cx + W > PW) { again.fill(0, y * W, y * W + W); continue; }
        again.set(ground.subarray(gy * PW + cx, gy * PW + cx + W), y * W);
      }
      for (const o of s.list) {
        const X = Math.floor(o.x) - o.ox - cx, Y = Math.floor(o.y) - o.oy - cy - Math.floor(o.z), { w, h: rows, px } = o.pic;
        if (X >= W || Y >= H || X + w <= 0 || Y + rows <= 0) continue;
        for (let y = Math.max(0, -Y); y < rows && Y + y < H; ++y) for (let x = Math.max(0, -X); x < w && X + x < W; ++x) {
          const c = px[y * w + x];
          if (c) again[(Y + y) * W + X + x] = c;
        }
      }
      return again;
    }

    // What is on the real picture and not in ours: the clock, the score, names. Into `over` (RGBA).
    // Gives how many pixels that is, or -1 if this isn't a match at all.
    const over = new Uint32Array(W * H), full = new Uint32Array(16), key = new Uint32Array(16);
    function compare(s, real) {
      for (let i = 0; i < 16; ++i) {
        const c = s.colours[i];
        full[i] = (0xff000000 | (c & 15) * 17 << 16 | (c >> 4 & 15) * 17 << 8 | (c >> 8) * 17) >>> 0;
        key[i] = full[i] & 0xf0f0f0;
      }
      draw(s);
      let n = 0, off = 0;
      for (let i = 37; i < W * H; i += 211) if ((real[i] & 0xf0f0f0) !== key[again[i]]) ++off;
      if (off > 230) return -1;                          // of 412
      for (let i = 0; i < W * H; ++i) if ((real[i] & 0xf0f0f0) === key[again[i]]) over[i] = 0; else { over[i] = real[i] | 0xff000000; ++n; }
      return n;
    }
    return { refresh, look, state, chase, tape, record, played, settle, draw, compare, over, full, ground, again, word, long, byte, get version() { return version; } };
  }
  return { create, W, H, PW, PH, BALL, BALL_SHADOW };
})();
if (typeof module !== "undefined") module.exports = Scene;
