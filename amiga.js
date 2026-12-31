// The game's own memory: where it is inside the emulator, which menu is open and what can
// be chosen there, and the bank balance. Nothing here touches the speed or the play.
"use strict";
const Amiga = (() => {
  const SLOW = 0xc00000;
  const MENU = 0x5c2ee, OPEN = 0xc1dfcc, SHUT = 0xc1dfd0, MAIN = 0x00c3c286;    // the menu on the screen; which it is
  const BANK = 0xc5f67e, RICH = 60000000;                                       // pounds; the game itself counts up to 100 million
  const CODE = [[0xc06244, [0x45, 0xf9, 0, 7, 0xf5, 0x24]], [0xc3e05c, [0xc2, 0xfc, 3, 0xe8, 0xb2, 0xb9, 0, 0xc5, 0xf6, 0x7e]]];

  // A saved state, taken apart: name of each piece -> its bytes.
  function pieces(s) {
    const v = new DataView(s.buffer, s.byteOffset, s.length), out = {};
    let p = 0;
    while (p < 4096 && v.getUint32(p) !== 0x41534620) ++p;                      // "ASF "
    while (p + 12 <= s.length) {
      const name = String.fromCharCode(s[p], s[p + 1], s[p + 2], s[p + 3]), size = v.getUint32(p + 4);
      if (name === "END " || size < 8 || p + size > s.length) break;
      out[name] ||= s.subarray(p + 12, p + size);
      p += size + (4 - (size & 3));
    }
    return out;
  }
  const word = (b, at) => b[at] << 8 | b[at + 1], long = (b, at) => (b[at] << 24 | b[at + 1] << 16 | b[at + 2] << 8 | b[at + 3]) >>> 0;

  function create(manager, heap) {
    const at = { heap: null, slow: 0, chip: 0 };
    const place = (a) => a >= SLOW ? a - SLOW + at.slow : a + at.chip;
    const get = (a, n) => { let v = 0; for (let i = 0, p = place(a); i < n; ++i) v = v * 256 + at.heap[p + i]; return v; };
    const put = (a, v) => { for (let i = 0, p = place(a); i < 4; ++i) at.heap[p + i] = v >>> 24 - 8 * i & 255; };
    const me = { at: () => { at.heap = heap(); return at; }, get found() { return at.slow > 0 && at.chip > 0; } };

    // Is the game there, and has it come to ...? From a saved state, for while it loads.
    me.stage = () => {
      const p = pieces(manager().getState()), slow = p.BRAM, cpu = p["CPU "];
      if (!slow || !cpu) return "";
      const pc = long(cpu, 68);
      if (long(slow, 0xd91a) === 0x4eb900c0 && pc >= 0xc0d944 && pc < 0xc0d970) return "disk 2";
      if (CODE.every(([a, v]) => v.every((x, i) => slow[a - SLOW + i] === x)) && long(slow, OPEN - SLOW) === MAIN && !word(slow, SHUT - SLOW)) return "menu";
      return "";
    };
    // Finds the two parts of its memory, by changing a byte and looking whether the Amiga sees it.
    me.find = () => {
      at.slow = at.chip = 0;
      const p = pieces(manager().getState()), h = heap(), words = new Int32Array(h.buffer, 0, h.length >> 2);
      const seek = (name, from) => {
        const part = p[name];
        if (!part) return 0;
        const want = part.slice(from, from + 64), key = want[0] | want[1] << 8 | want[2] << 16 | want[3] << 24;
        if (!key) return 0;
        for (let i = words.indexOf(key); i >= 0; i = words.indexOf(key, i + 1)) {
          const q = i * 4;
          let k = 4;
          while (k < 64 && h[q + k] === want[k]) ++k;
          if (k < 64) continue;
          h[q] ^= 255;
          const seen = pieces(manager().getState())[name][from] === (want[0] ^ 255);
          h[q] ^= 255;
          if (seen) return q - from;
        }
        return 0;
      };
      if (!p.BRAM || !CODE.every(([a, v]) => v.every((x, i) => p.BRAM[a - SLOW + i] === x))) return false;
      at.slow = seek("BRAM", 0x6244);
      // Chip memory: anywhere that isn't empty.
      for (const from of [0x2c1ac, 0x5c304, 0x33000, 0x20000]) if (!at.chip) at.chip = seek("CRAM", from);
      return me.found;
    };

    // The game looks for spare memory, and takes the emulator's own ROM at $e00000 for some. It then
    // thinks it has a megabyte more than it has, and crashes on the largest leagues. This puts its list right.
    me.tidy = () => {
      me.at();
      const LIST = 0xc01712, FREE = 0xc01716, BANK_SIZE = 0x80000 - 0x30;
      let last = LIST, real = 0;
      for (let p = get(LIST, 4), i = 0; p && i < 400; ++i, p = get(p, 4)) {
        if (p >= 0xe00000) {
          put(last, 0);
          put(FREE, get(FREE, 4) - Math.round((get(FREE, 4) - real) / BANK_SIZE) * BANK_SIZE);
          return true;
        }
        if (p & 1 || p < 0x80000) return false;
        if (get(p + 4, 2)) real += get(p + 6, 4);
        last = p;
      }
      return false;
    };

    // ---- the menus: every button there is, to be touched
    const inMenu = () => {
      if (!me.found) return false;
      me.at();
      const n = get(MENU + 16, 2), on = get(MENU + 12, 4) - MENU - 22;
      return !get(SHUT, 2) && n > 0 && n < 120 && on >= 0 && on < n * 56 && on % 56 === 0;
    };
    // The button at x, y of the picture (or the nearest, for a thumb), or 0.
    me.button = (x, y) => {
      if (!inMenu()) return 0;
      let best = 0, near = 7;
      for (let n = get(MENU + 16, 2), e = MENU + 22; n > 0; --n, e += 56) {
        if (get(e + 4, 2) || get(e + 6, 2) || !get(e + 42, 4)) continue;       // hidden, not to be chosen, or only words
        const l = get(e + 20, 2), t = get(e + 22, 2), dx = Math.max(l - x, 0, x - l - get(e + 24, 2)), dy = Math.max(t - y, 0, y - t - get(e + 26, 2)), d = Math.hypot(dx, dy);
        if (d < near) { near = d; best = e; }
      }
      return best;
    };
    // Where teams are picked, a press makes a team the computer's and a second one the player's. The
    // first team picked is given back here, to be pressed once more: it is the player's own.
    const PICK = 0xc2b99e, VIEW = 0xc4f314, COMPUTER = 10;
    let none = false;
    me.mine = () => {
      if (!inMenu()) return none = false, 0;
      let view = 0, red = 0;
      for (let n = get(MENU + 16, 2), e = MENU + 22; n > 0; --n, e += 56) {
        if (get(e + 38, 4) === VIEW) view = e;                                 // "View selected teams": hidden until there is one
        else if (!red && get(e + 42, 4) === PICK && get(e + 30, 2) === COMPUTER) red = e;
      }
      const first = none && view && !get(view + 4, 2) && red;
      if (!view || red || !get(view + 4, 2)) none = false; else none = true;
      return first || 0;
    };
    // ---- for a quick friendly: the screens on the way to one, by what they say and which they are
    const SQUAD = 0x00c426f0, KICK = 0xc4f300, TEAMS = [0xc10182, 0xc1020c];     // "Play friendly"; as in scene.js
    const text = (a, most = 24) => { let s = ""; if (a > 0x400 && a < 0x100000 || a >= SLOW && a < SLOW + 0x80000) for (let c; s.length < most && (c = get(a++, 1)) > 31 && c < 127;) s += String.fromCharCode(c); return s; };
    me.label = (e) => inMenu() && e ? text(get(e + 38, 4)) : "";
    const find = (f) => { for (let n = get(MENU + 16, 2), e = MENU + 22; n > 0; --n, e += 56) if (!get(e + 4, 2) && f(e)) return e; return 0; };
    me.screen = () => !inMenu() ? "" : get(OPEN, 4) === MAIN ? "main" : get(OPEN, 4) === SQUAD ? "squad" : find((e) => get(e + 38, 4) === KICK) ? "friendly" : "other";
    me.ok = () => inMenu() ? find((e) => get(e + 42, 4) && text(get(e + 38, 4)) === "OK") : 0;
    // The two teams of the match that is on: [{ name, who }], who: 0 the computer.
    me.teams = () => {
      if (!me.found) return null;
      me.at();
      if (get(TEAMS[0], 4) !== TEAMS[1] || get(TEAMS[1], 4) !== TEAMS[0]) return null;
      const got = TEAMS.map((t) => ({ name: text(get(t + 10, 4) + 20, 17).toLowerCase().replace(/(^|[^a-z'])[a-z]/g, (c) => c.toUpperCase()), who: get(t + 4, 2) }));
      if (got[1].who && !got[0].who) got.reverse();                               // the player's own first
      return got.every((t) => t.name) ? got : null;
    };
    me.choose = (e) => { if (inMenu()) put(MENU + 12, e); };
    Object.defineProperty(me, "menu", { get: inMenu });

    // ---- the bank: kept full in a career, where there is a balance at all
    me.money = () => {
      if (!me.found) return false;
      me.at();
      const [a, v] = CODE[1], p = place(a);
      if (!v.every((x, i) => at.heap[p + i] === x)) return false;
      const now = get(BANK, 4) | 0;
      if (now === 0 || now >= 50000000 || now < -100000000) return false;       // no career, or full already
      put(BANK, RICH);
      return true;
    };
    me.balance = () => get(BANK, 4) | 0;
    return me;
  }
  return { create };
})();
