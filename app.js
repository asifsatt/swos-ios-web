// The page: the player's disks, the emulator, the picture, the controls and the menu.
"use strict";
const App = (() => {
  // Some private modes throw on any storage access. Treat that as "no storage" so the game still runs.
  for (const k of ["localStorage", "indexedDB"]) { let ok = false; try { ok = !!window[k]; } catch {} if (!ok) try { Object.defineProperty(window, k, { value: undefined, configurable: true }); } catch {} }
  const $ = (id) => document.getElementById(id);
  const app = { emu: null, ready: false, paused: false, stats: { drawn: 0, steps: 0 } };
  const setting = (k, v) => { try { if (v === undefined) return localStorage.getItem("swos-" + k); localStorage.setItem("swos-" + k, v); } catch {} return null; };

  // ---- what is kept on this device
  const db = () => new Promise((yes, no) => { const r = indexedDB.open("swos", 1); r.onupgradeneeded = () => r.result.createObjectStore("f"); r.onsuccess = () => yes(r.result); r.onerror = () => no(r.error); });
  const store = async (mode, f) => { const d = await db(); return new Promise((yes, no) => { const t = d.transaction("f", mode), q = f(t.objectStore("f")); t.oncomplete = () => yes(q && q.result); t.onerror = t.onabort = () => no(t.error); }); };
  const keep = (k, v) => store("readwrite", (s) => s.put(v, k));
  const kept = (k) => store("readonly", (s) => s.get(k)).catch(() => null);
  const drop = (k) => store("readwrite", (s) => s.delete(k)).catch(() => {});
  // recent: where the game was left. quick: the last friendly, just before its kick-off. places: what is saved, without the states themselves.
  let disks = [], recent = null, quick = null, places = [];

  // ---- the three looks
  const LOOKS = ["classic", "hd", "enhanced"], NAMES = { classic: "Classic", hd: "HD", enhanced: "Enhanced" };
  const NOTES = {
    classic: "The Amiga’s own pixels, colours and 50 pictures a second.",
    hd: "Four times the detail in the original colours, moving as smoothly as your screen can.",
    enhanced: "HD with real grass, floodlights, soft shadows, richer colours and smoother running.",
  };
  let look = LOOKS.includes(setting("look")) ? setting("look") : "enhanced";
  let smooth = setting("motion") !== "off", wide = setting("wide") !== "off", sound = setting("sound") !== "off", money = setting("money") !== "off", mark = setting("mark") !== "off", help = ["off", "strong"].includes(setting("help")) ? setting("help") : "light";
  // The controls as the player likes them: Fire's size, how clearly it shows, where it is; how far the stick goes; which hand.
  const LIKES = { size: 100, show: 60, up: 0, side: 0, sense: 50, left: 0 };
  let likes = { ...LIKES };
  try { const got = JSON.parse(setting("likes") || "{}"); for (const k in LIKES) if (Number.isFinite(got[k])) likes[k] = got[k]; } catch {}
  function labels() {
    for (const b of document.querySelectorAll("[data-look]")) b.setAttribute("aria-pressed", b.dataset.look === look);
    for (const p of document.querySelectorAll(".lookNote")) p.textContent = NOTES[look];
    $("look").textContent = NAMES[look];
    $("motion").textContent = "Smooth motion: " + (look === "classic" ? "not in Classic" : smooth ? "on" : "off");
    $("motion").disabled = look === "classic";
    $("wide").textContent = "View: " + (wide ? "whole screen" : "original");
    $("money").textContent = "Career money: " + (money ? "unlimited" : "normal");
    $("mark").textContent = "Player marker: " + (mark ? "on" : "off");
    $("help").textContent = "Ball help: " + help;
    $("quick").hidden = $("again").hidden = !quick;
    if (quick) $("again").textContent = "Quick friendly: " + quick.title;
    $("sound").textContent = "Sound: " + (sound ? "on" : "off");
  }
  function setLook(l) { look = l; setting("look", l); pace.done = false; pace.ticks = pace.trial = 0; dirty = fresh = true; labels(); }

  // ---- the picture
  const { W, H } = Scene, LEFT = 20, TOP = 10, FW = 360, FH = 288;       // the game's 320 x 272, inside the Amiga's screen
  const canvas = $("screen"), view = View.create(canvas);
  const amiga = Amiga.create(() => app.emu.gameManager, () => (app.emu.gameManager.Module || app.emu.Module).HEAPU8);
  const stage = view && Stage.create(view, amiga.at);
  const raw = new Uint8Array(W * H * 4), rows = new Uint32Array(raw.buffer);
  let picture = new Uint32Array(W * H), other = new Uint32Array(W * H);
  let gl = null, seen = -1, dirty = true, fresh = true, detail = 1, box = { w: 1, h: 1, top: 0, side: 0 }, at = [0, 0, 1, 1];
  function grab() {
    const bound = gl.getParameter(gl.FRAMEBUFFER_BINDING), pack = gl.getParameter(gl.PACK_ALIGNMENT);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.pixelStorei(gl.PACK_ALIGNMENT, 4);
    gl.readPixels(LEFT, FH - TOP - H, W, H, gl.RGBA, gl.UNSIGNED_BYTE, raw);
    gl.bindFramebuffer(gl.FRAMEBUFFER, bound);
    gl.pixelStorei(gl.PACK_ALIGNMENT, pack);
    [picture, other] = [other, picture];
    for (let y = 0; y < H; ++y) picture.set(rows.subarray((H - 1 - y) * W, (H - y) * W), y * W);
    for (let i = 0; i < W * H; ++i) if (picture[i] !== other[i]) { dirty = fresh = true; break; }
  }
  let up = 0, mine = 0;
  // After each step of the emulator, however many there are to one picture of the phone's.
  function step() {
    if (!app.ready) return;
    const n = app.emu.gameManager.getFrameNum();
    if (n === seen) return;
    seen = n;
    ++app.stats.steps;
    grab();
    if (amiga.found) stage.step(n, picture);
    lead(n);
    if (money && !(n % 10)) amiga.money();
    if (n >= tapped.until && tapped.on) { tapped.on = false; held.tap = 0; send(); }
    // The first team picked is the player's: pressed once more, when Fire has been let go.
    if (amiga.found && !(n % 5)) friendly(n);
    if (sent[0] & FIRE) up = n;
    if (amiga.found && !(n & 1)) mine = amiga.mine() || mine;
    if (mine && n - up > 8) { if (amiga.menu) choose(mine); mine = 0; }
  }
  let shown = 0, wasMenu = -9999;
  function show(now) {
    if (!app.ready || view.lost || now === shown) return;           // once to each picture of the screen's
    shown = now;
    const again = stage.match && !!stage.replay;
    if (again === $("replay").hidden) $("replay").hidden = !again;
    const up = box.h > box.w, k = Math.min(3, devicePixelRatio || 1) * detail, w = Math.round(box.w * k), h = Math.round(box.h * k);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; dirty = true; }
    const l = LOOKS.indexOf(look);
    if (stage.show(now, { width: w, height: h, look: l, smooth, wide, mark, top: box.top * k, side: box.side * k })) { ++app.stats.drawn; dirty = fresh = true; return; }
    if (!dirty) return;
    // Menus and such: the whole picture, as large as it goes; upright, clear of the thumbs.
    const sy = Math.min(w / (W * View.ASPECT), (h - (up ? box.top * k : 0)) / H), pw = W * View.ASPECT * sy, ph = H * sy;
    if (amiga.menu) wasMenu = now;
    if (up && now - wasMenu < 600) {
      // Upright, a menu is made taller, for rows that a thumb can hit.
      const from = box.top * k + 6 * k, tall = Math.max(1, Math.min(1.7, (h * 0.655 - from) / ph));
      at = [(w - pw) / 2, from, pw, ph * tall];
    } else at = [(w - pw) / 2, up ? Math.max(box.top * k, h * 0.33 - ph / 2) : (h - ph) / 2, pw, ph];
    view.plain(new Uint8Array(picture.buffer), W, H, at, l, fresh, amiga.menu);
    app.at = at.map((x) => x / k);
    ++app.stats.drawn;
    dirty = fresh = false;
  }
  // If the phone can't keep up, a little less detail, where that turns out to help.
  const pace = { ticks: 0, from: 0, trial: 0, done: false };
  function watchPace(now) {
    if (pace.done || !app.ready || app.paused || !stage.match) { pace.ticks = 0; return; }
    // The middle one of 180: a stall now and then says nothing about the phone.
    if (!pace.ticks++) { pace.from = now; pace.all = []; return; }
    pace.all.push(now - pace.from); pace.from = now;
    if (pace.ticks <= 180) return;
    const each = pace.all.sort((a, b) => a - b)[90];
    pace.ticks = 0;
    if (pace.trial) { pace.done = true; if (each > pace.trial * 0.85) detail = 1; } else if (each > 24) { pace.trial = each; detail = 0.7; }
  }

  // The emulator's loop. The game keeps time by the clock, not by the screen: a phone that is hot or saving
  // power gives a page 30 pictures a second, and the steps missed are taken before the next picture.
  {
    const raf = window.requestAnimationFrame.bind(window), STEP = 1000 / 60;
    let inside = false, again = null, before = 0, owed = 0, cost = 8;
    window.requestAnimationFrame = (f) => {
      if (f.name !== "MainLoop_runner") return raf(f);
      if (inside) { again = f; return 0; }
      return raf((t) => {
        owed = Math.min(3, owed + (before ? Math.min(200, t - before) : STEP) / STEP);
        before = t;
        const from = performance.now();
        let next = f;
        inside = true;
        try {
          for (let n = 0; next && (n < 1 || owed >= 0.9 && n < 3 && performance.now() - from + cost < 22); ++n) {
            again = null;
            const g = next, at = performance.now();
            --owed;
            g(t);
            next = again;
            step();
            cost += (performance.now() - at - cost) * 0.1;
          }
        } finally { inside = false; }
        owed = Math.max(-1, Math.min(owed, 1));
        again = null;
        show(t);
        watchPace(t);
        if (next) window.requestAnimationFrame(next);
      });
    };
  }

  // ---- as big as it goes: what can be seen of the window, bars and notch allowed for
  let fitted = "";
  function fit() {
    const g = $("game"), v = window.visualViewport;
    if (g.hidden) return;
    if (scrollX || scrollY) scrollTo(0, 0);
    let x = 0, y = 0, w = innerWidth, h = innerHeight;
    if (v) { x = Math.max(0, v.offsetLeft); y = Math.max(0, v.offsetTop); w = v.width; h = v.height; }
    // On its side, Safari can lay its bar over the top without saying so. What is left is the least height a page can have.
    const least = $("least").offsetHeight, room = h - least;
    if ((!v || Math.abs(v.scale - 1) < 0.02) && innerWidth > innerHeight && matchMedia("(pointer:coarse)").matches && !document.fullscreenElement && !standalone() && room > 4 && room < 140) { y += room; h = least; }
    const now = [x, y, w, h].join();
    if (now === fitted) return;
    fitted = now;
    Object.assign(g.style, { left: x + "px", top: y + "px", right: "auto", bottom: "auto", width: w + "px", height: h + "px" });
    const pad = getComputedStyle($("safe"));
    box = { w, h, top: parseFloat(pad.paddingTop) || 0, side: Math.max(parseFloat(pad.paddingLeft) || 0, parseFloat(pad.paddingRight) || 0) };
    placeFire();
    dirty = true;
  }
  const standalone = () => navigator.standalone || matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches;
  for (const o of [window, window.visualViewport]) if (o) for (const e of ["resize", "scroll", "orientationchange", "pageshow"]) o.addEventListener(e, () => { fit(); setTimeout(fit, 150); setTimeout(fit, 700); });
  setInterval(fit, 500);                                       // Safari doesn't always say when its bars move

  // ---- the controls: bits in, the emulator's joystick out
  const UP = 1, DOWN = 2, LEFTWARD = 4, RIGHT = 8, FIRE = 16, INPUTS = [[FIRE, 0], [UP, 4], [DOWN, 5], [LEFTWARD, 6], [RIGHT, 7]];
  const held = { stick: 0, a: 0, keys: 0, tap: 0 }, pads = [0, 0], sent = [0, 0], since = [{}, {}];
  const KEYS = { ArrowUp: UP, ArrowDown: DOWN, ArrowLeft: LEFTWARD, ArrowRight: RIGHT, KeyW: UP, KeyS: DOWN, KeyA: LEFTWARD, KeyD: RIGHT, KeyZ: FIRE, KeyX: FIRE, Space: FIRE, Enter: FIRE };
  function send() {
    if (!app.ready || app.paused) return;
    const now = performance.now();
    [held.stick | held.a | held.keys | held.tap | pads[0], pads[1]].forEach((want, port) => {
      if ((want & 3) === 3) want &= ~3;
      if ((want & 12) === 12) want &= ~12;
      if (!port) { wanted = want; if (led && (want & 15) === led.from) want = want & ~15 | led.to; }
      for (const [bit, input] of INPUTS) {
        const on = !!(want & bit), was = !!(sent[port] & bit);
        // A tap shorter than the game's look at the stick still counts. A turn, though, is whole at once: nothing of the old way stays.
        if (on === was || was && now - since[port][bit] < 45 && (bit === FIRE || !(want & 15))) continue;
        sent[port] ^= bit;
        since[port][bit] = now;
        app.emu.gameManager.simulateInput(port, input, on ? 1 : 0);
      }
    });
  }
  const letGo = () => { held.stick = held.a = held.keys = held.tap = 0; };
  // Eight ways. The way it is going holds on a little past its edge, so a thumb near an edge doesn't flicker.
  const EIGHT = [RIGHT, RIGHT | DOWN, DOWN, DOWN | LEFTWARD, LEFTWARD, LEFTWARD | UP, UP, UP | RIGHT];
  function ways(x, y, dead, was = 0, hold = 0.62) {
    if (Math.hypot(x, y) < (was ? dead * 0.7 : dead)) return 0;
    const turn = Math.atan2(y, x) / (Math.PI / 4), i = EIGHT.indexOf(was);
    if (i >= 0) { const off = Math.abs((turn - i + 12) % 8 - 4); if (off < hold) return was; }
    return EIGHT[Math.round(turn) & 7];
  }
  // ---- help with reaching the ball
  // The man takes that one of the eight ways that leads to where he can first meet the ball, or the opponent who has it.
  // Light: when he is sent roughly there, and one way over at most. Strong: whatever the stick says, from anywhere,
  // as long as the ball is moving. Never with the ball, nor right after a kick, whose bend is the stick's.
  let wanted = 0, led = null, ball = null, trail = [], quiet = 0, theirs = -99, kicked = 0, kicker = 0;
  function lead(n) {
    const was = ball, from = wanted & 15, i = EIGHT.indexOf(from), strong = help === "strong", old = led;
    ball = help !== "off" && stage?.match && !stage.replay ? stage.scene.chase() : null;
    led = null;
    if (!ball) { trail = []; return; }
    const dx = ball.bx - ball.x, dy = ball.by - ball.y, far = Math.hypot(dx, dy), near = ball.has || !ball.theirs && far < 5;
    if (wanted & FIRE && (near || n < quiet) && n >= kicked) { kicked = n + 45; kicker = ball.p; }
    if (near) quiet = n + (strong ? 6 : 12);
    // A pass on its way to another man of ours: he may go to meet it once the bend is over.
    if (strong && ball.p !== kicker && kicked - n < 25) kicked = Math.min(kicked, n);
    if (!was || near) trail = [];
    if (!was || !(strong && ball.theirs && !near) && (n < kicked || n < quiet) || !strong && ball.bz > 14) return;
    let vx = ball.bx - was.bx, vy = ball.by - was.by, fast = Math.hypot(vx, vy);
    if (fast > 12 || ball.theirs !== was.theirs) trail = [];                // put there by the game, or a new man has it
    trail.push([ball.bx, ball.by]); if (trail.length > 7) trail.shift();
    // Our own half with the ball theirs: he is to be cut off, so our man is to be there before him.
    // The same for a pass between two of them.
    if (ball.theirs) theirs = n; else if (near) theirs = -99;
    const guard = strong && n - theirs < 60 && Math.abs(ball.by - ball.goal) < 320;
    if (!strong && far > 90 || fast > 12) return;
    // An opponent keeps to his line: his last six steps together tell it far better than the last one, for the ball hops at his feet.
    if (strong && ball.theirs && trail.length > 2) {
      const k = trail.length - 1; vx = (ball.bx - trail[0][0]) / k; vy = (ball.by - trail[0][1]) / k; fast = Math.hypot(vx, vy);
    }
    if (i < 0 && (!strong || fast < 0.2)) return;                            // a ball lying still is nobody's to run at unasked
    // Where he can first meet it: he runs about 2.1 a step, and a loose ball loses 0.02 of its speed at each.
    // Cutting off, he is to be there a little before it.
    const early = guard && ball.theirs && far > 16 ? 8 : -4;
    let t = 0, tx = dx, ty = dy, v = fast;
    while (Math.hypot(tx, ty) > 2.1 * t - early) {
      if (++t > 70) {
        if (!strong) return;
        // Not to be caught: back between the ball and our goal.
        if (guard) { tx = dx + vx * 25; ty = dy + vy * 25; tx += (336 - ball.x - tx) * 0.4; ty += (ball.goal - ball.y - ty) * 0.4; }
        break;
      }
      if (fast && (ball.theirs || (v = Math.max(0, v - 0.02)))) { tx += vx / fast * v; ty += vy / fast * v; }
    }
    const turn = Math.atan2(ty, tx) / (Math.PI / 4), away = (k) => ((turn - k + 12) % 8 + 8) % 8 - 4;   // in eighths of a turn
    if (i >= 0 && Math.abs(away(i)) > (strong ? fast < 0.2 ? 2.6 : 9 : 1.7)) return;         // he is being sent elsewhere
    // The way taken already holds on a little past its edge.
    let k = old && old.from === from ? EIGHT.indexOf(old.to) : i;
    if (k < 0 || Math.abs(away(k)) > 0.58) k = Math.round(turn) & 7;
    if (!strong && i >= 0 && k !== i) k = i + (away(i) > 0 ? 1 : -1) & 7;
    if (k !== i) led = { from, to: EIGHT[k] };
  }
  // A menu's buttons: the game's own cursor follows the finger, and letting go presses Fire there.
  const tapped = { on: false, until: 0, finger: null, button: 0 };
  function touching(e) {
    const button = tapped.finger === null ? buttonAt(e) : 0;
    if (!button) return false;
    tapped.finger = e.pointerId; tapped.button = button;
    amiga.choose(button); tip(e);
    return true;
  }
  addEventListener("pointermove", (e) => {
    if (e.pointerId !== tapped.finger) return;
    const button = buttonAt(e);
    if (button && button !== tapped.button) amiga.choose(tapped.button = button);
    tip(e);
  });
  addEventListener("pointerup", (e) => { if (e.pointerId === tapped.finger) { tapped.finger = null; tip(); if (app.ready && !app.paused) choose(tapped.button); } });
  addEventListener("pointercancel", (e) => { if (e.pointerId === tapped.finger) { tapped.finger = null; tip(); } });
  // What the finger covers, said above it.
  function tip(e) {
    const words = e ? amiga.label(tapped.button) : "", t = $("tip");
    t.hidden = words.length < 2;
    if (t.hidden) return;
    t.textContent = words;
    const b = $("game").getBoundingClientRect(), w = t.offsetWidth / 2 + 6;
    t.style.left = Math.max(w, Math.min(b.width - w, e.clientX - b.left)) + "px";
    t.style.top = Math.max(box.top + 48, e.clientY - b.top - 34) + "px";
  }
  function buttonAt(e) {
    if (!app.ready || stage.match || !app.at) return 0;
    const b = $("game").getBoundingClientRect(), [l, t, w, h] = app.at;
    return amiga.button((e.clientX - b.left - l) / w * W, (e.clientY - b.top - t) / h * H);
  }
  function choose(button) {
    amiga.choose(button);
    tapped.on = true; tapped.until = app.emu.gameManager.getFrameNum() + 9;
    setTimeout(() => { held.tap = FIRE; send(); }, 40);
  }
  const turned = [0, 0];
  setInterval(() => {
    let i = 0;
    pads[0] = pads[1] = 0;
    for (const p of navigator.getGamepads?.() ?? []) {
      if (!p || i > 1) continue;
      const b = (n) => p.buttons[n]?.pressed;
      pads[i++] = (turned[i - 1] = ways(p.axes[0] || 0, p.axes[1] || 0, 0.35, turned[i - 1])) | (b(12) && UP) | (b(13) && DOWN) | (b(14) && LEFTWARD) | (b(15) && RIGHT) | ((b(0) || b(1) || b(2) || b(7)) && FIRE);
      if (pads[0]) $("game").classList.add("keys");
      if (b(9) && !app.start) { app.start = true; if (app.paused) resume(); else pause(); } else if (!b(9)) app.start = false;
    }
    send();
  }, 8);
  {
    const zone = $("stick"), ring = $("ring"), REACH = 135, calm = () => 1 - likes.sense / 100;
    let finger = null, cx = 0, cy = 0, px = 0, py = 0, next = 0, since = 0;
    // The less sensitive, the further past its edge a way holds on, and the longer a small turn must last to count.
    // Starting, stopping and turning by more than one place are never kept waiting.
    const steer = () => {
      const c = calm(), was = held.stick, now = performance.now(), to = ways(px, py, 35 + 15 * c, was, 0.62 + 0.23 * c);
      const step = (EIGHT.indexOf(to) - EIGHT.indexOf(was) + 8) % 8;
      if (to !== next) { next = to; since = now; }
      if (was && to && (step === 1 || step === 7) && now - since < 90 * c) return;
      held.stick = to;
      show();
    };
    setInterval(() => { if (finger !== null && next !== held.stick) { steer(); send(); } }, 8);
    $("steer").hidden = setting("steered") === "yes";
    const move = (e) => {
      let x = e.clientX - cx, y = e.clientY - cy;
      const d = Math.hypot(x, y);
      // Pushed past its reach, the stick comes along, so turning back is quick.
      if (d > REACH) { cx += x * (1 - REACH / d); cy += y * (1 - REACH / d); x *= REACH / d; y *= REACH / d; }
      const b = zone.getBoundingClientRect();
      Object.assign(ring.style, { left: cx - b.left + "px", top: cy - b.top + "px" });
      px = x; py = y;
      steer();
    };
    // The knob clicks into the way it gives.
    const show = () => {
      const i = EIGHT.indexOf(held.stick), a = i * Math.PI / 4;
      ring.style.setProperty("--x", (i < 0 ? 0 : Math.cos(a) * 34) + "px");
      ring.style.setProperty("--y", (i < 0 ? 0 : Math.sin(a) * 34) + "px");
      if (held.stick && !$("steer").hidden) { $("steer").hidden = true; setting("steered", "yes"); }
      send();
    };
    const drop = () => { finger = null; held.stick = next = 0; ring.hidden = true; send(); };
    zone.addEventListener("pointerdown", (e) => {
      $("game").classList.remove("keys");
      if (touching(e)) return;
      finger = e.pointerId; cx = e.clientX; cy = e.clientY; ring.hidden = false;
      try { zone.setPointerCapture(finger); } catch {}
      move(e);
    });
    zone.addEventListener("pointermove", (e) => { if (e.pointerId === finger) move(e); });
    for (const t of ["pointerup", "pointercancel", "lostpointercapture"]) zone.addEventListener(t, (e) => { if (e.pointerId === finger) drop(); });
    const right = $("fire"), fingers = new Set();
    const fire = () => { held.a = fingers.size ? FIRE : 0; $("a").classList.toggle("on", !!fingers.size); send(); };
    right.addEventListener("pointerdown", (e) => {
      $("game").classList.remove("keys");
      if (touching(e)) return;
      fingers.add(e.pointerId); try { right.setPointerCapture(e.pointerId); } catch {}
      fire();
    });
    for (const t of ["pointerup", "pointercancel", "lostpointercapture"]) right.addEventListener(t, (e) => { fingers.delete(e.pointerId); fire(); });
    // iOS doesn't always say that a finger has gone: every touch is checked against the fingers really there.
    const check = (e) => {
      const on = (z) => [...e.touches].filter((t) => z.contains(t.target)).length;
      if (finger !== null && !on(zone)) drop();
      if (fingers.size && !on(right)) { fingers.clear(); fire(); }
    };
    for (const t of ["touchstart", "touchend", "touchcancel"]) document.addEventListener(t, check, { capture: true, passive: true });
    for (const z of [zone, right]) for (const t of ["touchstart", "touchmove"]) z.addEventListener(t, (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
    for (const t of ["blur", "pagehide", "orientationchange"]) addEventListener(t, () => { fingers.clear(); fire(); drop(); letGo(); });
  }
  for (const type of ["keydown", "keyup"]) window.addEventListener(type, (e) => {
    if ($("game").hidden) return;
    if (type === "keydown" && e.code === "Escape" && !e.repeat) { if (app.paused) resume(); else pause(); return; }
    const bit = KEYS[e.code];
    if (!bit || app.paused) return;
    e.preventDefault();
    $("game").classList.add("keys");
    if (type === "keydown") held.keys |= bit; else held.keys &= ~bit;
    send();
  });

  // ---- sound
  // iOS lets a page be heard only through an AudioContext woken by a finger. So the one there is gets made
  // when Play is touched, and the emulator, which asks for one much later, is handed that.
  const Context = window.AudioContext || window.webkitAudioContext;
  let ears = null, hush = null, clock = [0, 0];
  if (Context) window.AudioContext = window.webkitAudioContext = new Proxy(Context, {
    construct: (C, [o]) => ears && ears.state !== "closed" && (!o?.sampleRate || o.sampleRate === ears.sampleRate) ? ears : (ears = new C(...(o ? [o] : []))),
  });
  function listen() {
    try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch {}     // heard with the ring switch on silent
    try {
      ears ??= new Context({ sampleRate: 44100 });
      ears.resume().catch(() => {});
      const s = ears.createBufferSource();
      s.buffer = ears.createBuffer(1, 1, 44100); s.connect(ears.destination); s.start();
    } catch {}
    // The line above isn't enough on older iOS, or for a page inside another: the ring switch silences all but
    // media there. A silent track, playing, makes the page count as that.
    if (/iP(hone|ad|od)|Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1) try {
      if (!hush) {
        const n = 8000, b = new DataView(new ArrayBuffer(44 + n)), t = (at, w) => [...w].forEach((c, k) => b.setUint8(at + k, c.charCodeAt(0)));
        t(0, "RIFF"); b.setUint32(4, 36 + n, true); t(8, "WAVEfmt "); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
        b.setUint32(24, 8000, true); b.setUint32(28, 8000, true); b.setUint16(32, 1, true); b.setUint16(34, 8, true); t(36, "data"); b.setUint32(40, n, true);
        for (let k = 0; k < n; ++k) b.setUint8(44 + k, 128);
        hush = new Audio(URL.createObjectURL(new Blob([b], { type: "audio/wav" })));
        hush.loop = true;
      }
      hush.play().catch(() => {});
    } catch {}
  }
  // After a call, Siri or another app, the sound can be stopped, or say it is running and stand still.
  function wake() {
    if (!ears) return;
    if (hush?.paused && !app.paused) hush.play().catch(() => {});
    if (ears.state !== "running") { clock = [0, 0]; ears.resume().catch(() => {}); return; }
    const now = performance.now();
    if (clock[0] && now - clock[0] < 400) return;
    if (clock[0] && ears.currentTime === clock[1]) { ears.suspend().catch(() => {}); ears.resume().catch(() => {}); }
    clock = [now, ears.currentTime];
  }
  const tellSound = (on) => { app.emu.muted = !on; app.emu.setVolume(on ? 0.7 : 0); };
  for (const t of ["pointerdown", "touchend", "click", "keydown"]) document.addEventListener(t, () => { if (app.emu) wake(); }, { capture: true, passive: true });

  // ---- the menu
  function pause() {
    if (!app.ready || app.paused) return;
    letGo(); pads[0] = pads[1] = 0; send();
    for (const [bit, input] of INPUTS) for (const port of [0, 1]) if (sent[port] & bit) app.emu.gameManager.simulateInput(port, input, 0);
    sent[0] = sent[1] = 0;
    app.paused = true;
    app.emu.gameManager.toggleMainLoop(0);
    if (sound) tellSound(false);
    hush?.pause();
    $("note").textContent = "";
    sheet("main");
    $("menu").hidden = false;
    recent = here();
    keep("recent", recent).catch(() => {});     // the phone may close the page: go on from here next time
    $("resume").focus({ preventScroll: true });
  }
  function resume() {
    if (!app.paused) return;
    app.paused = false;
    $("menu").hidden = true;
    seen = -1; dirty = true;
    wake();
    if (sound) tellSound(true);
    app.emu.gameManager.toggleMainLoop(1);
  }
  const goTo = (state) => { stage.forget(); app.emu.gameManager.loadState(state); };
  const toggle = (id, f) => $(id).addEventListener("click", () => { f(); labels(); });
  for (const b of document.querySelectorAll("[data-look]")) b.addEventListener("click", () => setLook(b.dataset.look));
  $("look").addEventListener("click", () => setLook(LOOKS[(LOOKS.indexOf(look) + 1) % 3]));
  toggle("motion", () => { smooth = !smooth; setting("motion", smooth ? "on" : "off"); });
  toggle("wide", () => { wide = !wide; setting("wide", wide ? "on" : "off"); });
  toggle("money", () => { money = !money; setting("money", money ? "on" : "off"); });
  toggle("sound", () => { sound = !sound; setting("sound", sound ? "on" : "off"); });
  $("pause").addEventListener("click", pause);
  $("resume").addEventListener("click", resume);
  toggle("help", () => { help = { strong: "light", light: "off", off: "strong" }[help]; setting("help", help); led = null; });
  toggle("mark", () => { mark = !mark; setting("mark", mark ? "on" : "off"); });
  $("restart").addEventListener("click", async () => { await setAside(); goTo(app.menu); resume(); });
  $("quick").addEventListener("click", async () => { await setAside(); goTo(quick.state); resume(); kickOff(); });

  // The menu's pages: the main one, the saved places, the controls.
  function sheet(name) {
    for (const s of document.querySelectorAll("[data-sheet]")) s.hidden = s.dataset.sheet !== name;
    $("menu").className = name;
    if (name === "saves") list();
  }
  for (const b of document.querySelectorAll("[data-open]")) b.addEventListener("click", () => sheet(b.dataset.open));

  // ---- saved places: four that you choose, and the last one that a new start would have lost
  const SLOTS = 4, ASIDE = 4;
  function here() {
    const teams = amiga.teams(), small = document.createElement("canvas"), all = document.createElement("canvas");
    all.width = W; all.height = H; small.width = 128; small.height = 102;
    let pic = "";
    try {
      all.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(picture.buffer.slice(0)), W, H), 0, 0);
      small.getContext("2d").drawImage(all, 0, 0, 128, 102);
      pic = small.toDataURL("image/jpeg", 0.8);
    } catch {}
    const title = stage.match && teams ? teams.map((t) => t.name).join(" v ") : (amiga.balance() | 0) !== 0x55555555 && amiga.balance() ? "Career" : "Game menus";
    return { core: CORE, state: app.emu.gameManager.getState().slice(), title, when: Date.now(), pic };
  }
  async function put(i, p) {
    const { state, ...about } = p, before = places[i];
    places[i] = about;
    try { await keep("place" + i, state); await keep("places", places); return true; } catch { places[i] = before; return false; }
  }
  // Before the game starts afresh: where it was is kept, so that a career is never lost to a friendly.
  const setAside = async () => { if (recent?.state && recent.title !== "Game menus") await put(ASIDE, recent); };
  const when = (t) => new Date(t).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  function list() {
    const rows = [];
    for (let i = 0; i <= ASIDE; ++i) {
      const p = places[i], old = p && p.core !== CORE, row = document.createElement("div"), pic = document.createElement(p?.pic ? "img" : "i"), words = document.createElement("p");
      if (i === ASIDE && !p) continue;
      row.className = "slot";
      if (p?.pic) { pic.src = p.pic; pic.alt = ""; }
      const b = document.createElement("b"), s = document.createElement("span");
      b.textContent = p ? p.title : "Empty";
      s.textContent = i === ASIDE ? "Kept before the last new start, " + when(p.when) : p ? when(p.when) : "Place " + (i + 1);
      words.append(b, s);
      row.append(pic, words);
      const button = (text, f, off) => { const x = document.createElement("button"); x.textContent = text; x.disabled = !!off; x.addEventListener("click", () => f(x)); row.append(x); };
      if (i < SLOTS) button("Save", async (x) => {
        if (places[i] && !x.dataset.sure) { x.dataset.sure = 1; x.textContent = "Replace?"; return; }
        x.disabled = true;
        const ok = await put(i, recent);
        list();
        $("saved").textContent = ok ? "Saved in place " + (i + 1) : "The browser would not store it";
      });
      button("Open", async () => {
        const state = await kept("place" + i);
        if (!state) { $("saved").textContent = "This place can't be read any more"; return; }
        goTo(state); resume();
      }, !p || old);
      rows.push(row);
    }
    $("slots").replaceChildren(...rows);
    $("saved").textContent = "";
  }

  // ---- a quick friendly: the last one's two teams again, from the screen before its kick-off
  let chosen = false, ready2 = null, asked = 0;        // chosen: on the way from the choice of teams to the line-up
  function friendly(n) {
    if (stage.match) {
      if (ready2) {
        const teams = amiga.teams();
        if (!teams) return;
        if (teams.some((t) => t.who)) { quick = { core: CORE, state: ready2, title: teams.map((t) => t.name).join(" v ") }; keep("quick", quick).catch(() => {}); labels(); }
        ready2 = null;
      }
      asked = 0;
      return;
    }
    const s = amiga.screen();
    if (asked) {
      if (s !== "squad") { if (n - asked > 400) asked = 0; return; }
      if (n < asked) return;
      const ok = amiga.ok();
      if (ok) { asked = 0; choose(ok); }
      return;
    }
    if (s === "friendly") { chosen = true; ready2 = null; }
    else if (s === "main") { chosen = false; ready2 = null; }
    else if (s === "squad" && chosen) { chosen = false; ready2 = app.emu.gameManager.getState().slice(); }
  }
  // A moment of its own each time, so that no two are the same match.
  function kickOff() { chosen = false; ready2 = null; asked = app.emu.gameManager.getFrameNum() + 20 + Math.floor(Math.random() * 45); }

  // ---- the controls, to taste
  function placeFire() {
    const g = $("game"), a = $("a"), up = box.h > box.w, half = box.w / 2, size = (up ? 112 : 92) * likes.size / 100, r = size / 2;
    g.classList.toggle("left", !!likes.left);
    // From the outer edge of its half, and from the bottom; clear of the two buttons there.
    const pad = getComputedStyle($("safe")), edge = parseFloat(likes.left ? pad.paddingLeft : pad.paddingRight) || 0, foot = parseFloat(pad.paddingBottom) || 0;
    const far = half - r - 4, low = up ? r + foot + 66 : r + Math.max(8, foot), high = box.h - r - (up ? box.top + 8 : 122);
    let x = up ? half / 2 : r + Math.max(14, edge), y = up ? box.h * 0.34 - 56 : r + Math.max(20, foot);
    x += likes.side / 100 * (half - size); y += likes.up / 100 * (box.h * 0.4);
    x = Math.max(r + Math.max(4, edge), Math.min(far, x)); y = Math.max(low, Math.min(Math.max(low, high), y));
    Object.assign(a.style, { width: size + "px", height: size + "px", fontSize: size / 5 + "px", top: "auto", bottom: y - r + "px", left: likes.left ? x - r + "px" : "auto", right: likes.left ? "auto" : x - r + "px", opacity: likes.show / 100 });
  }
  function likesShown() {
    for (const i of document.querySelectorAll("[data-like]")) i.value = likes[i.dataset.like];
    $("hand").textContent = likes.left ? "Fire on the left, stick on the right" : "Stick on the left, Fire on the right";
    placeFire();
  }
  const like = (k, v) => { likes[k] = v; setting("likes", JSON.stringify(likes)); likesShown(); };
  for (const i of document.querySelectorAll("[data-like]")) i.addEventListener("input", () => like(i.dataset.like, +i.value));
  $("hand").addEventListener("click", () => like("left", likes.left ? 0 : 1));
  $("usual").addEventListener("click", () => { likes = { ...LIKES }; like("left", 0); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) pause(); });

  $("swap").addEventListener("click", () => { app.side = app.side ? 0 : 1; app.emu.gameManager.setCurrentDisk(app.side); $("note").textContent = "Disk " + (app.side + 1) + " is in the drive"; });

  // ---- the player's files
  const problem = (t) => { $("problem").hidden = !t; $("problem").textContent = t || ""; };
  const both = () => disks.length === 2;
  function ready() {
    $("play").textContent = both() ? recent ? "Continue" : "Start" : disks.length ? "Choose disk " + (disks[0].side === 1 ? 2 : 1) : "Choose your game";
    $("anew").hidden = !(both() && recent);
    $("hint").hidden = both();
    $("gameState").textContent = both() ? "Both disks are ready" : disks.length ? "Disk " + disks[0].side + " is ready. Now choose the other one." : "";
  }
  $("gameFile").addEventListener("change", async (e) => {
    const files = [...e.target.files];
    if (!files.length) return;
    problem();
    $("play").disabled = true;
    try {
      let got = [];
      for (let i = 0; i < files.length; ++i) got.push(...await Files.disks(files[i].name, new Uint8Array(await files[i].arrayBuffer()), async (p) => {
        $("gameState").textContent = "Reading the disks: " + Math.round((i + p) / files.length * 100) + "%";
        await new Promise((r) => setTimeout(r));
      }));
      // Disks nobody can tell apart are taken in the order of their names.
      got.sort((a, b) => a.name.localeCompare(b.name));
      if (got.length === 2 && got.some((d) => !d.side)) got.forEach((d, i) => { d.side = i + 1; });
      const have = both() ? [] : disks, one = (n) => got.find((d) => d.side === n) || have.find((d) => d.side === n);
      const now = [one(1), one(2)].filter(Boolean);
      if (!now.length) throw new Error("That doesn't look like Sensible World of Soccer: this page needs its two Amiga disks.");
      disks = now;
      recent = quick = null; places = [];
      for (const k of ["menu", "recent", "quick", "places", "place", "place0", "place1", "place2", "place3", "place4"]) await drop(k);
      labels();
      let stored = true;
      await keep("disks", disks).catch(() => { stored = false; });
      ready();
      if (!stored) $("gameState").textContent += ". The browser would not store them, so choose them again next time.";
      navigator.storage?.persist?.().catch(() => {});
    } catch (x) { ready(); problem(x.message); }
    $("play").disabled = false;
    e.target.value = "";
  });
  $("change").addEventListener("click", () => $("gameFile").click());
  $("play").addEventListener("click", () => { if (both()) launch(recent?.state); else $("gameFile").click(); });
  $("anew").addEventListener("click", async () => { await setAside(); launch(null); });
  $("again").addEventListener("click", async () => { if (!both()) return; await setAside(); await launch(quick.state, true); });

  // ---- the emulator
  const script = (src) => new Promise((yes, no) => { const s = document.createElement("script"); s.src = src; s.onload = yes; s.onerror = () => no(new Error("Could not load " + src + ".")); document.head.append(s); });
  const done = (part, text) => { $("done").style.setProperty("--done", part); if (text) $("waitText").textContent = text; };
  async function bytes(url, total) {
    const r = await fetch(url);
    if (!r.ok) throw new Error("Could not load " + url + ".");
    if (!r.body) return new Uint8Array(await r.arrayBuffer());
    const from = r.body.getReader(), parts = [];
    let n = 0;
    for (;;) { const { done: end, value } = await from.read(); if (end) break; parts.push(value); n += value.length; done(0.4 * Math.min(1, n / total)); }
    const out = new Uint8Array(n);
    let to = 0;
    for (const p of parts) { out.set(p, to); to += p.length; }
    return out;
  }
  const CORE = "puae-4";                                       // a saved place only fits the core that made it
  async function launch(from, friendlyToo) {
    problem();
    if (!view) return problem("This browser can't draw the game: it needs WebGL 2 (iOS 15 or newer).");
    $("play").disabled = $("anew").disabled = $("again").disabled = true;
    listen();
    if (!standalone() && matchMedia("(pointer:coarse)").matches) document.documentElement.requestFullscreen?.({ navigationUI: "hide" }).catch(() => {});
    $("setup").hidden = true;
    $("game").hidden = false;
    document.documentElement.style.overflow = "hidden";
    document.body.style.background = "#000";
    fit();
    try {
      // The first disk's own check needs a drive at its true speed; play() turns it up after that.
      // Blits are finished at once: the game unpacks files where it has just drawn, without waiting for the
      // drawing to end, and on this Amiga the two would otherwise meet and spoil the larger leagues.
      const options = { puae_immediate_blits: "immediate", puae_kickstart: "aros", puae_model: "A500", puae_chipmem_size: "2", puae_crop: "disabled", puae_video_resolution: "lores", puae_video_vresolution: "single", puae_video_aspect: "1:1", puae_floppy_speed: "100", puae_floppy_sound: "100", puae_floppy_multidrive: "disabled" };
      const [wasm, menu] = await Promise.all([bytes("core/puae_libretro.wasm", 29117837), kept("menu")]);
      const css = document.createElement("link");
      css.rel = "stylesheet"; css.href = "ejs/emulator.css";
      document.head.append(css);
      for (const f of ["emulator", "nipplejs", "shaders", "storage", "gamepad", "GameManager", "compression"]) await script("ejs/src/" + f + ".js");
      await script("core/puae_libretro.js");
      const runtime = window.EJS_Runtime, P = EmulatorJS.prototype;
      window.EJS_Runtime = (o) => { o.wasmBinary = wasm; return runtime(o); };
      P.downloadGameCore = function () {
        this.defaultCoreOpts = { supportsMouse: true, file: "PUAE/PUAE.opt", settings: options };
        this.extensions = ["m3u"]; this.coreName = "puae"; this.saveFileExt = "nvr"; this.repository = "https://github.com/EmulatorJS/libretro-uae"; this.enableMouseLock = false;
        this.initModule(wasm);
      };
      P.checkForUpdates = () => {};
      EJS_GameManager.prototype.getDiskCount = () => 1;        // the page changes the disks itself
      if (!window.indexedDB) EJS_GameManager.prototype.mountFileSystems = async function () { this.mkdir("/data"); this.mkdir("/data/saves"); };
      const names = disks.map((d, i) => "disk" + (i + 1) + "." + d.ext), list = new TextEncoder().encode(names.join("\n") + "\n");
      P.checkCompression = async (d, m, each) => { disks.forEach((x, i) => each(names[i], x.data)); each("SWOS.m3u", list); return {}; };
      // Keep each drawn frame readable.
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (t, o) { return getContext.call(this, t, /webgl/.test(t) && this !== canvas ? { ...o, preserveDrawingBuffer: true } : o); };
      done(0.4, "Starting the Amiga");
      const emu = app.emu = window.EJS_emulator = new EmulatorJS("#gamebox", {
        gameUrl: new File([list], "SWOS.m3u"), gameName: "SWOS", dataPath: "ejs/", system: "puae", startOnLoad: true, threads: false,
        disableLocalStorage: true, disableDatabases: true, color: "#e4002b", backgroundColor: "#000", defaultControllers: { 0: {}, 1: {}, 2: {}, 3: {} },
        defaultOptions: { ...options, "save-state-location": "browser" },
        buttonOpts: { netplay: false, cheat: false, cacheManager: false, screenshot: false, screenRecord: false, saveSavFiles: false, loadSavFiles: false }, shaders: {},
      });
      emu.on("start", () => {
        emu.canvas.width = FW; emu.canvas.height = FH;
        gl = emu.canvas.getContext("webgl2") || emu.canvas.getContext("webgl");
        emu.setVolume(0);
        boot(menu && menu.core === CORE ? menu.state : null, from, friendlyToo);
      });
    } catch (e) { console.error(e); failed(e.message); }
  }
  function failed(text) {
    $("waitText").textContent = text + " Reload the page to try again.";
    $("done").hidden = true;
  }

  // From power on to the main menu, as fast as it goes: once. After that the menu is kept, and comes at once.
  const LOGO = 4700, MENU = 9000, LIMIT = 20000;               // frames: the first logo; about when the menu is there; no longer than this
  function boot(menu, last, friendlyToo) {
    const gm = app.emu.gameManager;
    if (menu) {
      gm.loadState(menu);
      const from = gm.getFrameNum();
      const t = setInterval(() => {
        if (Math.abs(gm.getFrameNum() - from) < 8) return;
        clearInterval(t);
        if (!amiga.find()) { drop("menu"); return boot(null, last, friendlyToo); }
        app.side = 1;
        if (last) gm.loadState(last);
        play(menu);
        if (friendlyToo) kickOff();
      }, 30);
      return;
    }
    gm.setFastForwardRatio(0);
    gm.toggleFastForward(1);
    // Fire goes past the credits and the title, until the game asks for its second disk.
    let pressed = LOGO, down = false, looked = 0, second = false, there = 0;
    const press = (on, n) => { down = on; pressed = n; gm.simulateInput(0, 0, on ? 1 : 0); };
    const t = setInterval(() => {
      const n = gm.getFrameNum();
      done(0.4 + 0.6 * Math.min(1, n / MENU), "Loading from the floppies, this once");
      if (down ? n - pressed > 9 : !second && n - pressed > 110) press(!down, n);
      if (n < LOGO || n - looked < 24) return;
      looked = n;
      const s = amiga.stage();
      if (s === "disk 2" && !second) { second = true; app.side = 1; gm.setCurrentDisk(1); if (down) press(false, n); }
      if (s === "menu") {
        there ||= n;
        if (n - there < 60) return;
        clearInterval(t);
        gm.toggleFastForward(0);
        if (amiga.find()) amiga.tidy();
        const state = gm.getState().slice();
        keep("menu", { core: CORE, state }).catch(() => {});
        play(state);
        if (last) gm.loadState(last);
        if (friendlyToo) kickOff();
        return;
      }
      // Another version of the disks, perhaps: hand it over as it is.
      if (n > LIMIT) { clearInterval(t); gm.toggleFastForward(0); if (down) press(false, n); $("swap").hidden = false; play(gm.getState().slice()); }
    }, 20);
  }
  function play(menu) {
    app.menu = menu;
    app.ready = true;
    app.emu.gameManager.setVariable("puae_floppy_speed", "800");       // shorter waits for the disk; the game's own pace is not touched
    tellSound(sound);
    $("wait").hidden = true;
    stage.forget();
    fit();
  }

  labels(); likesShown();
  $("home").hidden = !!standalone();
  Promise.all([kept("disks"), kept("recent"), kept("quick"), kept("places"), kept("place")]).then(async ([d, r, q, p, one]) => {
    if (!d || disks.length) return;
    disks = d; places = p || [];
    recent = r && r.core === CORE ? { title: "Where you were", when: Date.now(), pic: "", ...r } : null;
    quick = q && q.core === CORE ? q : null;
    if (one && !p && await put(0, { core: CORE, state: one, title: "Saved place", when: Date.now(), pic: "" })) drop("place");      // from before there were four
    ready(); labels();
  });
  if ("serviceWorker" in navigator && /^http/.test(location.protocol) && !/claude/.test(location.hostname)) navigator.serviceWorker.register("sw.js").catch(() => {});
  return Object.defineProperty(Object.assign(app, { setLook, stage, amiga, view, held, get picture() { return picture; } }), "led", { get: () => led });
})();
window.App = App;
