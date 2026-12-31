// Decides what is on the screen: the match, drawn anew between the game's own steps,
// or the Amiga's picture as it is. The game itself is never sped up, slowed or changed.
"use strict";
const Stage = (() => {
  const { W, H, PW, PH, BALL } = Scene, FRAME = 20.05;     // milliseconds to one picture of the Amiga's
  const MEN = 0xc1cc2e, LAST = 0xc1d534, FLOATING = 5000;  // the score and such "fly" far above the ground
  const LIMBS = 3;                                         // steps a player takes from one of his pictures to the next, in Enhanced
  const NUMBERS = [0xc1cae4, 0xc1cb52, 0xc1cbc0];          // over the heads of the men under control
  const between = (a, b, t) => a + (b - a) * t;

  function create(view, at) {
    const scene = Scene.create(at);
    let ring = [], bad = 99, good = 0, odd = 0, match = false, place = 0, last = 0, spare = [], ground = false, count = 0;
    const s = { scene, off: 0, held: 0, steps: 0, get match() { return match; } };
    // ---- the replays. The game shows them from its recording, which holds only what was on the Amiga's own
    // screen. So the match is remembered here too, whole, and the recording says which moment it is.
    const LONG = 2000;                                     // steps: 40 seconds
    let past = [], replay = false, suspect = 0, other = null, spot = -1, tape = 0, raws = [];
    const LOOSE = 1 << 30;
    let ids = LOOSE;
    const fits = (m, r) => {
      if (Math.floor(m.x) !== r.x || Math.floor(m.y) !== r.y) return false;
      let hit = 0;
      for (const [no, x, y] of r.items) if (m.list.some((e) => e.no === no && Math.floor(e.x) - e.ox - r.x === x && Math.floor(e.y) - e.oy - r.y - Math.floor(e.z) === y)) ++hit;
      return hit >= r.items.length * 0.75;
    };
    function recall(now) {
      const reel = scene.tape(), r = reel !== tape || raws.length ? scene.record() : null;
      tape = reel;
      if (!r) return null;
      const extra = now.list.filter((e) => e.z > FLOATING);
      let i = -1;
      for (const k of [spot + 1, spot]) if (i < 0 && past[k] && fits(past[k], r)) i = k;
      for (let k = past.length - 1; i < 0 && k >= 0; --k) if (fits(past[k], r)) i = k;
      spot = i;
      if (i >= 0) { raws = [r]; return { ...past[i], n: now.n, colours: now.colours, own: [], list: past[i].list.filter((e) => e.z <= FLOATING && !NUMBERS.includes(e.p)).concat(extra) }; }
      // Only the recording has it. Who is who: whoever was nearest a step ago.
      const raw = scene.settle(scene.played(r, now)), was = raws.at(-1)?.list;
      if (was) {
        const near = [];
        for (const e of raw.list) if (e.taped) for (const o of was) if (o.taped) { const d = Math.hypot(e.x - o.x, e.y - o.y) + (e.pic === o.pic ? 0 : 1); if (d < 14 && Math.abs(e.pic.h - o.pic.h) < 8 && e.pic.w > 5 === o.pic.w > 5) near.push([d, e, o]); }
        near.sort((a, b) => a[0] - b[0]);
        const taken = new Set();
        for (const [, e, o] of near) if (!e.p && !taken.has(o)) { e.p = o.p; taken.add(o); }
      }
      for (const e of raw.list) if (!e.p) e.p = ++ids;
      raws = was ? [...raws.slice(-2), raw] : [raw];
      // Whole pixels on the tape: evened out over three steps, a step late, which nobody can feel in a replay.
      const [a, b, c] = raws.length === 3 ? raws : [raw, raw, raw], even = (x, y, z) => Math.abs(x - y) > 9 || Math.abs(z - y) > 9 ? y : (x + 2 * y + z) / 4;
      const find = (l, p) => l.list.find((e) => e.p === p);
      const list = b.list.map((e) => { const u = find(a, e.p) || e, v = find(c, e.p) || e; return { ...e, x: even(u.x, e.x, v.x), y: even(u.y, e.y, v.y) }; });
      return { n: now.n, x: even(a.x, b.x, c.x), y: even(a.y, b.y, c.y), list: list.concat(extra), colours: now.colours, own: [], raw: { ...raw, list: raw.list.concat(extra) }, taped: b };
    }

    s.forget = () => { past = []; replay = false; suspect = 0; other = null; raws = []; spot = -1; ring = []; bad = 99; good = odd = 0; match = false; spare = []; };

    // After every step of the emulator. real: the picture it made, 320 x 272.
    s.step = (n, real) => {
      ++s.steps;
      if (!scene.refresh()) { match = false; return; }
      const before = ring.at(-1);
      if (before && n !== before.n + 1) ring = [];         // a saved place, or a pause
      if (!(count++ & 3) || !ground) ground = scene.look();
      const now = ground ? scene.state(n) : null;
      const check = (e) => scene.compare(e.raw || e, real);
      let differs = ground && ring.length ? check(ring.at(-1)) : -1;
      // Not what the men are doing now? Then perhaps it is a replay; and back again.
      if (ground && ring.length && (differs < 0 || differs > 150)) {
        const better = other ? check(other) : -1;
        if (better >= 0 && (replay ? better < 150 : differs < 0 || better < differs * 0.6)) { replay = !replay; ring = [other]; differs = better; }
        suspect = 25;
      }
      s.off = differs; s.replay = replay;
      if (now) {
        scene.settle(now);
        let next = now;
        other = null;
        if (replay || suspect > 0) {
          --suspect;
          const taped = recall(now);
          if (replay && taped) { next = taped; other = now; } else other = taped;
        } else {
          raws = []; tape = scene.tape();
          if (match) { past.push(now); if (past.length > LONG + 200) past.splice(0, 200); }
        }
        ring.push(next); if (ring.length > 8) ring.shift();
      } else ring = [];
      if (differs < 0 || differs > 6000) { ++bad; good = 0; } else { bad = 0; ++good; }
      // (The replays' flashing R in the corner is known: the page has a word of its own for it.)
      odd = differs > (replay ? 900 : 150) ? odd + 1 : 0;                   // something on the picture we know nothing of
      if (match ? bad > 4 || odd > 9 || !now : false) { match = false; good = 0; } else if (!match && good > 1 && !odd) { match = true; place = n - 0.5; spare = []; }
      if (!ring.length) match = false;
    };

    // Where we are between two steps, evenly, by the clock.
    function moment(now, smooth) {
      const n = ring.at(-1).n, dt = Math.min(100, Math.max(0, now - last));
      last = now;
      if (!smooth) return n - 1;
      place += dt / FRAME;
      spare.push(n - place);
      if (spare.length > 40) spare.shift();
      const least = Math.min(...spare);
      if (least > 2 || least < -1.5) { place = n - 0.5; spare = []; }
      else { const c = (least - 0.06) * 0.03; place += c; for (let i = 0; i < spare.length; ++i) spare[i] -= c; }
      if (place > n) { ++s.held; return n; }
      return place;
    }

    // o: { width, height in screen pixels; look; smooth; wide; top, side: what the phone's edges take; low: 0..1 how much of an upright screen the controls take }
    s.view = (o) => {
      const up = o.height > o.width, A = View.ASPECT;
      let sy, w, h, left = 0, top = 0;
      if (o.wide) {
        sy = up ? o.width / (300 * A) : o.height / 256;
        sy = Math.max(sy, o.width / (PW * A));
        w = o.width; h = o.height;
      } else {
        sy = Math.min(o.width / (W * A), (o.height - (up ? o.top : 0)) / H);
        w = Math.round(W * A * sy); h = Math.round(H * sy);
        left = Math.round((o.width - w) / 2); top = up ? Math.round(o.top) : Math.round((o.height - h) / 2);
      }
      const vh = h / sy;
      if (vh > PH) { top += Math.round((h - PH * sy) / 2); h = Math.round(PH * sy); }
      const hs = Math.min((o.width - 2 * (up ? 0 : o.side)) / (W * A), (o.height - o.top) / H, up ? 9 : o.height / H);
      const hud = o.wide ? [(o.width - W * A * hs) / 2, up ? o.top : 0, hs] : [left, top, sy];
      return { sx: sy * A, sy, left, top, w, h, vw: w / (sy * A), vh: h / sy, centre: o.wide && up ? 0.42 : 0.5, hud };
    };

    s.show = (now, o) => {
      if (!match || !ring.length) return false;
      let p = moment(now, o.smooth && o.look > 0);
      const first = ring[0].n;
      let i = Math.floor(p) - first, t = p - Math.floor(p);
      if (i < 0) { i = 0; t = 0; }
      if (i >= ring.length - 1) { i = ring.length - 1; t = 0; }
      const a = ring[i], b = ring[Math.min(i + 1, ring.length - 1)], v = s.view(o);
      const whole = o.look === 0, q = whole ? Math.floor : (x) => x;
      const up = o.height > o.width, jump = Math.abs(a.x - b.x) > 24 || Math.abs(a.y - b.y) > 24;
      const to = new Map(jump ? [] : b.list.map((e) => [e.p, e]));
      const cx = q(jump ? a.x : between(a.x, b.x, t)), cy = q(jump ? a.y : between(a.y, b.y, t));
      const limit = (x, size, all) => size >= all ? (all - size) / 2 : Math.max(0, Math.min(all - size, x));
      const x = o.wide ? limit(cx + W / 2 - v.vw / 2, v.vw, PW) : cx, y = o.wide ? limit(cy + H / 2 - v.vh * v.centre, v.vh, PH) : cy;
      // Off a recording, men come and go at the edge of the Amiga's own screen: softly.
      const soft = (e, a) => Math.max(0, Math.min(1, ((up ? Math.min(e.y - a.y, a.y + H - e.y + 8) : Math.min(e.x - a.x, a.x + W - e.x)) + 4) / 18));
      const list = [], may = ((left) => () => left-- > 0)(1);       // one new set of limbs to a picture, so that none comes late
      // In Enhanced a player's limbs move on evenly from the picture he had to the one he has.
      const limbs = (e) => {
        for (let j = i, now = e; j > 0 && i + t - j < LIMBS; --j) {
          const was = ring[j - 1].list.find((o) => o.p === e.p);
          if (!was || Math.abs(was.x - now.x) > 8 || Math.abs(was.y - now.y) > 8) return e;
          if (was.pic.k !== e.pic.k) return Morph.between(was, e, (i + t - j) / LIMBS, may) || e;
          now = was;
        }
        return e;
      };
      for (const e of a.list) {
        const hud = e.z > FLOATING;
        if (hud) { list.push({ pic: e.pic, hud, x: Math.floor(e.x) - e.ox - Math.floor(a.x), y: Math.floor(e.y) - e.oy - Math.floor(a.y) - Math.floor(e.z) }); continue; }
        const f = to.get(e.p) || e, far = Math.abs(f.x - e.x) > 24 || Math.abs(f.y - e.y) > 24, u = far ? 0 : t;
        const man = e.p >= MEN && e.p <= LAST, as = (man || e.taped && e.no < 0x390) && o.look === 2 && o.smooth ? limbs(e) : e;
        list.push({ p: e.p, pic: as.pic, ox: as.ox, oy: as.oy, x: q(between(e.x, f.x, u)), y: q(between(e.y, f.y, u)), z: q(between(e.z, f.z, u)), man: man || e.taped && e.no < 0x390 && e.pic.h > 8, fade: e.taped && o.wide ? soft(e, a) : 1 });
      }
      // A quick ball draws a streak of light behind it.
      const trail = [];
      if (o.look === 2) {
        const at = (r) => r && r.list.find((e) => e.p === BALL), ball = list.find((e) => e.p === BALL);
        let q0 = ball && { x: ball.x, y: ball.y - ball.z };
        for (let k = i; q0 && k > i - 5 && k >= 0; --k) {
          const e = at(ring[k]);
          if (!e) break;
          const q1 = { x: e.x, y: e.y - e.z }, d = Math.hypot(q1.x - q0.x, q1.y - q0.y);
          if (d > 24) break;
          const speed = Math.min(1, Math.max(0, d / Math.max(k === i ? t : 1, 0.25) - 2.6) / 3), n = Math.ceil(d / 1.5);
          for (let m = 0; m < n; ++m) trail.push([between(q0.x, q1.x, m / n), between(q0.y, q1.y, m / n) - 1, 0.17 * speed * (1 - (i - k + m / n) / 6)]);
          q0 = q1;
        }
      }
      // A ring under the man you control; and where he or the ball is, when that is off the screen.
      const marks = [], arrows = [];
      if (o.mark) {
        const edge = (e, z, who) => {
          const l = 10 + (up ? 0 : o.side / v.sx), t0 = 10 + (up ? o.top / v.sy : 0), r = v.vw - l, d = v.vh - 10, px = e.x - x, py = e.y - z - y;
          if (px > -3 && px < v.vw + 3 && py > -3 && py < v.vh + 6) return;
          const ax = Math.max(l, Math.min(r, px)), ay = Math.max(t0, Math.min(d, py));
          arrows.push([ax + x, ay + y, Math.atan2(py - ay, px - ax), who]);
        };
        for (const { who, p } of a.own) { const e = list.find((e) => e.p === p); if (e) { marks.push([e.x, e.y, who]); edge(e, 6, who); } }
        const ball = list.find((e) => e.p === BALL);
        if (ball) edge(ball, ball.z, 0);
      }
      view.match(scene, { x, y, sx: v.sx, sy: v.sy, left: v.left, top: v.top, w: v.w, h: v.h, list, trail, marks, arrows, hud: v.hud }, a.colours, o.look);
      return true;
    };
    return s;
  }
  return { create };
})();
