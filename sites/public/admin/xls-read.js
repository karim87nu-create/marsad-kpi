'use strict';
// Reads the first sheet of an old .xls file (Excel 97-2003, BIFF8) in the browser, no libraries: rows of raw values like xlsx-read.js —
// numbers stay numbers (dates as Excel serials), text as text. Karim 12-15: the fingerprint device exports .xls.
window.MarsadXlsRead = (() => {
  const SIG = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];
  function workbookStream(buf) {
    const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    if (SIG.some((b, i) => buf[i] !== b)) throw Error('الملف مش .xls سليم');
    const ss = 1 << v.getUint16(0x1E, true), mss = 1 << v.getUint16(0x20, true), sect = n => (n + 1) * ss;
    const difat = []; for (let i = 0; i < 109; i++) { const s = v.getInt32(0x4C + i * 4, true); if (s >= 0) difat.push(s); }
    let next = v.getInt32(0x44, true), more = v.getUint32(0x48, true);
    while (more-- > 0 && next >= 0) { const o = sect(next); for (let i = 0; i < ss / 4 - 1; i++) { const s = v.getInt32(o + i * 4, true); if (s >= 0) difat.push(s); } next = v.getInt32(o + ss - 4, true); }
    const fat = []; for (const s of difat) for (let i = 0; i < ss / 4; i++) fat.push(v.getInt32(sect(s) + i * 4, true));
    const chain = (start, table) => { const out = []; for (let s = start, g = 0; s >= 0 && g < 1e6; s = table[s], g++) out.push(s); return out; };
    const read = (start, size) => { const parts = chain(start, fat); const out = new Uint8Array(parts.length * ss); parts.forEach((s, i) => out.set(buf.subarray(sect(s), sect(s) + ss), i * ss)); return size == null ? out : out.subarray(0, size); };
    const dir = read(v.getInt32(0x30, true)), dv = new DataView(dir.buffer, dir.byteOffset, dir.byteLength);
    for (let o = 0; o + 128 <= dir.length; o += 128) {
      const len = dv.getUint16(o + 64, true); let name = ''; for (let i = 0; i < len / 2 - 1; i++) name += String.fromCharCode(dv.getUint16(o + i * 2, true));
      if (name === 'Workbook' || name === 'Book') {
        const start = dv.getInt32(o + 116, true), size = dv.getUint32(o + 120, true);
        if (size < v.getUint32(0x38, true)) throw Error('ملف .xls صغير بشكل غير متوقع');
        return read(start, size);
      }
    }
    throw Error('مفيش ورقة بيانات في الملف');
  }
  function records(b) { const out = []; const v = new DataView(b.buffer, b.byteOffset, b.byteLength); for (let o = 0; o + 4 <= b.length;) { const t = v.getUint16(o, true), n = v.getUint16(o + 2, true); out.push({ t, o: o + 4, n }); o += 4 + n; } return out; }
  function sharedStrings(b, recs, i0) {
    const segs = [recs[i0]]; for (let i = i0 + 1; i < recs.length && recs[i].t === 0x3C; i++) segs.push(recs[i]);
    let si = 0, pos = segs[0].o; const end = () => segs[si].o + segs[si].n;
    const byte = () => { if (pos >= end()) { si++; pos = segs[si].o; } return b[pos++]; };
    const u16 = () => byte() | byte() << 8, u32 = () => (u16() | u16() << 16) >>> 0;
    u32(); const count = u32(), out = [];
    for (let k = 0; k < count && si < segs.length; k++) {
      let cch = u16(); const fl = byte(), wide = fl & 1, runs = fl & 8 ? u16() : 0, ph = fl & 4 ? u32() : 0; let s = '', w = wide;
      while (cch > 0) {
        if (pos >= end()) { si++; if (si >= segs.length) break; pos = segs[si].o; w = byte() & 1; }
        const room = Math.floor((end() - pos) / (w ? 2 : 1)), take = Math.min(cch, room);
        for (let i = 0; i < take; i++) s += String.fromCharCode(w ? b[pos + i * 2] | b[pos + i * 2 + 1] << 8 : b[pos + i]);
        pos += take * (w ? 2 : 1); cch -= take;
      }
      for (let i = 0, n = runs * 4 + ph; i < n; i++) byte();
      out.push(s);
    }
    return out;
  }
  const rk = n => { let x = n & 2 ? (n >> 2) : (() => { const d = new DataView(new ArrayBuffer(8)); d.setUint32(4, n & 0xFFFFFFFC, true); return d.getFloat64(0, true); })(); return n & 1 ? x / 100 : x; };
  async function rows(file) {
    const raw = new Uint8Array(await file.arrayBuffer()), b = SIG.every((x, i) => raw[i] === x) ? workbookStream(raw) : raw, v = new DataView(b.buffer, b.byteOffset, b.byteLength), recs = records(b);
    let sst = [], first = null;
    recs.forEach((r, i) => { if (r.t === 0xFC && !sst.length) sst = sharedStrings(b, recs, i); if (r.t === 0x85 && first == null) first = v.getUint32(r.o, true); });
    if (first == null) first = 0;   // BIFF2: one sheet, no sheet list
    const grid = []; const put = (r, c, x) => { (grid[r] || (grid[r] = []))[c] = x; };
    let on = false;
    for (const r of recs) {
      if (r.o - 4 === first) on = true; else if (!on) continue;
      if (r.t === 0x0A && r.o - 4 > first) break;
      const row = v.getUint16(r.o, true), col = v.getUint16(r.o + 2, true);
      if (r.t === 0x02) put(row, col, v.getUint16(r.o + 7, true));
      else if (r.t === 0x03) put(row, col, v.getFloat64(r.o + 7, true));
      else if (r.t === 0x04) { const n = b[r.o + 7]; let t = ''; for (let i = 0; i < n; i++) t += String.fromCharCode(b[r.o + 8 + i]); put(row, col, t); }
      else if (r.t === 0xFD) put(row, col, sst[v.getUint32(r.o + 6, true)] ?? '');
      else if (r.t === 0x203) put(row, col, v.getFloat64(r.o + 6, true));
      else if (r.t === 0x27E) put(row, col, rk(v.getUint32(r.o + 6, true)));
      else if (r.t === 0xBD) { const last = v.getUint16(r.o + r.n - 2, true); for (let c = col, p = r.o + 4; c <= last; c++, p += 6) put(row, c, rk(v.getUint32(p + 2, true))); }
      else if (r.t === 0x204) { const n = v.getUint16(r.o + 6, true), wide = b[r.o + 8] & 1; let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(wide ? v.getUint16(r.o + 9 + i * 2, true) : b[r.o + 9 + i]); put(row, col, s); }
      else if (r.t === 0x06 && v.getUint16(r.o + 12, true) !== 0xFFFF) put(row, col, v.getFloat64(r.o + 6, true));
    }
    const width = Math.max(0, ...grid.map(r => r ? r.length : 0));
    return Array.from(grid, r => Array.from({ length: width }, (_, i) => (r && r[i] != null ? r[i] : '')));
  }
  return { rows };
})();
