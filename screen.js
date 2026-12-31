// xBR edge smoothing on the graphics chip: once for 2 times the size, twice for 4.
// From the Xenon 2 web player (RXDK-Xenon2, GPL-3.0).
"use strict";
const Screen = (() => {
  const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D image;
uniform ivec2 size;        // of the image
uniform int scale;         // 1: as it is, 2: smoothed
uniform int flip;          // the height drawn to the page, whose rows go upwards; else 0
out vec4 color;

ivec3 at(ivec2 p) { return ivec3(texelFetch(image, clamp(p, ivec2(0), size - 1), 0).rgb * 255.0 + 0.5); }
int thousandth(int v) { return v < 0 ? -(-v / 1000) : v / 1000; }
ivec3 yuv(ivec3 c) {
  return ivec3(thousandth(299 * c.r + 587 * c.g + 114 * c.b), thousandth(-169 * c.r - 331 * c.g + 500 * c.b), thousandth(500 * c.r - 419 * c.g - 81 * c.b));
}
int diff(ivec3 a, ivec3 b) { ivec3 d = abs(a - b); return d.x + d.y + d.z; }
void blend(inout ivec3 to, ivec3 with, int part) { to = (to * (256 - part) + with * part) >> 8; }

// The corner towards r and d of the pixel at p; part: which of the three
// pixels it changes this one is (3: in the corner, 1: above it, 2: beside it).
void corner(ivec2 p, ivec2 r, ivec2 d, int part, inout ivec3 to) {
  if (part == 0) return;
  ivec3 e = at(p), f = at(p + r), h = at(p + d);
  if (e == h || e == f) return;
  ivec3 c = at(p + r - d), g = at(p + d - r), b = at(p - d), l = at(p - r);
  ivec3 E = yuv(e), F = yuv(f), H = yuv(h), C = yuv(c), G = yuv(g), B = yuv(b), L = yuv(l), I = yuv(at(p + r + d));
  int ec = diff(E, C), eg = diff(E, G), ei = diff(E, I), lh = diff(L, H), bf = diff(B, F);
  int hi5 = diff(H, yuv(at(p + r + 2 * d))), fi4 = diff(F, yuv(at(p + 2 * r + d)));
  int across = ec + eg + diff(yuv(at(p + 2 * d)), I) + diff(I, yuv(at(p + 2 * r))) + 4 * diff(H, F);
  int along = lh + hi5 + fi4 + bf + 4 * ei;
  if (across > along) return;
  ivec3 with = diff(E, F) <= diff(E, H) ? f : h;
  if (across < along && ((bf >= 32 && lh >= 32) || (ei < 32 && fi4 >= 32 && hi5 >= 32) || eg < 32 || ec < 32)) {
    int flatter = diff(F, G), steeper = diff(H, C);
    bool left = flatter * 2 <= steeper && e != g && l != g;
    bool up = flatter >= steeper * 2 && e != c && b != c;
    if (part == 2) { if (left) blend(to, with, 64); }
    else if (part == 1) { if (up) blend(to, with, 64); }
    else blend(to, with, left && up ? 224 : left || up ? 192 : 128);
  } else if (part == 3) blend(to, with, 128);
}

void main() {
  ivec2 o = ivec2(gl_FragCoord.xy);
  if (flip > 0) o.y = flip - 1 - o.y;
  ivec2 p = o / scale;
  ivec3 to = at(p);
  if (scale == 2 && !(to == at(p - ivec2(1, 0)) && to == at(p + ivec2(1, 0))) && !(to == at(p - ivec2(0, 1)) && to == at(p + ivec2(0, 1)))) {
    int s = (o.x & 1) + 2 * (o.y & 1);         // top left, top right, bottom left, bottom right
    corner(p, ivec2(1, 0), ivec2(0, 1), s, to);
    corner(p, ivec2(0, -1), ivec2(1, 0), ivec4(1, 3, 0, 2)[s], to);
    corner(p, ivec2(-1, 0), ivec2(0, -1), 3 - s, to);
    corner(p, ivec2(0, 1), ivec2(-1, 0), ivec4(2, 0, 3, 1)[s], to);
  }
  color = vec4(vec3(to) / 255.0, 1.0);
}`;

  return { FRAGMENT };
})();
