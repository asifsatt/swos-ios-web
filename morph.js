// The pictures between two of a player's own: his legs and arms part of the way from one to the
// other. Each colour's outline is moved along, and every point takes the colour that is deepest there.
"use strict";
const Morph = (() => {
  const FAR = 6;
  const known = new Map();
  let id = 1;
  // How far each point is inside (+) or outside (-) of a colour, in half pixels, to within a few percent.
  function depth(px, w, h, c, out) {
    const run = (want, sign) => {
      const d = new Float32Array(w * h).fill(99);
      for (let i = 0; i < w * h; ++i) if ((px[i] === c) === want) d[i] = 0;
      for (let y = 0; y < h; ++y) for (let x = 0; x < w; ++x) {
        const i = y * w + x;
        let v = d[i];
        if (x) v = Math.min(v, d[i - 1] + 1);
        if (y) { v = Math.min(v, d[i - w] + 1); if (x) v = Math.min(v, d[i - w - 1] + 1.41); if (x < w - 1) v = Math.min(v, d[i - w + 1] + 1.41); }
        d[i] = v;
      }
      for (let y = h - 1; y >= 0; --y) for (let x = w - 1; x >= 0; --x) {
        const i = y * w + x;
        let v = d[i];
        if (x < w - 1) v = Math.min(v, d[i + 1] + 1);
        if (y < h - 1) { v = Math.min(v, d[i + w] + 1); if (x) v = Math.min(v, d[i + w - 1] + 1.41); if (x < w - 1) v = Math.min(v, d[i + w + 1] + 1.41); }
        d[i] = v;
        out[i] += sign * Math.max(0, Math.min(FAR, v) - 0.5);
      }
    };
    run(false, 1); run(true, -1);
    return out;
  }
  // a, b: { pic, ox, oy }, a picture and where its middle is. Gives the three between them, or null if they are too unlike.
  function make(a, b) {
    const ox = Math.max(a.ox, b.ox), oy = Math.max(a.oy, b.oy);
    const w = ox + Math.max(a.pic.w - a.ox, b.pic.w - b.ox), h = oy + Math.max(a.pic.h - a.oy, b.pic.h - b.oy);
    if (w > 40 || h > 40) return null;
    const W = w * 2, H = h * 2, used = new Set([0]);
    const big = (s) => {
      const out = new Uint8Array(W * H), l = ox - s.ox, t = oy - s.oy, { pic } = s;
      for (let y = 0; y < pic.h; ++y) for (let x = 0; x < pic.w; ++x) {
        const c = pic.px[y * pic.w + x], i = (y + t) * 2 * W + (x + l) * 2;
        if (c) used.add(c);
        // Twice the size with its corners rounded, so that what is made of it is as smooth as the rest.
        const at = (x, y) => x < 0 || y < 0 || x >= pic.w || y >= pic.h ? 0 : pic.px[y * pic.w + x], n = at(x, y - 1), s = at(x, y + 1), w = at(x - 1, y), e = at(x + 1, y), turn = n !== s && w !== e;
        out[i] = turn && w === n ? w : c; out[i + 1] = turn && n === e ? e : c;
        out[i + W] = turn && w === s ? w : c; out[i + W + 1] = turn && s === e ? e : c;
      }
      return out;
    };
    const p = big(a), q = big(b);
    let both = 0, any = 0;
    for (let i = 0; i < W * H; ++i) { if (p[i] && q[i]) ++both; if (p[i] || q[i]) ++any; }
    if (!any || both / any < 0.5) return null;
    const most = [0.25, 0.5, 0.75].map((t) => ({ t, best: new Float32Array(W * H).fill(-99), px: new Uint8Array(W * H) }));
    for (const c of used) {
      const from = depth(p, W, H, c, new Float32Array(W * H)), to = depth(q, W, H, c, new Float32Array(W * H));
      for (const m of most) for (let i = 0; i < W * H; ++i) { const v = from[i] + (to[i] - from[i]) * m.t; if (v > m.best[i]) { m.best[i] = v; m.px[i] = c; } }
    }
    // No specks: a point with hardly anything round it is nothing.
    for (const { px } of most) {
      const lone = [];
      for (let y = 0; y < H; ++y) for (let x = 0; x < W; ++x) {
        if (!px[y * W + x]) continue;
        let n = 0;
        for (let v = -1; v <= 1; ++v) for (let u = -1; u <= 1; ++u) if (x + u >= 0 && x + u < W && y + v >= 0 && y + v < H && px[(y + v) * W + x + u]) ++n;
        if (n < 4) lone.push(y * W + x);
      }
      for (const i of lone) px[i] = 0;
    }
    return most.map((m) => ({ ox, oy, pic: { k: "m" + id++, w, h, px: m.px, double: true } }));
  }
  // u: 0..1 of the way. may: is there time to make new ones? Those not there yet are left out.
  function between(a, b, u, may) {
    const key = a.pic.k + "," + b.pic.k + "," + a.ox + "," + a.oy + "," + b.ox + "," + b.oy;
    let got = known.get(key);
    if (got === undefined) {
      if (!may()) return null;
      if (known.size > 1200) known.clear();
      known.set(key, got = make(a, b));
    }
    return got && got[Math.max(0, Math.min(2, Math.floor(u * 3)))];
  }
  return { between, make };
})();
