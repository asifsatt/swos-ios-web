// Draws the match, or the plain picture where there is no match, over the whole screen.
//
// Classic: the Amiga's pixels and colours, moving as they did. HD: every picture and the
// ground redrawn at four times the detail, moving to parts of a pixel. Enhanced: real grass,
// soft shadows, floodlights and richer colour on top of that. The ground is made once a match.
// The edge smoothing (xBR) in screen.js is from the Xenon 2 web player, GPL-3.0.
"use strict";
const View = (() => {
  const { PW, PH } = Scene, ATLAS = 2048, TALL = 4096;
  const ASPECT = 16 / 15;                                // a PAL television's pixels are a little wide

  // ---- xBR for one small picture with see-through parts, twice the size each time
  const yuv = new Map();
  function parts(c) {
    let v = yuv.get(c);
    if (v === undefined) {
      if (yuv.size > 60000) yuv.clear();
      const r = c & 255, g = c >> 8 & 255, b = c >> 16 & 255, a = c >>> 24;
      v = [0.299 * r + 0.587 * g + 0.114 * b, -0.169 * r - 0.331 * g + 0.5 * b, 0.5 * r - 0.419 * g - 0.081 * b, a * 1.5];
      yuv.set(c, v);
    }
    return v;
  }
  function diff(a, b) {
    if (a === b) return 0;
    const p = parts(a), q = parts(b);
    return Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]) + Math.abs(p[3] - q[3]);
  }
  function mix(a, b, part) {
    const i = 256 - part, m = (s) => ((a >>> s & 255) * i + (b >>> s & 255) * part) >> 8;
    return (m(0) | m(8) << 8 | m(16) << 16 | m(24) << 24) >>> 0;
  }
  function twice(px, w, h) {
    const out = new Uint32Array(w * h * 4), W = w * 2;
    const at = (x, y) => x < 0 || y < 0 || x >= w || y >= h ? 0 : px[y * w + x];
    // The four corners: which way is right, which way is down, and the three pixels each changes.
    const TURN = [[1, 0, 0, 1, 3, 1, 2], [0, -1, 1, 0, 1, 0, 3], [-1, 0, 0, -1, 0, 2, 1], [0, 1, -1, 0, 2, 3, 0]];
    const four = [0, 0, 0, 0];
    for (let y = 0; y < h; ++y) for (let x = 0; x < w; ++x) {
      const e = px[y * w + x];
      four[0] = four[1] = four[2] = four[3] = e;
      for (const [rx, ry, dx, dy, inner, above, beside] of TURN) {
        const f = at(x + rx, y + ry), hh = at(x + dx, y + dy);
        if (e === hh || e === f) continue;
        const c = at(x + rx - dx, y + ry - dy), g = at(x + dx - rx, y + dy - ry), b = at(x - dx, y - dy), l = at(x - rx, y - ry), i = at(x + rx + dx, y + ry + dy);
        const ec = diff(e, c), eg = diff(e, g), ei = diff(e, i), lh = diff(l, hh), bf = diff(b, f);
        const hi5 = diff(hh, at(x + rx + 2 * dx, y + ry + 2 * dy)), fi4 = diff(f, at(x + 2 * rx + dx, y + 2 * ry + dy));
        const across = ec + eg + diff(at(x + 2 * dx, y + 2 * dy), i) + diff(i, at(x + 2 * rx, y + 2 * ry)) + 4 * diff(hh, f);
        const along = lh + hi5 + fi4 + bf + 4 * ei;
        if (across > along) continue;
        const wth = diff(e, f) <= diff(e, hh) ? f : hh;
        if (across < along && (bf >= 32 && lh >= 32 || ei < 32 && fi4 >= 32 && hi5 >= 32 || eg < 32 || ec < 32)) {
          const flatter = diff(f, g), steeper = diff(hh, c);
          const left = flatter * 2 <= steeper && e !== g && l !== g, up = flatter >= steeper * 2 && e !== c && b !== c;
          if (left) four[beside] = mix(four[beside], wth, 64);
          if (up) four[above] = mix(four[above], wth, 64);
          four[inner] = mix(four[inner], wth, left && up ? 224 : left || up ? 192 : 128);
        } else four[inner] = mix(four[inner], wth, 128);
      }
      const o = y * 2 * W + x * 2;
      out[o] = four[0]; out[o + 1] = four[1]; out[o + W] = four[2]; out[o + W + 1] = four[3];
    }
    return out;
  }

  const FULL = `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0); }`;

  // The Enhanced ground, made once: the dots that stood for shades of grass become the
  // shades themselves, and then grass grows on it. Alpha: how much of it is grass.
  const GROW = `#version 300 es
precision highp float;
uniform sampler2D big;       // 4 times the size
uniform sampler2D small;     // the game's size; alpha: 1 where it is grass
out vec4 color;
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec2 at = (vec2(p) + 0.5) / 4.0;
  ivec2 c = p / 4, most = textureSize(small, 0) - 1;
  vec4 own = texelFetch(big, p, 0);
  // Shades: the mean of the grass near by.
  vec4 near = vec4(0.0);
  for (int y = -4; y <= 4; ++y) for (int x = -4; x <= 4; ++x) {
    vec4 t = texelFetch(small, clamp(c + ivec2(x, y), ivec2(0), most), 0);
    vec2 d = vec2(c + ivec2(x, y)) + 0.5 - at;
    near += vec4(t.rgb, 1.0) * t.a * exp(-dot(d, d) / 9.0);
  }
  // How grassy: softly, so that lines and boards keep their smooth edges.
  vec2 g = at - 0.5, f = fract(g);
  ivec2 b = ivec2(floor(g));
  #define A(x, y) texelFetch(small, clamp(b + ivec2(x, y), ivec2(0), most), 0).a
  float grassy = near.a > 0.0 ? mix(mix(A(0, 0), A(1, 0), f.x), mix(A(0, 1), A(1, 1), f.x), f.y) : 0.0;
  vec3 mean = near.a > 0.0 ? near.rgb / near.a : own.rgb;
  float like = 1.0 - smoothstep(0.10, 0.26, distance(own.rgb, mean));
  float grass = near.a > 0.0 ? max(like * smoothstep(0.0, 0.35, near.a / 28.0), smoothstep(0.75, 1.0, grassy)) : 0.0;
  // Blades: fine upright strokes, clumps of them, and slow changes over the field.
  float blades = noise(vec2(p) * vec2(0.62, 0.20)) - 0.5 + 0.6 * (hash(vec2(p)) - 0.5);
  float clumps = noise(at * 0.55) - 0.5, slow = noise(at * 0.045 + 7.0) - 0.5;
  vec3 turf = mean * (1.0 + 0.17 * blades + 0.07 * clumps + 0.10 * slow);
  turf += mean * vec3(0.03, 0.03, 0.0) * (clumps + slow);
  // Yellowish green to the green of a tended pitch; mud and frost stay as they are.
  float dry = clamp((mean.r - mean.b) * 2.2, 0.0, 1.0) * smoothstep(-0.02, 0.05, mean.g - mean.r);
  float stripe = 1.0 - 0.75 * clamp(mean.r / max(mean.g, 0.01) - 0.78, 0.0, 0.3);
  turf = mix(turf, vec3(turf.r * 0.70, turf.g * 1.02, turf.b + turf.g * 0.20) * stripe, dry);
  // A little turf shows through the paint.
  vec3 paint = own.rgb * (1.0 + 0.05 * blades + 0.04 * clumps);
  color = vec4(mix(paint, turf, grass), grass);
}`;

  const QUADS = `#version 300 es
layout(location = 0) in vec4 place;    // x, y, w, h on the screen, in its pixels
layout(location = 1) in vec4 part;     // the same of the texture, in its texels
layout(location = 2) in vec4 how;      // kind, strength, lean, how squashed
uniform vec2 screen;
out vec2 uv;
flat out vec4 kind;
flat out vec4 inside;
out vec2 spot;
void main() {
  vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vec2 p = place.xy + c * place.zw;
  p.x += how.z * (1.0 - c.y) * place.w;                // a shadow leans from the feet
  uv = part.xy + c * part.zw;
  spot = p / screen;
  inside = vec4(part.xy, part.xy + part.zw);
  kind = how;
  gl_Position = vec4(spot.x * 2.0 - 1.0, 1.0 - spot.y * 2.0, 0.0, 1.0);
}`;
  // kind: 0 the ground, 1 a sprite, 2 a shadow cast by one, 3 the plain picture, 4 the ball's trail or light, 5 the score and such,
  // 6 the ring under your man, 7 an arrow to what is off the screen (how.y: whose, how.w: which way), 8 a layer from the game's picture.
  const PAINT = `#version 300 es
precision highp float;
uniform sampler2D image;
uniform sampler2D mask;      // for 8: the same at the game's size, alpha where there is something
uniform float zoom;          // screen pixels to a texel
uniform float dim;           // 1, or less while the picture fades to black and back
uniform int look;            // 0 Classic, 1 HD, 2 Enhanced
uniform vec2 screen;
in vec2 uv;
in vec2 spot;
flat in vec4 kind;
flat in vec4 inside;
out vec4 color;
const vec3 LUMA = vec3(0.299, 0.587, 0.114);
vec4 at(vec2 t) { float rim = kind.x < 0.5 ? -0.5 : 0.5; return texture(image, clamp(t, inside.xy + rim, inside.zw - rim) / vec2(textureSize(image, 0))); }
vec3 grade(vec3 c, float more) {
  vec3 s = mix(c, c * c * (3.0 - 2.0 * c), 0.42);
  float lit = dot(s, LUMA), high = max(s.r, max(s.g, s.b)), low = min(s.r, min(s.g, s.b)), much = (high - low) / max(high, 0.001);
  return max(vec3(0.0), mix(vec3(lit), s, 1.0 + more * smoothstep(0.03, 0.3, much) * (1.25 - much)));
}
void main() {
  int k = int(kind.x + 0.5);
  if (k == 4) {
    float d = length((uv - 0.5) * 2.0);
    color = vec4(1.0, 1.0, 0.94, 0.0) * dim * kind.y * pow(max(0.0, 1.0 - d), 1.6);
    return;
  }
  if (k == 6 || k == 7) {
    vec2 d = (uv - 0.5) * 2.0;
    vec3 own = kind.y < 0.5 ? vec3(1.0) : kind.y < 1.5 ? vec3(1.0, 0.88, 0.10) : vec3(0.25, 0.92, 1.0);
    float px = max(fwidth(d.x), fwidth(d.y)), in0, in1;
    if (k == 6) { float r = abs(length(d) - 0.72); in0 = r - 0.12; in1 = r - 0.24; }
    else {
      d = mat2(cos(kind.w), -sin(kind.w), sin(kind.w), cos(kind.w)) * d;
      float r = max(abs(d.y) * 0.92 + d.x * 0.38 - 0.30, -d.x - abs(d.y) * 0.6 - 0.18);
      in0 = r; in1 = r - 0.10;
    }
    float a = 1.0 - smoothstep(-px, px, in0), b = (1.0 - smoothstep(-px, px, in1)) * 0.55;
    color = vec4(own * a, max(a, b)) * (k == 6 ? 0.92 : 1.0) * dim;
    return;
  }
  if (k == 2) {
    float a = 0.0;
    for (int y = -1; y <= 1; ++y) for (int x = -1; x <= 1; ++x) a += at(uv + vec2(x, y) * 3.0).a;
    color = vec4(0.0, 0.0, 0.0, a / 9.0 * kind.y);
    return;
  }
  // Whole pixels with edges one screen pixel soft, at any size.
  vec2 t = uv;
  if (zoom > 1.0) { vec2 s = floor(t - 0.5), f = t - 0.5 - s; t = s + 0.5 + clamp((f - 0.5) * zoom + 0.5, 0.0, 1.0); }
  vec4 c = at(t);
  if (k == 8) { float a = smoothstep(0.35, 0.65, texture(mask, uv / vec2(textureSize(image, 0))).a); c = vec4(c.rgb * a, a); }
  c *= kind.y;
  if (k != 3) c.rgb *= dim;
  if (look < 2) { color = c; return; }
  if (k == 1 || k == 5 || k == 8) {
    if (c.a < 0.004) { color = vec4(0.0); return; }
    vec3 s = grade(c.rgb / c.a, 0.30);
    if (k == 1) {
      // Light from the top left on the players, by their outlines and folds.
      vec4 n = at(t + vec2(2.2, 2.2)), o = at(t - vec2(2.2, 2.2));
      float edge = clamp(n.a - o.a, -1.0, 1.0) * 0.22 + clamp(dot(n.rgb - o.rgb, LUMA), -0.4, 0.4) * 0.25;
      s = s * (1.0 + edge) + 0.02;
    }
    color = vec4(min(s, vec3(1.0)) * c.a, c.a);
  } else {
    vec3 s = grade(c.rgb, k == 0 ? 0.06 : 0.30);
    if (k == 0) {
      // Floodlights from the four corners of the screen's view of the ground.
      vec2 g = uv / vec2(2688.0, 3520.0);
      vec2 w = abs(g - 0.5) * 2.0;
      s *= mix(vec3(1.08, 1.10, 1.06), vec3(0.72, 0.79, 0.92), smoothstep(0.35, 1.15, length(w * vec2(0.85, 0.80))));
      vec2 v = spot - 0.5;
      s *= 1.0 - 0.34 * dot(v, v);
    }
    float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
    color = vec4(s + dither / 255.0, 1.0);
  }
}`;

  function create(canvas) {
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, powerPreference: "high-performance" });
    if (!gl) return null;
    let grow, paint, up, box, vao, atlas, ground, picture, sheets, lost = false;
    const texture = (soft) => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, soft ? gl.LINEAR : gl.NEAREST], [gl.TEXTURE_MAG_FILTER, soft ? gl.LINEAR : gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      return t;
    };
    function build(vertex, fragment, names) {
      const program = gl.createProgram();
      for (const [type, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
        const s = gl.createShader(type);
        gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(program, s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s));
      }
      gl.linkProgram(program);
      return { program, ...Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(program, n)])) };
    }
    const sheet = (w, h, soft) => {
      const t = texture(soft), frame = gl.createFramebuffer();
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      return { t, frame, w, h };
    };
    const drop = (s) => { if (s) { gl.deleteTexture(s.t); gl.deleteFramebuffer(s.frame); } };
    function setUp() {
      grow = build(FULL, GROW, ["big", "small"]);
      up = build(FULL, Screen.FRAGMENT, ["size", "scale", "flip"]);
      paint = build(QUADS, PAINT, ["screen", "zoom", "look", "dim", "mask"]);
      box = gl.createBuffer();
      vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, box);
      for (let i = 0; i < 3; ++i) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 48, i * 16); gl.vertexAttribDivisor(i, 1); }
      atlas = { t: texture(true), made: new Map(), x: 0, y: 0, row: 0 };
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, ATLAS, TALL, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      ground = { key: "", one: null, four: null };
      picture = null; sheets = new Map();
    }
    setUp();
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); lost = true; });
    canvas.addEventListener("webglcontextrestored", () => { lost = false; setUp(); });

    const colour = (c) => (0xff000000 | (c & 15) * 17 << 16 | (c >> 4 & 15) * 17 << 8 | (c >> 8) * 17) >>> 0;
    function larger(from, to, w, h) {
      gl.useProgram(up.program);
      gl.bindFramebuffer(gl.FRAMEBUFFER, to.frame);
      gl.bindTexture(gl.TEXTURE_2D, from);
      gl.viewport(0, 0, w * 2, h * 2);
      gl.uniform2i(up.size, w, h); gl.uniform1i(up.scale, 2); gl.uniform1i(up.flip, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // ---- the colours. The game fades to black and back by its colours, before and after each replay. Then what
    // is drawn already is kept and only dimmed: it is far too much to make anew for every step of a fade.
    let full = null, dim = 1, seen = "", since = 0;
    function settle(scene, colours, look) {
      const now = performance.now(), key = colours.join();
      if (key !== seen) { seen = key; since = now; }
      dim = 1;
      if (!look) { full = null; return colours; }
      if (!full || full.version !== scene.version) return (full = { version: scene.version, colours, key }).colours;
      if (key === full.key) return full.colours;
      let sum = 0, all = 0, darker = true, off = 0;
      const each = (f) => { for (let i = 0; i < 16; ++i) for (let s = 0; s < 12; s += 4) f(colours[i] >> s & 15, full.colours[i] >> s & 15); };
      each((c, b) => { sum += c; all += b; if (c > b) darker = false; });
      each((c, b) => { off = Math.max(off, Math.abs(c - b * sum / (all || 1))); });
      if (darker && (now - since < 1000 || off < 2)) { dim = sum / (all || 1); return full.colours; }
      return (full = { version: scene.version, colours, key }).colours;
    }

    // ---- the ground, once a match
    const GRASS = [0, 7, 9];
    function lay(scene, colours, look) {
      const key = scene.version + "," + colours.join() + "," + look;
      if (key === ground.key) return;
      const ink = scene.version + "," + look, same = ground.ink === ink;
      // While the picture fades in or out, the ground is made only at the game's own size.
      const hurry = same && look > 0 && performance.now() - since < 120 && performance.now() - ground.when < 400;
      ground.key = hurry ? "" : key; ground.ink = ink;
      const n = PW * PH, px = new Uint32Array(n), pal = new Uint32Array(16);
      for (let i = 0; i < 16; ++i) pal[i] = colour(colours[i]);
      if (look === 2) for (let i = 0; i < 16; ++i) if (!GRASS.includes(i)) pal[i] &= 0xffffff;
      for (let i = 0; i < n; ++i) px[i] = pal[scene.ground[i]];
      if (!ground.one) ground.one = sheet(PW, PH, true);
      gl.bindTexture(gl.TEXTURE_2D, ground.one.t);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, PW, PH, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(px.buffer));
      ground.big = false;
      if (look === 0 || hurry) return;
      gl.disable(gl.BLEND);
      const two = sheet(PW * 2, PH * 2, false);
      gl.bindTexture(gl.TEXTURE_2D, ground.one.t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      if (!ground.four) ground.four = sheet(PW * 4, PH * 4, true);
      larger(ground.one.t, two, PW, PH);
      const raw = look === 2 ? sheet(PW * 4, PH * 4, false) : ground.four;
      larger(two.t, raw, PW * 2, PH * 2);
      if (look === 2) {
        gl.useProgram(grow.program);
        gl.bindFramebuffer(gl.FRAMEBUFFER, ground.four.frame);
        gl.uniform1i(grow.big, 0); gl.uniform1i(grow.small, 1);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, ground.one.t);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, raw.t);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, null);
        gl.activeTexture(gl.TEXTURE0);
        drop(raw);
      }
      drop(two);
      gl.bindTexture(gl.TEXTURE_2D, ground.one.t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      ground.big = true;
      ground.when = performance.now();
    }

    // ---- the players and everything else that moves
    let shades = "", pal = new Uint32Array(16);
    function cell(pic, colours, look) {
      const now = colours.join() + (look > 1 ? "e" : look ? "h" : "c");
      if (now !== shades) {
        shades = now;
        atlas.made.clear(); atlas.x = atlas.y = atlas.row = 0;
        for (let i = 0; i < 16; ++i) pal[i] = colour(colours[i]);
        pal[0] = 0;
        if (look === 2) pal[8] = 0x80000000;             // the painted shadow lets the grass through
      }
      let c = atlas.made.get(pic.k);
      if (c) return c;
      const k = look ? 4 : 1, w = (pic.w + 2) * k, h = (pic.h + 2) * k;
      if (atlas.x + w > ATLAS) { atlas.x = 0; atlas.y += atlas.row; atlas.row = 0; }
      if (atlas.y + h > TALL) return null;
      let px;
      if (pic.double) {                                  // one of those in between, already twice the size
        const W = (pic.w + 2) * 2;
        px = new Uint32Array(W * (pic.h + 2) * 2);
        for (let y = 0; y < pic.h * 2; ++y) for (let x = 0; x < pic.w * 2; ++x) px[(y + 2) * W + x + 2] = pal[pic.px[y * pic.w * 2 + x]];
        px = twice(px, W, (pic.h + 2) * 2);
      } else {
      px = new Uint32Array((pic.w + 2) * (pic.h + 2));
      for (let y = 0; y < pic.h; ++y) for (let x = 0; x < pic.w; ++x) px[(y + 1) * (pic.w + 2) + x + 1] = pal[pic.px[y * pic.w + x]];
      if (look) px = twice(twice(px, pic.w + 2, pic.h + 2), (pic.w + 2) * 2, (pic.h + 2) * 2);
      }
      gl.bindTexture(gl.TEXTURE_2D, atlas.t);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, atlas.x, atlas.y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(px.buffer));
      c = { x: atlas.x, y: atlas.y, w, h };
      atlas.x += w; atlas.row = Math.max(atlas.row, h);
      atlas.made.set(pic.k, c);
      return c;
    }

    let room = new Float32Array(12 * 400), count = 0;
    const quad = (...v) => { if (count < 400) room.set(v, 12 * count++); };
    function flush(image, zoom, look) {
      if (!count) return;
      gl.useProgram(paint.program);
      gl.uniform2f(paint.screen, canvas.width, canvas.height);
      gl.uniform1f(paint.zoom, zoom);
      gl.uniform1i(paint.look, look);
      gl.uniform1f(paint.dim, dim);
      gl.uniform1i(paint.mask, 1);
      gl.bindTexture(gl.TEXTURE_2D, image);
      gl.bindBuffer(gl.ARRAY_BUFFER, box);
      gl.bufferData(gl.ARRAY_BUFFER, room.subarray(0, 12 * count), gl.DYNAMIC_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
      count = 0;
    }
    // A layer of w x h, made larger only when it has changed.
    function cover(l, x, y, sx, sy, look) {
      let s = sheets.get(l);
      if (!s) sheets.set(l, s = { one: sheet(l.w, l.h, true), two: sheet(l.w * 2, l.h * 2, false), four: sheet(l.w * 4, l.h * 4, true), version: -1, big: false });
      const k = look ? 4 : 1;
      if (s.version !== l.version || look && !s.big) {
        s.version = l.version; s.big = !!look;
        gl.bindTexture(gl.TEXTURE_2D, s.one.t);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, l.w, l.h, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(l.px.buffer));
        if (look) {
          gl.disable(gl.BLEND); gl.disable(gl.SCISSOR_TEST);
          larger(s.one.t, s.two, l.w, l.h); larger(s.two.t, s.four, l.w * 2, l.h * 2);
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          gl.viewport(0, 0, canvas.width, canvas.height);
          gl.enable(gl.BLEND); gl.enable(gl.SCISSOR_TEST);
        }
      }
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, s.one.t); gl.activeTexture(gl.TEXTURE0);
      quad(x, y, l.w * sx, l.h * sy, 0, 0, l.w * k, l.h * k, 8, 1, 0, 0);
      flush((look ? s.four : s.one).t, sy / k, look);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, null); gl.activeTexture(gl.TEXTURE0);
    }
    function begin(c = [0, 0, 0]) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(...c, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }

    // f: { x, y: the top left of the view on the ground; sx, sy: screen pixels to one of the game's;
    // left, top: where the view starts on the screen, w, h: its size there; list: [{pic, x, y, z, ox, oy, hud, ball}];
    // hud: where the score goes, [x, y, size]; trail: [[x, y, strength]] }
    function match(scene, f, colours, look) {
      if (lost) return;
      colours = settle(scene, colours, look);
      lay(scene, colours, look);
      let cells = f.list.map((o) => cell(o.pic, colours, look));
      if (cells.includes(null)) { shades = ""; cells = f.list.map((o) => cell(o.pic, colours, look)); }
      begin();
      const k = ground.big ? 4 : 1, { sx, sy, left, top } = f;
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(left, canvas.height - top - f.h, f.w, f.h);
      gl.disable(gl.BLEND);
      quad(left, top, f.w, f.h, f.x * k, f.y * k, f.w / sx * k, f.h / sy * k, 0, 1, 0, 0);
      flush((ground.big ? ground.four : ground.one).t, sy / k, look);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      const q = look ? 4 : 1, X = (x) => left + (x - f.x) * sx, Y = (y) => top + (y - f.y) * sy;
      const put = (o, c, kind) => quad(X(o.x - o.ox - 1), Y(o.y - o.oy - o.z - 1), c.w / q * sx, c.h / q * sy, c.x, c.y, c.w, c.h, kind, o.fade ?? 1, 0, 0);
      if (look === 2) {
        // Two more shadows from the floodlights behind each goal, as at a night match.
        f.list.forEach((o, i) => {
          if (o.hud || !o.man) return;
          const c = cells[i], w = c.w / q * sx, h = c.h / q * sy * 0.62, foot = Y(o.y - o.oy + o.pic.h - o.z);
          for (const lean of [-0.75, 0.75]) quad(X(o.x - o.ox - 1), foot - h, w, h, c.x, c.y, c.w, c.h, 2, 0.20 * (o.fade ?? 1), lean, 0);
        });
        for (const [x, y, s] of f.trail) quad(X(x) - 4.2 * sx, Y(y) - 4.2 * sy, 8.4 * sx, 8.4 * sy, 0, 0, 1, 1, 4, s, 0, 0);
      }
      for (const [x, y, who] of f.marks) quad(X(x) - 8.5 * sx, Y(y) - 5.2 * sy, 17 * sx, 10.4 * sy, 0, 0, 1, 1, 6, who, 0, 0);
      flush(atlas.t, sy / q, look);
      if (f.under) cover(f.under, X(0), Y(f.benchY), sx, sy, look);
      f.list.forEach((o, i) => { if (!o.hud) put(o, cells[i], 1); });
      for (const [x, y, turn, who] of f.arrows) quad(X(x) - 8 * sy, Y(y) - 8 * sy, 16 * sy, 16 * sy, 0, 0, 1, 1, 7, who, 0, turn);
      flush(atlas.t, sy / q, look);
      const [hx, hy, hs] = f.hud;
      if (f.over && !f.over.hud) cover(f.over, X(f.over.x), Y(f.over.y), sx, sy, look);
      gl.disable(gl.SCISSOR_TEST);
      if (f.over?.hud) { cover(f.over, hx, hy, hs * ASPECT, hs, look); gl.disable(gl.SCISSOR_TEST); }
      f.list.forEach((o, i) => { const c = cells[i]; if (o.hud) quad(hx + (o.x - 1) * hs * ASPECT, hy + (o.y - 1) * hs, c.w / q * hs * ASPECT, c.h / q * hs, c.x, c.y, c.w, c.h, 5, 1, 0, 0); });
      flush(atlas.t, hs / q, look);
    }

    // The Amiga's own picture (w x h, RGBA), at a place on the screen.
    function plain(pixels, w, h, at, look, fresh, spread) {
      if (lost) return;
      if (!picture || picture.w !== w || picture.h !== h) {
        if (picture) for (const s of [picture.one, picture.two, picture.four]) drop(s);
        picture = { w, h, one: sheet(w, h, true), two: sheet(w * 2, h * 2, false), four: sheet(w * 4, h * 4, true), big: false };
        fresh = true;
      }
      const p = picture;
      if (fresh || look && !p.big) {
        gl.disable(gl.BLEND);
        gl.bindTexture(gl.TEXTURE_2D, p.one.t);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        p.big = false;
        if (look) { larger(p.one.t, p.two, w, h); larger(p.two.t, p.four, w * 2, h * 2); p.big = true; }
      }
      // Beside a menu: the mean colour of its own edge.
      const sum = [0, 0, 0];
      if (spread) for (let y = 0; y < h; ++y) for (let x = 0; x < 6; ++x) for (let i = 0; i < 3; ++i) sum[i] += pixels[4 * (y * w + x) + i];
      begin(sum.map((x) => x / (6 * h * 255) * (look > 1 ? 0.7 : 1)));
      const k = look ? 4 : 1;
      quad(...at, 0, 0, w * k, h * k, 3, 1, 0, 0);
      flush((look ? p.four : p.one).t, at[3] / h / k, look);
    }
    return { gl, match, get state() { return { grown: ground.big, dim, look: ground.key.at(-1) }; }, plain, canvas, get lost() { return lost; } };
  }
  return { create, twice, ASPECT };
})();
