// Reads a SuperCard Pro dump (.scp): the magnetic flux of a whole floppy, as a disk the
// emulator takes. Tracks of ordinary AmigaDOS sectors become those sectors, each checked
// against its own checksum. Any other track is kept as it was on the disk, pulse by pulse:
// some disks have a track whose sectors pass a little faster and slower than the rest, and
// the game looks for that. Only the FDI format, of those the emulator reads, holds it.
"use strict";
const Flux = (() => {
  const TRACKS = 160, SECTOR = 512, TRACK = 11 * SECTOR, M = 0x55555555;
  const isFlux = (d) => d.length > 0x2b0 && d[0] === 0x53 && d[1] === 0x43 && d[2] === 0x50;

  // One turn of the disk, from the times between pulses to bits.
  function turn(d, v, head, rev, tick) {
    const at = head + 4 + 12 * rev, count = v.getUint32(at + 4, true), from = head + v.getUint32(at + 8, true);
    const bits = new Uint8Array(18000);
    let n = 0, cell = 2000 / tick, wait = 0;
    const low = 1700 / tick, high = 2300 / tick;
    for (let i = 0, p = from; i < count && p + 1 < d.length; ++i, p += 2) {
      const t = d[p] << 8 | d[p + 1];
      if (!t) { wait += 65536; continue; }
      const time = t + wait, k = Math.max(1, Math.round(time / cell));
      wait = 0;
      if (k > 1 && k < 5) cell = Math.min(high, Math.max(low, cell + (time / k - cell) * 0.05));
      n += k;
      if (n > bits.length * 8) return null;
      bits[n - 1 >> 3] |= 128 >> (n - 1 & 7);
    }
    return { bits, n };
  }
  // The AmigaDOS sectors on it, into `out`. have: which are already there.
  function sectors({ bits, n }, track, out, have) {
    const get = (p) => {                                       // 32 bits from bit p, round the disk
      let x = 0;
      for (let i = 0; i < 5; ++i) x = x * 256 + bits[((p >> 3) + i)];
      return Math.floor(x / 2 ** (8 - (p & 7))) >>> 0;
    };
    let last = 0;
    for (let p = 0; p + 8800 < n; ++p) {
      last = (last << 1 | bits[p >> 3] >> 7 - (p & 7) & 1) >>> 0;
      if (last !== 0x44894489) continue;
      const word = (i) => get(p + 1 + 32 * i), pair = (i, j) => ((word(i) & M) << 1 | word(j) & M) >>> 0;
      const info = pair(0, 1), s = info >>> 8 & 255;
      if (info >>> 24 !== 255 || (info >>> 16 & 255) !== track || s > 10 || have[s]) continue;
      let sum = 0;
      for (let i = 0; i < 10; ++i) sum ^= word(i);
      if ((sum & M) >>> 0 !== pair(10, 11)) continue;
      const data = new Uint32Array(256);
      sum = 0;
      for (let i = 0; i < 256; ++i) sum ^= data[i] = word(14 + i);
      if ((sum & M) >>> 0 !== pair(12, 13)) continue;
      for (let i = 0; i < 128; ++i) {
        const x = (data[i] & M) << 1 | data[128 + i] & M, q = s * SECTOR + i * 4;
        out[q] = x >>> 24; out[q + 1] = x >>> 16; out[q + 2] = x >>> 8; out[q + 3] = x;
      }
      have[s] = 1;
    }
  }

  // One turn of the disk as the times between its pulses, packed as FDI 2.0 wants them:
  // Huffman coded, here with a code of 9 bits for each of 512 times.
  function pulses(d, v, head) {
    const count = v.getUint32(head + 8, true), from = head + v.getUint32(head + 12, true), times = [];
    for (let i = 0, wait = 0; i < count; ++i) {
      const t = d[from + 2 * i] << 8 | d[from + 2 * i + 1];
      if (!t) { wait = 511; continue; }
      times.push(Math.min(511, t + wait));
      wait = 0;
    }
    const out = [0, 0x80];
    let byte = 0, n = 0;
    const bit = (b) => { byte = byte << 1 | b; if (++n === 8) { out.push(byte); byte = n = 0; } };
    const pad = () => { while (n) bit(0); };
    const tree = (depth) => { if (depth === 9) return bit(1); bit(0); tree(depth + 1); tree(depth + 1); };
    tree(0);
    pad();
    for (let t = 0; t < 512; ++t) out.push(t * 64 >> 8, t * 64 & 255);
    for (const t of times) for (let i = 8; i >= 0; --i) bit(t >> i & 1);
    pad();
    const data = new Uint8Array(Math.ceil((out.length + 16) / 256) * 256), o = new DataView(data.buffer);
    o.setUint32(0, times.length);
    o.setUint32(4, (1 << 22 | out.length) << 8);       // how it is packed, and how long it is; no other streams
    data.set(out, 16);
    return data;
  }

  // The whole disk: { data, ext, raw: tracks kept as pulses, bad: tracks that can't be read }.
  // progress(part) is called now and then, and may be waited for.
  async function convert(d, progress = () => {}) {
    const v = new DataView(d.buffer, d.byteOffset, d.length), turns = d[5], tick = 25 * (d[11] + 1), list = [], raw = [], bad = [];
    for (let t = 0; t < TRACKS; ++t) {
      if (!(t % 8)) await progress(t / TRACKS);
      const out = new Uint8Array(TRACK), have = new Uint8Array(11), head = v.getUint32(16 + 4 * t, true);
      let count = 0, any = false;
      if (head && head + 4 < d.length && d[head] === 0x54) for (let r = 0; r < turns && count < 11; ++r) {
        const one = turn(d, v, head, r, tick);
        if (!one) continue;
        any = true;
        sectors(one, t, out, have);
        count = have.reduce((a, b) => a + b, 0);
        if (!count) break;
      }
      if (any && !count) { raw.push(t); list.push(pulses(d, v, head)); } else { if (count < 11) bad.push(t); list.push(out); }
    }
    const start = raw.length ? 512 : 0, data = new Uint8Array(start + list.reduce((a, x) => a + x.length, 0));
    if (raw.length) {
      const text = (at, n, s) => { for (let i = 0; i < n; ++i) data[at + i] = i < s.length ? s.charCodeAt(i) : 32; };
      text(0, 27, "Formatted Disk Image file\r\n");
      text(27, 30, "SWOS player");
      text(57, 2, "\r\n");
      text(59, 80, "");
      data[139] = 0x1a;
      data[140] = 2;                                             // FDI 2.0
      data[143] = TRACKS / 2 - 1; data[144] = 1;                 // the last cylinder, the last head
      data[146] = 300 - 128;                                     // turns a minute
      list.forEach((x, t) => {
        const own = raw.includes(t), size = x.length / 256;
        data[152 + 2 * t] = own ? 0x80 | size >> 8 : 1;          // pulses, or 11 Amiga sectors
        data[153 + 2 * t] = own ? size & 255 : 11;
      });
    }
    let at = start;
    for (const x of list) { data.set(x, at); at += x.length; }
    return { data, ext: raw.length ? "fdi" : "adf", raw, bad };
  }
  return { isFlux, convert };
})();
if (typeof module !== "undefined") module.exports = Flux;
