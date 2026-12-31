// Finds the game's two disks in what the player picked: .scp or .adf disk images, one by
// one or together, or a .zip of them. Everything happens on the player's own device.
"use strict";
const Files = (() => {
  const DISK = 901120;
  async function inflate(data) {
    if (!window.DecompressionStream) throw new Error("This browser can't open .zip files. Unzip it in the Files app and choose the two disks inside.");
    return new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer());
  }
  const isZip = (d) => d.length > 22 && d[0] === 0x50 && d[1] === 0x4b && d[2] === 3 && d[3] === 4;
  function entries(d) {
    const v = new DataView(d.buffer, d.byteOffset, d.length), list = [];
    let end = d.length - 22;
    while (end >= 0 && end > d.length - 65600 && v.getUint32(end, true) !== 0x06054b50) --end;
    if (end < 0 || v.getUint32(end, true) !== 0x06054b50) throw new Error("That .zip file is damaged or incomplete.");
    let at = v.getUint32(end + 16, true);
    for (let n = v.getUint16(end + 10, true); n > 0 && at + 46 <= d.length && v.getUint32(at, true) === 0x02014b50; --n) {
      const here = at, name = v.getUint16(at + 28, true), local = v.getUint32(at + 42, true), size = v.getUint32(at + 20, true), full = v.getUint32(at + 24, true);
      list.push({
        name: new TextDecoder().decode(d.subarray(at + 46, at + 46 + name)), full,
        read: async () => {
          const from = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true), data = d.subarray(from, from + size);
          return v.getUint16(here + 10, true) === 0 ? data : inflate(data);
        },
      });
      at += 46 + name + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
    }
    return list;
  }
  // A file's name as AmigaDOS writes it: its length, then the letters.
  function holds(d, name) {
    const c = [...name].map((x) => x.charCodeAt(0));
    for (let i = d.indexOf(c.length); i >= 0; i = d.indexOf(c.length, i + 1)) {
      let k = 0;
      while (k < c.length && (d[i + 1 + k] | 32) === (c[k] | 32)) ++k;
      if (k === c.length) return true;
    }
    return false;
  }
  function which(data, name) {
    if (holds(data, "swos.dk2")) return 2;
    if (holds(data, "swos.dk1")) return 1;
    const n = /(?:dis[ck]|side)\s*([12ab])\b|[\s_(-]([12ab])\)?\.(?:scp|adf)$/i.exec(name);
    return n ? /[2b]/i.test(n[1] || n[2]) ? 2 : 1 : 0;
  }

  // Every disk in one file, as { side: 1, 2 or 0 if unknown, name, ext, data }.
  async function disks(name, data, progress, depth = 0) {
    const short = name.replace(/^.*\//, "");
    if (Flux.isFlux(data)) {
      const d = await Flux.convert(data, progress);
      if (d.raw.length > 20) throw new Error(short + " isn't an ordinary Amiga disk.");
      if (d.bad.length) throw new Error(short + " has " + d.bad.length + " damaged track" + (d.bad.length > 1 ? "s" : "") + ", so the game would not load.");
      return [{ side: which(d.data, short), name: short, ext: d.ext, data: d.data }];
    }
    if (data.length === DISK) return [{ side: which(data, short), name: short, ext: "adf", data: data.slice() }];
    if (!isZip(data) || depth > 2) throw new Error(short + " isn't a disk this page can read. Choose .scp or .adf files, or a .zip with both disks inside.");
    const list = entries(data).filter((e) => /\.(scp|adf|zip)$/i.test(e.name) && !/__MACOSX/.test(e.name) && e.full < 200e6), out = [];
    if (!list.length) throw new Error("There are no Amiga disks (.scp or .adf) in that .zip.");
    for (let i = 0; i < list.length; ++i) out.push(...await disks(list[i].name, await list[i].read(), (p) => progress((i + p) / list.length), depth + 1));
    return out;
  }
  return { disks };
})();
