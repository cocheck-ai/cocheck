/* The marks on a step's pictures: numbered corners, the arrival pulse and the slow breath, the frost over everything but the change in focus, the line between its two
   places, and the chip. review.js decides what is selected and which columns are open; this file only draws it. The geometry is in view-table.js.

   Everything that belongs to a picture sits inside that picture's own .pagewrap (so it scrolls and zooms with it), in this order: the picture, the frost, the marks (svg),
   the change boxes (.bx, clear, they only take the pointer and the keyboard), the numbers (svg). The chip and the line belong to the stage.
   One picture's numbers are read off its pixels once: where its ink is (a number never sits on text) and how bright its paper is. */
(function (root) {
  'use strict';
  var VT = root.CoCheckViewTable, NS = 'http://www.w3.org/2000/svg';
  var BREATH = 1500, REST = 2600, FLASH = 620, CHIP_H = 30;
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function ease(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  function lerpR(a, b, t) { return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), w: lerp(a.w, b.w, t), h: lerp(a.h, b.h, t) }; }
  function scaled(r, g) { return { x: r.x * g, y: r.y * g, w: r.w * g, h: r.h * g }; }
  function point(r) { return { x: r.x + r.w / 2, y: r.y + r.h / 2, w: 0, h: 0 }; }
  function s(tag, attrs, parent) { var n = document.createElementNS(NS, tag); for (var k in attrs) n.setAttribute(k, attrs[k]); if (parent) parent.append(n); return n; }
  function boxPath(q) { var w = Math.max(0, q.w), h = Math.max(0, q.h); return 'M' + q.x.toFixed(2) + ' ' + q.y.toFixed(2) + 'h' + w.toFixed(2) + 'v' + h.toFixed(2) + 'h' + (-w).toFixed(2) + 'Z'; }
  function sheet(w, h) { var c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; }

  /* Where a picture's ink is: a sharp step to the next pixel, except long straight runs (rules and cell borders). Returns { count(rect), snap(rect) } in picture
     pixels. snap: a connector's box often reaches a few pixels past the cell it means; where a ruled line runs along an edge, just inside or outside it, the edge goes to that line. */
  function readInk(img, W, H) {
    var q = Math.min(1, Math.sqrt(3e6 / (W * H))), w = Math.max(2, Math.round(W * q)), h = Math.max(2, Math.round(H * q)), c = sheet(w, h), x = c.getContext('2d', { willReadFrequently: true });
    x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(img, 0, 0, w, h);
    var px = x.getImageData(0, 0, w, h).data, g = new Uint8Array(w * h), ev = new Uint8Array(w * h), eh = new Uint8Array(w * h), i, k, y;
    for (i = 0; i < g.length; i++) g[i] = (px[i * 4] * 3 + px[i * 4 + 1] * 6 + px[i * 4 + 2]) / 10;
    for (y = 0; y < h - 1; y++) for (k = y * w, i = k + w - 1; k < i; k++) { if (Math.abs(g[k] - g[k + 1]) > 26) ev[k] = 1; if (Math.abs(g[k] - g[k + w]) > 26) eh[k] = 1; }
    /* a rule may be interrupted for up to 4 pixels where another rule crosses it */
    var lh = new Uint8Array(w * h), lv = new Uint8Array(w * h);
    function rules(a, n, len, at, keep) {
      for (var i = 0; i < n; i++) { var st = -1, last = -9; for (var j = 0; j <= len + 5; j++) { if (j < len && a[at(i, j)]) { if (st < 0) st = j; last = j; } else if (st >= 0 && j - last > 4) { if (last - st > 150 * q) for (var k = st; k <= last; k++) { a[at(i, k)] = 0; keep[at(i, k)] = 1; } st = -1; } } }
    }
    rules(ev, w, h, function (i, j) { return j * w + i; }, lv); rules(eh, h, w, function (i, j) { return i * w + j; }, lh);
    var I = new Int32Array((w + 1) * (h + 1));
    for (y = 0; y < h; y++) { var r = 0; for (i = 0; i < w; i++) { r += ev[y * w + i] | eh[y * w + i]; I[(y + 1) * (w + 1) + i + 1] = I[y * (w + 1) + i + 1] + r; } }
    /* the line nearest an edge, within `reach` of it: a row (or column) that is ruled along most of the box */
    function lineAt(keep, across, pos, from, to, reach, limit) {
      var best = null, a = Math.round(from * q) + 3, b = Math.round(to * q) - 3, c0 = Math.round(pos * q), R = Math.max(1, Math.round(reach * q)); if (b - a < 8) return null;
      for (var d = 0; d <= R; d++) { for (var sg = -1; sg <= 1; sg += 2) { var c = c0 + sg * d, n = 0; if (c < 0 || c >= limit) continue; for (var t = a; t < b; t++) n += keep[across ? c * w + t : t * w + c]; if (n > (b - a) * 0.8) { best = c; break; } } if (best !== null) break; }
      return best === null ? null : (best + 0.5) / q;
    }
    function snap(r) {
      var my = Math.min(7, r.h * 0.22), mx = Math.min(7, r.w * 0.22), t = lineAt(lh, true, r.y, r.x, r.x + r.w, my, h), b = lineAt(lh, true, r.y + r.h, r.x, r.x + r.w, my, h), l = lineAt(lv, false, r.x, r.y, r.y + r.h, mx, w), e = lineAt(lv, false, r.x + r.w, r.y, r.y + r.h, mx, w);
      var x0 = l === null ? r.x : l, y0 = t === null ? r.y : t, x1 = e === null ? r.x + r.w : e, y1 = b === null ? r.y + r.h : b; return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, ruled: t !== null && b !== null && l !== null && e !== null };
    }
    function count(r) {
      var a = clamp(Math.floor(r.x * q), 0, w), b = clamp(Math.ceil((r.x + r.w) * q), 0, w), t = clamp(Math.floor(r.y * q), 0, h), u = clamp(Math.ceil((r.y + r.h) * q), 0, h), z = w + 1;
      return (I[u * z + b] - I[t * z + b] - I[u * z + a] + I[t * z + a]) / (q * q);
    }
    return { count: count, snap: snap };
  }

  /* o: { stage, el(tag, attrs, ...kids), segs(text) -> nodes, still() -> reduced motion, port() -> { top, bottom } of the window the chip may use,
          press(id, { open, node, at }), hover(id or null), drag() -> the last press was a drag, spoke() -> redraw what depends on the open chip } */
  function make(o) {
    var S = { hv: null, sel: null, leaving: null, open: false, view: 'R', f: 0, w: 1, q: 0, o: 0, l: 0, p: 1 };
    var pages = [], items = {}, order = [], minF = 0.05, chip = null, hoverChip = null, hvT = 0, introT = 0, breath = [], from = null, line = null, gen = 0, began = false;
    var gl = null; /* the move between one column and two: { side, k(p): the pictures' extra scale, step(p) } */

    /* ---------- motion: one clock for everything that moves ---------- */
    var runs = {}, raf = 0;
    function go(n, to, ms, delay, done) {
      delete runs[n];
      if (o.still() || S[n] === to || typeof requestAnimationFrame !== 'function') { S[n] = to; frame(n); if (done) done(); return; }
      runs[n] = { from: S[n], to: to, ms: ms, t0: performance.now() + (delay || 0), done: done };
      if (!raf) raf = requestAnimationFrame(tick);
    }
    function tick() {
      raf = 0; var now = performance.now(), fin = [], any = false;
      for (var n in runs) { var r = runs[n], t = clamp((now - r.t0) / r.ms, 0, 1); S[n] = lerp(r.from, r.to, ease(t)); if (t >= 1) { delete runs[n]; if (r.done) fin.push(r.done); } else any = true; }
      frame(); fin.forEach(function (f) { f(); });
      for (n in runs) any = true;
      if (any && !raf) raf = requestAnimationFrame(tick);
    }
    /* every move under way ends now, where it was going */
    function settle() {
      for (var guard = 0; guard < 6 && Object.keys(runs).length; guard++) { var l = runs; runs = {}; var fin = []; for (var n in l) { S[n] = l[n].to; if (l[n].done) fin.push(l[n].done); } frame(); fin.forEach(function (f) { f(); }); }
    }
    function moving(n) { return !!runs[n]; }

    /* ---------- the pictures ---------- */
    function imgOf(pg) { return pg.wrap.querySelector('img'); }
    function ready(pg) { var im = imgOf(pg); return !!im && im.complete && im.naturalWidth > 0; }
    /* fn(true) once the picture is there, fn(false) when it will never be: its marks still show, on the room the picture would have taken */
    function onLoad(pg, fn) {
      if (ready(pg)) { fn(true); return; } var im = imgOf(pg), done = false; if (!im) return;
      function once(ok) { if (done) return; done = true; if (!ok) pg.wrap.style.aspectRatio = pg.W + ' / ' + pg.H; fn(ok); }
      if (im.complete && im.getAttribute('src') && im.naturalWidth === 0 && pg.failed) { once(false); return; }
      im.addEventListener('load', function () { once(true); }, { once: true }); im.addEventListener('error', function () { pg.failed = true; once(false); }, { once: true });
    }
    /* the on-screen size of a picture pixel; during the move between layouts the column is drawn scaled */
    function kOf(pg) { return gl && pg.side === gl.side ? gl.k(S.p) : 1; }
    function gOf(pg) { return pg.wrap.clientWidth * kOf(pg) / pg.W; }
    function sizeOf(pg, g) { return VT.cornerSize(minF * pg.W * g); }
    function shown(pg) { return pg.wrap.clientWidth > 0; }
    function near(pg) {
      if (!shown(pg)) return false;
      var r = pg.wrap.getBoundingClientRect(); return r.bottom > -innerHeight / 2 && r.top < innerHeight * 1.5;
    }
    function pageAt(side, key) { return pages.filter(function (p) { return p.side === side && p.key === key; })[0] || null; }
    function focusOf(id) { return S.sel === id || S.leaving === id ? S.f : 0; }
    /* A mark that touches another draws inside its own area, so two neighbours always have a clear gap between them; one alone steps outside and covers nothing in it. In focus its
       neighbours are out of play, so it steps outside too. */
    function frameOf(m, pg, g, on) {
      var z = sizeOf(pg, g), out = z.t + 1, deep = m.depth * Math.min(3.5, minF * pg.W * g * 0.1), k = (m.touch ? lerp(-z.inset, out, on) : m.r.ruled ? lerp(0, out, on) : out) - deep * (1 - on), r = VT.growR(scaled(m.q, g), k);
      var x0 = Math.max(0, r.x), y0 = Math.max(0, r.y), x1 = Math.min(pg.W * g, r.x + r.w), y1 = Math.min(pg.H * g, r.y + r.h);
      return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
    }
    function numW(no) { return no > 99 ? 28 : no > 9 ? 22 : 17; }
    function inkAt(pg, g) { return function (r) { return pg.ink ? pg.ink({ x: r.x / g, y: r.y / g, w: r.w / g, h: r.h / g }) : 0; }; }
    function places(pg, g) {
      var key = g.toFixed(3), hit = pg.placed[key]; if (hit) return hit;
      var list = pg.marks.filter(function (m) { return m.no; }), page = { x: 0, y: 0, w: pg.W * g, h: pg.H * g }, out = new Map();
      VT.placeNumbers(list.map(function (m) { return { f: frameOf(m, pg, g, 0), w: numW(m.no), depth: m.depth }; }), sizeOf(pg, g), page, inkAt(pg, g), false).forEach(function (p, i) { out.set(list[i], p); });
      var keys = Object.keys(pg.placed); if (keys.length > 12) pg.placed = {};
      return (pg.placed[key] = out);
    }
    /* the number of the change in focus, placed on its own: the others are under the frost */
    function placeSel(m, pg, g) {
      var key = g.toFixed(3); if (m.ps && m.ps.key === key) return m.ps.at;
      var at = VT.placeNumbers([{ f: frameOf(m, pg, g, 1), w: numW(m.no), depth: 0 }], sizeOf(pg, g), { x: 0, y: 0, w: pg.W * g, h: pg.H * g }, inkAt(pg, g), true)[0];
      m.ps = { key: key, at: at }; return at;
    }
    function paintPage(pg) {
      if (!shown(pg) || !pg.svg) return;
      var k = kOf(pg), g = gOf(pg), z = sizeOf(pg, g), gl0 = gl && pg.side === gl.side ? pg.wrap.clientWidth * gl.k(0) / pg.W : g, gl1 = pg.wrap.clientWidth / pg.W;
      var inv = k === 1 ? '' : 'scale(' + (1 / k).toFixed(5) + ')';
      [pg.gm, pg.gn].forEach(function (n) { if (inv) n.setAttribute('transform', inv); else n.removeAttribute('transform'); });
      var gliding = gl && pg.side === gl.side && k !== 1, P0 = places(pg, gliding ? gl0 : g), P1 = gliding ? places(pg, gl1) : P0, t = gliding ? S.p : 0;
      pg.marks.forEach(function (m) {
        var on = m.id === null ? 0 : focusOf(m.id), r = m.f = frameOf(m, pg, g, on), d = boxPath(r) + m.kids.map(function (c) { return boxPath(VT.growR(frameOf(c, pg, g, 0), 2.5)); }).join('');
        m.area.setAttribute('d', d); m.glow.setAttribute('d', d);
        for (var i = 0; i < 4; i++) m.arm[i].setAttribute('d', VT.cornerPath(r, i, z));
        if (!m.num) return;
        var a = P0.get(m), b = P1.get(m), n = a && b ? { dx: lerp(a.dx, b.dx, t), dy: lerp(a.dy, b.dy, t) } : a || b, f = on ? placeSel(m, pg, gliding ? gl1 : g) : null;
        if (on && f) n = n ? { dx: lerp(n.dx, f.dx, on), dy: lerp(n.dy, f.dy, on) } : f;
        m.at = n; if (n) m.num.setAttribute('transform', 'translate(' + (r.x + n.dx).toFixed(2) + ' ' + (r.y + n.dy).toFixed(2) + ')');
        m.num.style.display = n ? '' : 'none';
      });
      paintFrost(pg);
    }
    function paint() { pages.forEach(paintPage); overlay(); }
    /* one frame of a move: the pictures in sight only; the rest catch up when they come into it */
    function frame(only) { if (gl && gl.step) gl.step(S.p); pages.forEach(function (pg) { if (near(pg)) paintPage(pg); }); overlay(only); }

    /* ---------- the frost: the picture blurred once, then only its opacity moves; the change in focus is cut out of it with a clean edge ---------- */
    function frostOf(pg) {
      if (pg.frost) return pg.frost;
      var d = pg.frost = o.el('div', { class: 'mkfrost', 'aria-hidden': 'true' }); pg.wrap.insertBefore(d, pg.svg);
      onLoad(pg, function (ok) {
        if (pg.gen !== gen || !ok) return;
        var im = imgOf(pg), w = Math.min(pg.W, 900), h = w * pg.H / pg.W, c = sheet(w, h), x = c.getContext('2d'); x.drawImage(im, 0, 0, w, h);
        var b = 5 * w / Math.min(pg.W, 1200);
        if ('filter' in x) { var c2 = sheet(w, h), y = c2.getContext('2d'); y.drawImage(c, 0, 0); y.filter = 'blur(' + b.toFixed(1) + 'px)'; y.drawImage(c, 0, 0); y.drawImage(c, 0, 0); c = c2; } else c.style.filter = 'blur(' + b.toFixed(1) + 'px)';
        var t = sheet(24, 24), q = t.getContext('2d'); q.drawImage(im, 0, 0, 24, 24); var px = q.getImageData(0, 0, 24, 24).data, sum = 0; for (var i = 0; i < px.length; i += 4) sum += (px[i] * 3 + px[i + 1] * 6 + px[i + 2]) / 10;
        if (sum / 576 <= 128) d.classList.add('dk');
        d.append(c);
      });
      return d;
    }
    /* the places left clear on one picture, in screen pixels: sliding from the last change to this one */
    function holes(pg) {
      var id = S.sel !== null ? S.sel : S.leaving; if (id === null) return [];
      var g = gOf(pg), to = clearOf(id, pg, g);
      if (!from || S.w >= 1) return to;
      var was = clearOf(from, pg, g), out = [];
      for (var i = 0; i < Math.max(was.length, to.length); i++) out.push(lerpR(was[i] || point(to[i]), to[i] || point(was[i]), S.w));
      return out;
    }
    function clearOf(id, pg, g) {
      var it = items[id]; if (!it) return [];
      var own = pg.marks.filter(function (m) { return m.id === id; });
      if (own.length) return own.map(function (m) { return clearNow(m, g); });
      return spotsOn(it, pg).filter(function (x) { return x.kind !== 'bar'; }).map(function (x) { return scaled(x.r, g); });
    }
    /* Where a change is on a side it has no mark on: the place the connector named, never a guess. The same place on the other picture is only right when nothing around it can have
       moved, as in two versions of one image (`info.mirror`); on a page whose text moved up it is somewhere else. A thing that is gone leaves its empty place; one that was not there
       yet is a line where it went in (a window there would only show pieces of its neighbours). */
    function spotsOn(it, pg) {
      var named = it.named.filter(function (n) { return n.page === pg; });
      if (named.length) return named.map(function (n) { return { r: n.r, kind: pg.side === 'before' ? 'bar' : 'hatch' }; });
      var out = []; if (!it.info.mirror || it.marks.some(function (m) { return m.page.side === pg.side; }) || it.named.some(function (n) { return n.page.side === pg.side; })) return out;
      it.marks.forEach(function (m) { if (m.page.side !== pg.side && m.page.key === pg.key && m.r.y < pg.H && m.r.x < pg.W) out.push({ r: m.r, kind: 'mirror' }); });
      return out;
    }
    /* a side with no place to show has nothing to point at, so it stays sharp while the other is frosted: 1 when the side takes the frost */
    function frosts(id, side) {
      var it = items[id]; if (!it || !it.marks.length) return 1;
      return it.marks.some(function (m) { return m.page.side === side; }) || pages.some(function (pg) { return pg.side === side && spotsOn(it, pg).length; }) ? 1 : 0;
    }
    function paintFrost(pg) {
      if (!(S.f > 0)) { if (pg.frost) pg.frost.style.visibility = 'hidden'; pg.bar.setAttribute('d', ''); return; }
      var d = frostOf(pg), k = kOf(pg), W = pg.wrap.clientWidth, H = pg.wrap.clientHeight, g = gOf(pg);
      var now = S.sel !== null ? S.sel : S.leaving, on = now === null ? 1 : frosts(now, pg.side); if (from && S.w < 1) on = lerp(frosts(from, pg.side), on, S.w);
      d.style.visibility = on ? '' : 'hidden'; d.style.opacity = S.f * on;
      var cut = holes(pg).map(function (r) { return boxPath({ x: r.x / k, y: r.y / k, w: r.w / k, h: r.h / k }); }).join('');
      d.style.clipPath = cut ? 'path(evenodd, "M0 0H' + W + 'V' + H + 'H0Z' + cut + '")' : '';
      var id = S.sel !== null ? S.sel : S.leaving, it = id !== null ? items[id] : null;
      var bars = it ? spotsOn(it, pg).filter(function (x) { return x.kind === 'bar'; }) : [];
      pg.bar.setAttribute('d', bars.map(function (x) { var r = scaled(x.r, g); return boxPath({ x: r.x, y: Math.max(0, r.y - 1.5), w: r.w, h: 3 }); }).join('')); pg.bar.style.opacity = S.f * (from && S.w < 1 ? S.w : 1);
    }

    /* ---------- build: one step's marks ---------- */
    /* pages: [{ wrap, side, key, W, H }] in column order. changes: { id: { no, ..., boxes: [{ page, r, node, named }] } }. */
    function build(inp) {
      clear(); gen++; began = false; order = inp.order.slice(); items = {};
      pages = inp.pages.map(function (p) { return { wrap: p.wrap, side: p.side, key: p.key, W: p.W, H: p.H, marks: [], gen: gen, placed: {}, ink: null, frost: null }; });
      var sides = [];
      order.forEach(function (id) {
        var c = inp.changes[id], it = items[id] = { id: id, no: c.no, info: c, marks: [], named: [] };
        c.boxes.forEach(function (b) {
          var pg = pages[b.page], r = { x: Math.max(0, b.r.x), y: Math.max(0, b.r.y) }; r.w = Math.min(pg.W, b.r.x + b.r.w) - r.x; r.h = Math.min(pg.H, b.r.y + b.r.h) - r.y;
          if (b.named) { it.named.push({ page: pg, r: r }); return; }
          var m = { id: id, no: c.no, r: r, node: b.node, page: pg }; pg.marks.push(m); it.marks.push(m); sides.push(Math.min(r.w, r.h) / pg.W);
        });
      });
      minF = sides.length ? Math.min.apply(null, sides) : 0.05;
      pages.forEach(function (pg) {
        pg.svg = s('svg', { class: 'mksvg wait', 'aria-hidden': 'true' }); pg.gm = s('g', {}, pg.svg); pg.bar = s('path', { class: 'mkbar ' + pg.side }, pg.gm);
        pg.nums = s('svg', { class: 'mknums wait', 'aria-hidden': 'true' }); pg.gn = s('g', {}, pg.nums);
        var first = pg.wrap.querySelector('.bx'); pg.wrap.insertBefore(pg.svg, first); pg.wrap.append(pg.nums);
        VT.layMarks(pg.marks, minF * pg.W);
        pg.marks.slice().sort(function (a, b) { return b.r.w * b.r.h - a.r.w * a.r.h; }).forEach(function (m, i) {
          m.g = s('g', { class: 'm ' + pg.side }, pg.gm); m.area = s('path', { class: 'area', 'fill-rule': 'evenodd' }, m.g); m.glow = s('path', { class: 'glow', 'fill-rule': 'evenodd' }, m.g);
          m.arm = [0, 1, 2, 3].map(function (i) { return s('path', { class: 'arm a' + i }, m.g); });
          if (m.r.w * m.r.h > 0.5 * pg.W * pg.H) m.g.classList.add('big');
          /* the smaller of two places wins the pointer */
          if (m.node) m.node.style.zIndex = String(10 + i);
          if (!m.no) return;
          var w = numW(m.no); m.num = s('g', { class: 'num ' + pg.side }, pg.gn); s('rect', { rx: 4, width: w, height: VT.NUM_H }, m.num); s('text', { x: w / 2, y: 12 }, m.num).textContent = String(m.no);
          m.num.addEventListener('click', function (e) { if (m.node) o.press(m.id, { node: m.node, at: { x: e.clientX, y: e.clientY }, event: e }); });
          m.num.addEventListener('pointerenter', function () { hover(m.id, pg.side); }); m.num.addEventListener('pointerleave', unhover);
        });
      });
      /* every mark exists before any picture is read: one already loaded answers at once */
      pages.forEach(function (pg) {
        if (!pg.marks.length) { pg.svg.classList.remove('wait'); pg.nums.classList.remove('wait'); return; }
        var im = imgOf(pg); if (im) im.loading = 'eager'; /* both sides are fetched while the step is read, so the before is there when it opens */
        onLoad(pg, function (ok) {
          if (pg.gen !== gen) return;
          if (ok) try { var rd = readInk(im, pg.W, pg.H); pg.ink = rd.count; pg.marks.forEach(function (m) { m.r = rd.snap(m.r); }); VT.layMarks(pg.marks, minF * pg.W); } catch (e) { pg.ink = null; }
          pg.placed = {}; pg.marks.forEach(function (m) { m.ps = null; });
          pg.svg.classList.remove('wait'); pg.nums.classList.remove('wait'); paintPage(pg); begin();
        });
      });
      if (!line) { line = { svg: s('svg', { class: 'mkline', 'aria-hidden': 'true' }) }; line.defs = s('defs', {}, line.svg); line.grad = s('linearGradient', { id: 'mkgrad', gradientUnits: 'userSpaceOnUse' }, line.defs);
        [[0, 'b', 1], [0.3, 'b', 0.4], [0.5, 'm', 0.16], [0.7, 'a', 0.4], [1, 'a', 1]].forEach(function (x) { s('stop', { offset: x[0], class: 'mk' + x[1], 'stop-opacity': x[2] }, line.grad); });
        line.path = s('path', { fill: 'url(#mkgrad)' }, line.svg); line.ring = s('circle', { r: 4 }, line.svg); }
      o.stage.append(line.svg);
      watch(); sync(); paint();
    }
    function clear() {
      gen++; runs = {}; gl = null; endIntro(); breath.forEach(function (a) { a.cancel(); }); breath = []; clearTimeout(hvT);
      [chip, hoverChip].concat(fading).forEach(function (c) { if (c && c.el.parentNode) c.el.remove(); }); chip = hoverChip = null; fading = [];
      pages.forEach(function (pg) { [pg.svg, pg.nums, pg.frost].forEach(function (n) { if (n && n.parentNode) n.remove(); }); });
      if (seen) seen.disconnect(); if (line && line.svg.parentNode) line.svg.remove();
      pages = []; items = {}; order = []; from = null;
      S.hv = S.sel = S.leaving = S.spot = null; S.open = false; S.view = 'R'; S.f = S.q = S.o = S.l = 0; S.w = S.p = 1; o.stage.classList.remove('frosted', 'mkhov');
    }
    /* a picture that changes size (zoom, a column opening, the window) is drawn again before the next paint */
    var seen = null;
    function watch() {
      if (typeof ResizeObserver !== 'function') return;
      if (!seen) seen = new ResizeObserver(function () { pages.forEach(paintPage); if (!gl) { reseat(); } overlay(); });
      pages.forEach(function (pg) { seen.observe(pg.wrap); });
    }

    /* ---------- arrival, and the breath ----------
       Each change flashes its whole area once, in number order; then a faint breath travels the page in the same order, at most two moving at a time, with a rest before it begins again.
       Both live on their own layer, so pointing at a change never restarts them. */
    function endIntro() { clearTimeout(introT); pages.forEach(function (pg) { if (pg.svg) pg.svg.classList.remove('intro'); }); }
    function begin() {
      if (began || o.still()) return; began = true;
      var on = []; order.forEach(function (id) { items[id].marks.forEach(function (m) { on.push(m); }); });
      var seenId = {}, ids = []; on.forEach(function (m) { if (!seenId[m.id]) { seenId[m.id] = true; ids.push(m.id); } });
      var n = ids.length; if (!n) return;
      var step = Math.min(170, 2400 / n), end = 300 + n * step + 900, next = Math.min(800, 13000 / n), T = next * (n - 1) + BREATH + REST;
      on.forEach(function (m) { m.g.style.setProperty('--d', (300 + ids.indexOf(m.id) * step) + 'ms'); });
      if (inp0.intro && S.sel === null) { pages.forEach(function (pg) { pg.svg.classList.add('intro'); }); introT = setTimeout(endIntro, end); } else end = 0;
      if (!on[0].glow.animate) return;
      breath = on.map(function (m) { return m.glow.animate([{ fillOpacity: 0, easing: 'ease-in-out' }, { fillOpacity: 0.16, offset: BREATH / 2 / T, easing: 'ease-in-out' }, { fillOpacity: 0, offset: BREATH / T }, { fillOpacity: 0 }], { duration: T, delay: end + ids.indexOf(m.id) * next, iterations: Infinity }); });
      if (S.sel !== null) breath.forEach(function (a) { a.pause(); });
    }
    var inp0 = { intro: true };
    /* the marks of a side that has just come on show flash once, in number order, as the others did on arrival */
    function pulse(side) {
      if (o.still() || S.sel !== null) return; endIntro(); var ids = order.filter(function (id) { return items[id].marks.some(function (m) { return m.page.side === side; }); }), step = Math.min(170, 2400 / Math.max(1, ids.length));
      pages.forEach(function (pg) { if (pg.side !== side) return; pg.marks.forEach(function (m) { m.g.style.setProperty('--d', (80 + ids.indexOf(m.id) * step) + 'ms'); }); pg.svg.classList.add('intro'); }); introT = setTimeout(endIntro, 80 + ids.length * step + 900);
    }

    /* ---------- pointing ---------- */
    /* `quiet`: from the header row, which names the change already: no chip */
    function hover(id, side, quiet) {
      clearTimeout(hvT); S.hv = id; var it = items[id];
      if (!quiet && it && it.marks.length && S.sel !== id && !(S.sel !== null && S.open) && !moving('p')) {
        var sd = side || (it.marks.some(function (m) { return m.page.side === 'after' && shown(m.page); }) ? 'after' : 'before');
        if (!hoverChip || hoverChip.id !== id || hoverChip.sd !== sd) { var old = hoverChip; hoverChip = null; kill(old); var ch = makeChip(id, sd); if (seatRest(ch)) { hoverChip = ch; paintChip(ch); showChip(ch); } else ch.el.remove(); }
      }
      sync();
    }
    function unhover() { clearTimeout(hvT); hvT = setTimeout(dropHover, 110); }
    function dropHover() { clearTimeout(hvT); S.hv = null; kill(hoverChip); hoverChip = null; sync(); }
    var wasSel = false;
    function sync() {
      /* a change with no place on the page has nothing to look at: the page stays clear under its chip */
      var sel = S.sel !== null && items[S.sel].marks.length > 0; if (sel !== wasSel) { wasSel = sel; breath.forEach(function (a) { if (sel) a.pause(); else a.play(); }); }
      o.stage.classList.toggle('frosted', sel); o.stage.classList.toggle('mkhov', S.hv !== null && !sel && !!items[S.hv] && items[S.hv].marks.length > 0);
      pages.forEach(function (pg) { pg.marks.forEach(function (m) { if (m.id === null) return; [m.g, m.num].forEach(function (n) { n.classList.toggle('sel', S.sel === m.id); n.classList.toggle('hv', S.hv === m.id); }); }); });
      if (chip) { if (chip.v) chip.sf.setAttribute('aria-expanded', String(S.open)); if (chip.sw) { chip.sw.dataset.v = S.view; var t = S.view === 'R' ? 'Show enlarged pictures' : 'Show the edited text'; chip.sw.setAttribute('aria-label', t); chip.sw.title = t; } }
      if (o.spoke) o.spoke();
    }

    /* ---------- the chip: one surface, two layers laid out at their final size. Opening uncovers and crossfades; no text is ever resized or rewrapped ---------- */
    var fading = [];
    function hasText(it) { return it.info.before !== null || it.info.after !== null; }
    function badge(it) { return o.el('span', { class: 'mkn' + (it.info.gone ? ' b' : '') }, String(it.no)); }
    function arrow() { var g = s('svg', { width: 13, height: 8, viewBox: '0 0 13 8', class: 'mkarrow' }); s('path', { d: 'M0 4h11M8 1l3.5 3L8 7' }, g); return g; }
    function cutText(t) { return t.length > 34 ? t.slice(0, 32).replace(/\s+$/, '') + '…' : t; }
    /* the change's name row: number, name, place, count, what it is when it carries no values. The header row and the closed chip share it */
    function nameRow(it) {
      var c = it.info, kids = [badge(it)];
      if (c.error) kids.push(o.el('span', { class: 'mkerr', 'aria-hidden': 'true' }, '✖'));
      kids.push(o.el('b', { class: 'mkname' }, o.segs(c.name))); if (c.place) kids.push(o.el('span', { class: 'mkpl' }, o.segs(c.place)));
      if (c.word) kids.push(o.el('span', { class: 'mkpl' }, c.word));
      if (c.count > 1) kids.push(o.el('span', { class: 'mkpl' }, '×' + c.count));
      return kids;
    }
    function redNode(it) {
      var n = o.el('span', { class: 'mkop mkred' }), seg = VT.redline(it.info.before === null ? undefined : it.info.before, it.info.after === null ? undefined : it.info.after);
      seg.forEach(function (x, i) { if (i) n.append(' '); if (x.k) n.append(o.el(x.k, {}, o.segs(x.t))); else o.segs(x.t).forEach(function (t) { n.append(t); }); });
      return n;
    }
    /* the picture of one place, enlarged: on a long text, the lines that hold the change */
    function cropOf(m) {
      var r = m.touch ? VT.growR(m.r, -Math.min(4, m.r.h * 0.1)) : m.r, hl = (items[m.id].info.words || []).filter(function (w) { return w.page === pages.indexOf(m.page); });
      if (hl.length) { var t = Infinity, b = -Infinity, lh = 0; hl.forEach(function (w) { t = Math.min(t, w.r.y); b = Math.max(b, w.r.y + w.r.h); lh = Math.max(lh, w.r.h); }); if (r.h > lh * 2.6 && b - t < r.h * 0.8) { t = Math.max(r.y, t - lh * 0.5); b = Math.min(r.y + r.h, b + lh * 0.5); r = { x: r.x, y: t, w: r.w, h: b - t }; } }
      return r;
    }
    function cutNode(m, r, z) {
      var w = r.w * z, h = r.h * z, k = sheet(w * 2, h * 2), g = s('svg', {}), R = { x: 0, y: 0, w: w + 20, h: h + 16 }, i; k.style.width = w + 'px'; k.style.height = h + 'px';
      for (i = 0; i < 4; i++) s('path', { d: VT.cornerPath(R, i, { l: 12, t: 3.6 }), class: 'arm ' + m.page.side }, g);
      var n = o.el('span', { class: 'mkcut' }, k, g); n.style.width = w + 20 + 'px'; n.style.height = h + 16 + 'px';
      onLoad(m.page, function (ok) {
        if (!ok) return; var x = k.getContext('2d'), im = imgOf(m.page), sx = im.naturalWidth / m.page.W, sy = im.naturalHeight / m.page.H; x.imageSmoothingQuality = 'high'; x.drawImage(im, r.x * sx, r.y * sy, r.w * sx, r.h * sy, 0, 0, k.width, k.height);
        var px = x.getImageData(0, 0, k.width, k.height).data, tally = {}, best = '', i; for (i = 0; i < px.length; i += 4 * 37) { var q = px[i] + ',' + px[i + 1] + ',' + px[i + 2]; tally[q] = (tally[q] || 0) + 1; if (!best || tally[q] > tally[best]) best = q; }
        n.style.background = 'rgb(' + best + ')';
      });
      return n;
    }
    function sidesOf(it) { return ['before', 'after'].map(function (d) { return markIn(it, d) || it.marks.filter(function (m) { return m.page.side === d; })[0]; }).filter(Boolean); }
    function lensNode(it) {
      var ms = sidesOf(it), rs = ms.map(cropOf), big = rs.reduce(function (a, r) { return { w: Math.max(a.w, r.w), h: Math.max(a.h, r.h) }; }, { w: 1, h: 1 }), wide = big.w / big.h > 3.2;
      var z = Math.min((wide ? 540 : 280) / big.w, (wide ? 200 : 170) / big.h, 1.7);
      return o.el('span', { class: 'mkop mklens' + (wide ? ' col' : '') }, ms.map(function (m, i) { return cutNode(m, rs[i], z); }));
    }
    /* whether a change's two places look different, when its words are the same on both sides */
    function looksNew(it) {
      var ms = sidesOf(it); if (ms.length < 2 || !ready(ms[0].page) || !ready(ms[1].page)) return false;
      if (Math.abs(ms[0].r.w - ms[1].r.w) > 2 || Math.abs(ms[0].r.h - ms[1].r.h) > 2) return true;
      var w = Math.min(600, Math.round(ms[0].r.w)), h = Math.max(1, Math.round(w * ms[0].r.h / ms[0].r.w)); if (h > 600) { w = Math.max(1, Math.round(w * 600 / h)); h = 600; }
      var d = ms.map(function (m) { var c = sheet(w, h), x = c.getContext('2d', { willReadFrequently: true }), im = imgOf(m.page), k = im.naturalWidth / m.page.W; x.drawImage(im, m.r.x * k, m.r.y * k, m.r.w * k, m.r.h * k, 0, 0, w, h); return x.getImageData(0, 0, w, h).data; });
      var off = 0; for (var i = 0; i < d[0].length; i += 4) if (Math.abs(d[0][i] - d[1][i]) + Math.abs(d[0][i + 1] - d[1][i + 1]) + Math.abs(d[0][i + 2] - d[1][i + 2]) > 90) off++;
      return off > 6;
    }
    /* what an opened chip shows first: the edited text; the pictures when there is no text, when it is a long list, or when the text is the same and the pictures are not */
    /* a value that is a long list (every setting of a chart) is not something to read in a chip */
    function isList(v) { return typeof v === 'string' && (v.split('\n').length > 3 || v.length > 900); }
    function firstView(it) { if (!hasText(it)) return it.marks.length ? 'L' : 'R'; if (it.marks.length && (isList(it.info.before) || isList(it.info.after))) return 'L'; return it.info.before !== null && it.info.before === it.info.after && looksNew(it) ? 'L' : 'R'; }
    function openable(id) { return !!items[id]; }
    /* a change with no values and no place: what the connector said of it, else that it has no place. Never an empty chip */
    function sayNode(it) { return o.el('span', { class: 'mkop mkred mksay' }, it.info.title ? o.segs(it.info.title) : [o.el('b', {}, o.segs(it.info.name)), o.el('span', { class: 'mkpl' }, ' Not marked on the page')]); }
    function freeze(n) {
      var w = Math.ceil(n.getBoundingClientRect().width) + 1;
      if (n.classList.contains('mkred')) { var g = document.createRange(); g.selectNodeContents(n); var b = n.getBoundingClientRect(), R = -Infinity; Array.prototype.forEach.call(g.getClientRects(), function (q) { R = Math.max(R, q.right); }); if (isFinite(R) && n.scrollHeight <= n.clientHeight + 1) w = Math.min(w, Math.ceil(R - b.left + parseFloat(getComputedStyle(n).paddingRight)) + 1); }
      n.style.width = w + 'px'; return { w: w, h: Math.ceil(n.getBoundingClientRect().height) };
    }
    function glyph(k) { var g = s('svg', { width: 16, height: 16, viewBox: '0 0 16 16', class: 'i' + k }); s('path', { d: k === 'L' ? 'M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9M10.4 10.4 13.5 13.5' : 'M2.5 4h11M2.5 8h7M2.5 12h9' }, g); return g; }
    function swap() { if (!chip || !chip.sw) return; S.view = S.view === 'R' ? 'L' : 'R'; go('l', S.view === 'L' ? 1 : 0, 280); sync(); }
    function makeChip(id, sd) {
      var it = items[id], c = it.info, el = o.el('div', { class: 'mkchip', 'data-change': id }), sf = o.el('div', { class: 'mksf', role: 'button', tabindex: '-1', 'aria-label': c.say }), cl = o.el('span', { class: 'mkcl' }, nameRow(it));
      if (hasText(it) && c.before !== c.after) {
        var b = c.before, a = c.after;
        if (b !== null && a !== null && Math.max(b.length, a.length) > 28) { var w = VT.redline(b, a), pick = function (k) { return w.filter(function (x) { return x.k === k; }).map(function (x) { return x.t; }).join(' '); }; if (pick('del') && pick('ins')) { b = pick('del'); a = pick('ins'); } }
        if (b !== null) cl.append(o.el('span', { class: 'vb' + (c.error === 'before' || c.error === 'both' ? ' err' : '') }, o.segs(cutText(b)))); if (a !== null && b !== null) cl.append(arrow()); if (a !== null) cl.append(o.el('span', { class: 'va' + (c.error === 'after' || c.error === 'both' ? ' err' : '') }, o.segs(cutText(a))));
      }
      if (c.title) el.setAttribute('title', c.title);
      sf.append(cl); el.append(sf); el.style.opacity = 0; o.stage.append(el);
      var ch = { id: id, el: el, sf: sf, cl: cl, sd: sd, alpha: 0, o: 0, l: 0 }; ch.cs = freeze(cl); ch.cs.h = CHIP_H; ch.os = ch.cs; sf.style.width = ch.cs.w + 'px'; sf.style.height = CHIP_H + 'px';
      sf.addEventListener('click', function (e) { if (e && e.stopPropagation) e.stopPropagation(); clearTimeout(ch.late); if (o.drag() || picked(sf) || (e && e.detail > 1)) return;
        /* a click on the words may be the first half of a double click that picks one out: the chip waits to see before it closes */
        if (S.sel === id && S.open && e && e.target && e.target.closest && e.target.closest('.mkred')) { ch.late = setTimeout(function () { if (chip === ch && S.open && !picked(sf)) toggle(); }, 280); return; }
        if (S.sel === id) toggle(); else o.press(id, { open: true, event: e }); });
      sf.addEventListener('keydown', function (e) { if ((e.key === 'Enter' || e.key === ' ') && e.target === sf) { e.preventDefault(); e.stopPropagation(); if (S.sel === id) toggle(); } });
      el.addEventListener('pointerenter', function () { clearTimeout(hvT); }); el.addEventListener('pointerleave', unhover);
      return ch;
    }
    /* words selected inside the chip: the click that ends a selection opens or closes nothing */
    function picked(n) { var q = root.getSelection ? root.getSelection() : null; return !!q && !q.isCollapsed && !!q.anchorNode && n.contains(q.anchorNode); }
    /* the opened views are made when a change is selected, measured before any of them shows */
    function fillChip(ch) {
      var it = items[ch.id]; if (ch.v || !openable(ch.id)) return;
      ch.v = {}; if (hasText(it)) ch.v.R = redNode(it); if (it.marks.length) ch.v.L = lensNode(it); if (!ch.v.R && !ch.v.L) ch.v.R = sayNode(it);
      var two = !!(ch.v.R && ch.v.L); ch.z = {};
      for (var k in ch.v) { if (two) ch.v[k].classList.add('two'); ch.sf.append(ch.v[k]); ch.z[k] = freeze(ch.v[k]); }
      ch.z.R = ch.z.R || ch.z.L; ch.z.L = ch.z.L || ch.z.R; ch.os = { w: Math.max(ch.z.R.w, ch.z.L.w), h: Math.max(ch.z.R.h, ch.z.L.h) };
      ch.sf.setAttribute('aria-expanded', 'false'); ch.sf.setAttribute('tabindex', '0');
      if (two) { var b = ch.sw = o.el('button', { type: 'button', class: 'mksw' }); b.append(glyph('L'), glyph('R')); b.addEventListener('click', function (e) { if (e && e.stopPropagation) e.stopPropagation(); ch.swapped = true; swap(); }); ch.el.append(b); }
      ch.sf.style.width = Math.max(ch.cs.w, ch.os.w) + 'px'; ch.sf.style.height = Math.max(CHIP_H, ch.os.h) + 'px';
    }
    /* stage coordinates */
    function origin(pg, S0) { var r = pg.wrap.getBoundingClientRect(); return { x: r.left - S0.left, y: r.top - S0.top }; }
    function inStage(r, pg, S0) { var q = origin(pg, S0); return { x: r.x + q.x, y: r.y + q.y, w: r.w, h: r.h }; }
    function room(S0) { var p = o.port(); return { x: 0, y: p.top - S0.top, w: S0.width, h: Math.max(60, p.bottom - p.top) }; }
    /* the first place that fits without touching the change's places, their numbers or the line; else the one that touches least */
    function seat(sz, by, avoid, B) {
      var g = 13, best = null, i; function X(x) { return clamp(x, B.x, Math.max(B.x, B.x + B.w - sz.w)); } function Y(y) { return clamp(y, B.y, Math.max(B.y, B.y + B.h - sz.h)); }
      var c = [[by.x, by.y + by.h + g], [by.x, by.y - g - sz.h], [by.x + by.w + g, by.y], [by.x - g - sz.w, by.y], [by.x, by.y + by.h + 34], [by.x, by.y - 34 - sz.h]];
      for (i = 0; i < c.length; i++) { var r = { x: X(c[i][0]), y: Y(c[i][1]), w: sz.w, h: sz.h }, bad = 0; avoid.forEach(function (a) { bad += VT.shareR(r, a); }); if (bad === 0) return r; if (!best || bad < best.bad) { best = r; best.bad = bad; } }
      return best;
    }
    function numRect(m, pg, g, sel) { var f = frameOf(m, pg, g, sel ? 1 : 0), n = sel ? placeSel(m, pg, g) : places(pg, g).get(m); return n ? { x: f.x + n.dx, y: f.y + n.dy, w: numW(m.no), h: VT.NUM_H } : null; }
    /* the place that was pressed, when a change has several, and on the other side the one that goes with it: the same place in the list when both sides list as many, else the nearest */
    function pressedIn(it, side) {
      var sp = S.spot; if (!sp || S.sel !== it.id && S.leaving !== it.id || sp.id !== it.id) return null; if (sp.page.side === side) return shown(sp.page) ? sp : null;
      var mine = it.marks.filter(function (m) { return m.page.side === sp.page.side && m.page.key === sp.page.key; }), other = it.marks.filter(function (m) { return m.page.side === side && m.page.key === sp.page.key && shown(m.page); });
      if (other.length === mine.length) return other[mine.indexOf(sp)] || null;
      return other.slice().sort(function (a, b) { return Math.hypot(a.r.x - sp.r.x, a.r.y - sp.r.y) - Math.hypot(b.r.x - sp.r.x, b.r.y - sp.r.y); })[0] || null;
    }
    function markIn(it, side) { var sp = pressedIn(it, side); if (sp) return sp; var ms = it.marks.filter(function (m) { return m.page.side === side && shown(m.page); }), v = null; ms.forEach(function (m) { if (!v && inView(m.page, m.r)) v = m; }); return v || ms[0] || null; }
    /* a place whose middle is in the part of its column that is on screen */
    function inView(pg, r) {
      var g = gOf(pg), q = pg.wrap.getBoundingClientRect(), x = q.left + (r.x + r.w / 2) * g, y = q.top + (r.y + r.h / 2) * g, h = (pg.wrap.closest('.pscroll') || pg.wrap.closest('.vw[data-pane]') || pg.wrap).getBoundingClientRect(), p = o.port();
      return x >= h.left - 1 && x <= h.right + 1 && y >= Math.max(h.top, p.top - 8) - 1 && y <= Math.min(h.bottom, p.bottom + 8) + 1;
    }
    function seatRest(ch) {
      var S0 = o.stage.getBoundingClientRect(), it = items[ch.id], m = markIn(it, ch.sd) || markIn(it, ch.sd === 'after' ? 'before' : 'after'); if (!m) return false;
      var g = gOf(m.page), r = inStage(scaled(m.r, g), m.page, S0), n = numRect(m, m.page, g, false), avoid = [VT.growR(r, 6)]; if (n) avoid.push(VT.growR(inStage(n, m.page, S0), 3));
      ch.rest = seat(ch.cs, r, avoid, room(S0)); ch.by = { m: m, x: r.x, y: r.y }; return true;
    }
    /* Every place the open chip will use is decided here, before any of it shows, with the columns where they end up. */
    function seatSplit(ch) {
      var S0 = o.stage.getBoundingClientRect(), B = room(S0), it = items[ch.id];
      if (!it.marks.length) {
        var v = o.stage.getBoundingClientRect(), hc = o.headAt ? o.headAt(ch.id) : null, x = hc === null ? B.x + 22 : hc - v.left, y = B.y + 22, at = function (z) { return { x: clamp(x, B.x + 22, Math.max(B.x + 22, B.x + B.w - 22 - z.w)), y: y }; };
        ch.at = ch.z ? { R: at(ch.z.R), L: at(ch.z.L) } : null; ch.cc = ch.at ? ch.at.R : at(ch.cs); ch.by = null; return;
      }
      var spots = {}, avoid = []; ['before', 'after'].forEach(function (d) { var q = placeOn(it, d, S0); if (q) { spots[d] = q; avoid.push(VT.growR(q.r, 7)); } });
      it.marks.forEach(function (m) { if (!shown(m.page)) return; avoid.push(inStage(clearNow(m, gOf(m.page)), m.page, S0)); var n = numRect(m, m.page, gOf(m.page), true); if (n) avoid.push(VT.growR(inStage(n, m.page, S0), 3)); });
      if (spots.before && spots.after && spots.after.r.x > spots.before.r.x + spots.before.r.w) { var a = spots.after.r, b = spots.before.r, y0 = Math.min(a.y + a.h / 2, b.y + b.h / 2), y1 = Math.max(a.y + a.h / 2, b.y + b.h / 2); avoid.push({ x: b.x + b.w, y: y0 - 7, w: a.x - b.x - b.w, h: y1 - y0 + 14 }); }
      var main = markIn(it, 'after') ? spots.after : spots.before || spots.after, mm = markIn(it, 'after') || markIn(it, 'before'); if (!main || !mm) return;
      ch.cc = seat(ch.cs, main.r, avoid, B); if (ch.z) ch.at = { R: seat(ch.z.R, main.r, avoid, B), L: seat(ch.z.L, main.r, avoid, B) };
      var q = inStage(scaled(mm.r, gOf(mm.page)), mm.page, S0); ch.by = { m: mm, x: q.x, y: q.y };
    }
    /* where a change is on one side, in stage coordinates: its mark, else the place it has none */
    function placeOn(it, side, S0) {
      var m = markIn(it, side); if (m) { var g = gOf(m.page), r = clearNow(m, g); return { r: inStage(r, m.page, S0), page: m.page, own: true, src: m.r }; }
      for (var i = 0; i < pages.length; i++) { var pg = pages[i]; if (pg.side !== side || !shown(pg)) continue; var sp = spotsOn(it, pg)[0]; if (sp) { var q = scaled(sp.r, gOf(pg)); if (sp.kind === 'bar') q.h = 0; return { r: inStage(q, pg, S0), page: pg, own: false, src: sp.kind === 'bar' ? { x: sp.r.x, y: sp.r.y, w: sp.r.w, h: 0 } : sp.r }; } }
      return null;
    }
    function clearNow(m, g) { return m.touch || m.r.ruled ? VT.growR(scaled(m.q, g), 1) : frameOf(m, m.page, g, 1); }
    /* a page that changed size under a chip: it is seated again, at once */
    function reseat() { if (chip && S.sel !== null) { seatSplit(chip); chip.rest = null; } if (hoverChip) { if (!seatRest(hoverChip)) { kill(hoverChip); hoverChip = null; } } }
    function showChip(ch) { ch.dir = 1; fadeChip(ch); }
    function fadeChip(ch) {
      var st = {}, a0 = ch.alpha, to = ch.dir > 0 ? 1 : 0, t0 = performance.now(); ch.st = st;
      function end() { ch.alpha = to; paintChip(ch); if (!to) { ch.el.remove(); fading = fading.filter(function (x) { return x !== ch; }); } }
      if (o.still() || typeof requestAnimationFrame !== 'function') { end(); return; }
      requestAnimationFrame(function f(now) { if (ch.st !== st) return; var t = clamp((performance.now() - t0) / 140, 0, 1); if (t >= 1) { end(); return; } ch.alpha = lerp(a0, to, t); paintChip(ch); requestAnimationFrame(f); });
    }
    function kill(ch) { if (!ch || ch.dir < 0) return; ch.dir = -1; ch.lastO = ch.o || 0; fading.push(ch); ch.el.classList.add('off'); fadeChip(ch); }
    function paintChip(ch) {
      var live = ch === chip, op = live ? S.o : ch.dir < 0 ? ch.lastO || 0 : 0; ch.o = op;
      var cp = ch.cc || ch.rest; if (ch.rest && ch.cc && live) cp = { x: lerp(ch.rest.x, ch.cc.x, S.p), y: lerp(ch.rest.y, ch.cc.y, S.p) }; else if (ch.rest && !ch.cc) cp = ch.rest;
      if (ch.dir < 0 && ch.pos) cp = ch.pos; if (!cp) return; if (!(ch.dir < 0)) ch.pos = cp;
      /* it follows its place as a column scrolls, and waits out of sight while that place is */
      var dx = 0, dy = 0, seenNow = true;
      if (ch.by && !gl) { var S0 = o.stage.getBoundingClientRect(), r = inStage(scaled(ch.by.m.r, gOf(ch.by.m.page)), ch.by.m.page, S0); dx = r.x - ch.by.x; dy = r.y - ch.by.y; seenNow = inView(ch.by.m.page, ch.by.m.r); }
      var off = !items[ch.id] || !items[ch.id].marks.length, l = live ? (ch.l = S.l) : ch.l || 0, zR = ch.z ? ch.z.R : ch.cs, zL = ch.z ? ch.z.L : ch.cs, os = { w: lerp(zR.w, zL.w, l), h: lerp(zR.h, zL.h, l) };
      var oc = ch.at ? { x: lerp(ch.at.R.x, ch.at.L.x, l), y: lerp(ch.at.R.y, ch.at.L.y, l) } : cp, x = lerp(cp.x, oc.x, op) + dx, y = lerp(cp.y, oc.y, op) - (off ? (1 - op) * 14 : 0) + dy;
      /* carried along by a scroll, it stays whole on the stage while its place is in sight */
      if (dx) x = clamp(x, 0, Math.max(0, o.stage.clientWidth - lerp(ch.cs.w, os.w, op)));
      ch.el.style.transform = 'translate(' + x.toFixed(2) + 'px,' + y.toFixed(2) + 'px)';
      var W = ch.sf.offsetWidth, H = ch.sf.offsetHeight, w = lerp(off ? Math.min(os.w, 120) : ch.cs.w, os.w, op), h = lerp(CHIP_H, os.h, op);
      ch.sf.style.clipPath = 'inset(0 ' + (W - w).toFixed(2) + 'px ' + (H - h).toFixed(2) + 'px 0 round ' + lerp(8, 10, op).toFixed(1) + 'px)';
      ch.cl.style.opacity = off ? 0 : clamp(1 - op * 2.2, 0, 1); ch.cl.style.visibility = ch.cl.style.opacity > 0 ? '' : 'hidden';
      if (ch.v) {
        var a = clamp((op - 0.3) / 0.6, 0, 1); for (var k in ch.v) { var on = !ch.sw ? 1 : clamp((k === 'L' ? l : 1 - l) * 2 - 1, 0, 1); ch.v[k].style.opacity = a * on; ch.v[k].style.visibility = a * on ? 'visible' : 'hidden'; }
        if (ch.sw) { ch.sw.style.transform = 'translate(' + (w - 36).toFixed(2) + 'px,' + lerp(12, 8, l).toFixed(2) + 'px)'; ch.sw.style.opacity = a; ch.sw.style.visibility = a > 0.02 ? 'visible' : 'hidden'; }
      }
      ch.el.style.opacity = ch.alpha * (off ? clamp(op * 2, 0, 1) : 1); ch.el.style.visibility = seenNow && !(off && !op) ? '' : 'hidden';
    }

    /* ---------- the line: one thickness, strong at each place, faint where the two sides meet ---------- */
    function paintLine() {
      if (!line) return;
      var id = S.sel !== null ? S.sel : S.leaving, it = id !== null ? items[id] : null, on = it && S.q > 0 && it.marks.length > 0, S0 = on ? o.stage.getBoundingClientRect() : null, b = on ? placeOn(it, 'before', S0) : null, a = on ? placeOn(it, 'after', S0) : null;
      /* a place out of sight has no end to draw to; columns one above the other have no gutter to cross */
      if (!b || !a || !inView(b.page, b.src) || !inView(a.page, a.src) || a.page.wrap.getBoundingClientRect().left < b.page.wrap.getBoundingClientRect().right - 2 && !hostsApart(b.page, a.page)) { line.svg.style.visibility = 'hidden'; return; }
      line.svg.style.visibility = ''; var B = b.r, A = a.r;
      if (from && S.w < 1 && items[from] && items[from].marks.length) { var fb = placeOn(items[from], 'before', S0), fa = placeOn(items[from], 'after', S0); if (fb && fa) { B = lerpR(fb.r, B, S.w); A = lerpR(fa.r, A, S.w); } }
      var hb = hostRect(b.page), ha = hostRect(a.page), gap = 7, x1 = Math.min(B.x + B.w + gap, hb.right - S0.left), y1 = B.y + B.h / 2, x2 = Math.max(A.x - gap, ha.left - S0.left), y2 = A.y + A.h / 2, T = 0.8, N = 36, up = [], dn = [], mx = (x1 + x2) / 2;
      for (var i = 0; i <= N; i++) {
        var t = i / N, u = 1 - t, x = u * u * u * x1 + 3 * u * u * t * mx + 3 * u * t * t * mx + t * t * t * x2, y = u * u * u * y1 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y2, ddx = 3 * u * u * (mx - x1) + 3 * t * t * (x2 - mx), ddy = 6 * u * t * (y2 - y1), L = Math.hypot(ddx, ddy) || 1;
        up.push((x - ddy / L * T).toFixed(2) + ' ' + (y + ddx / L * T).toFixed(2)); dn.unshift((x + ddy / L * T).toFixed(2) + ' ' + (y - ddx / L * T).toFixed(2));
      }
      line.path.setAttribute('d', 'M' + up.join('L') + 'L' + dn.join('L') + 'Z'); line.path.style.opacity = S.q;
      line.grad.setAttribute('x1', x1); line.grad.setAttribute('x2', Math.max(x2, x1 + 1)); line.grad.setAttribute('y1', 0); line.grad.setAttribute('y2', 0);
      var half = !b.own || !a.own; line.ring.style.opacity = half ? S.q : 0; if (half) { line.ring.setAttribute('class', b.own ? 'mka' : 'mkb'); line.ring.setAttribute('cx', b.own ? x2 : x1); line.ring.setAttribute('cy', b.own ? y2 : y1); }
    }
    function hostRect(pg) { return (pg.wrap.closest('.pscroll') || pg.wrap.closest('.vw[data-pane]') || pg.wrap).getBoundingClientRect(); }
    function hostsApart(b, a) { return hostRect(b).right <= hostRect(a).left + 2; }
    function overlay() { paintLine(); if (chip) paintChip(chip); if (hoverChip) paintChip(hoverChip); }
    var scRaf = 0;
    function scrolled() { if (!pages.length || scRaf || typeof requestAnimationFrame !== 'function') return; scRaf = requestAnimationFrame(function () { scRaf = 0; if (S.f > 0) pages.forEach(function (pg) { if (near(pg)) paintFrost(pg); }); overlay(); }); }

    /* ---------- focus ---------- */
    /* put one change in focus: everything else goes behind the frost. `glide`: the columns are about to move (review.js has put the end layout in place) */
    function select(id, opt) {
      opt = opt || {}; var it = items[id]; if (!it) return; endIntro(); clearTimeout(hvT);
      var was = S.sel, open = !!opt.open && openable(id), spot = opt.node ? it.marks.filter(function (m) { return m.node === opt.node; })[0] || null : null;
      /* another place of the change already in focus: the line and the chip go there */
      if (was === id && spot && spot !== S.spot) {
        /* its enlarged pictures are of the place they belong to, so the chip is made again for this one */
        S.spot = spot; kill(chip); chip = makeChip(id, spot.page.side); fillChip(chip); if (!chip.sw) { S.view = chip.v.L ? 'L' : 'R'; S.l = chip.v.L ? 1 : 0; } seatSplit(chip); showChip(chip); sync(); frame(); return;
      }
      if (was === id) { if (open && !S.open) toggle(); return; }
      S.spot = spot;
      var keep = hoverChip && hoverChip.id === id && was === null ? hoverChip : null; if (hoverChip && !keep) kill(hoverChip); hoverChip = null; kill(chip);
      var travel = was !== null && items[was].marks.length && it.marks.length; from = travel ? was : null; S.sel = id; S.leaving = null; S.view = 'R'; delete runs.l; S.l = 0;
      var ch = chip = keep || makeChip(id, it.info.gone ? 'before' : 'after'); fillChip(ch); if (firstView(it) === 'L' && ch.v && ch.v.L) { S.view = 'L'; S.l = 1; }
      /* the two places can only be compared once both pictures are here */
      else if (ch.sw && it.info.before !== null && it.info.before === it.info.after) sidesOf(it).forEach(function (m) { if (!ready(m.page)) onLoad(m.page, function () { if (chip === ch && !ch.swapped && S.view === 'R' && firstView(it) === 'L') swap(); }); });
      if (!opt.glide || !keep) ch.rest = null; seatSplit(ch);
      if (!it.marks.length) open = true;
      if (was !== null) { S.w = 0; go('w', 1, 360, 0, function () { from = null; }); S.open = open; S.o = open && travel ? 1 : 0; if (open && !travel) go('o', 1, 300); if (it.marks.length) go('q', 1, 200); else go('q', 0, 120); var f = it.marks.length ? 1 : 0; if (S.f !== f) go('f', f, 200); }
      else { S.w = 1; S.o = 0; S.open = open; if (it.marks.length) { S.q = 0; go('q', 1, 260, opt.glide ? 330 : 80); } go('f', it.marks.length ? 1 : 0, opt.glide ? 440 : 260); if (open) go('o', 1, 300, opt.glide ? 380 : it.marks.length ? 160 : 0); }
      if (!keep) showChip(ch); sync(); frame();
    }
    function toggle() { if (!chip || !chip.v || S.sel === null) return; if (S.open && !items[S.sel].marks.length) { o.back(); return; } S.open = !S.open; go('o', S.open ? 1 : 0, 300); sync(); }
    /* the frost clears; the columns stay as they are */
    function unfocus(ms) {
      if (S.sel === null) return; S.leaving = S.sel; S.sel = null; S.open = false; S.w = 1; from = null; delete runs.w; delete runs.o; var ch = chip; chip = null; kill(ch);
      go('q', 0, 150); go('f', 0, ms || 260, 0, function () { S.leaving = null; frame(); }); sync();
    }
    /* run the move between one column and two: `move` is { side, k(p), step(p) }, p going to `to` (1 is two columns); done runs once it ends */
    function glide(move, start, to, ms, done) { gl = move; S.p = start; go('p', to, ms, 0, function () { gl = null; S.p = 1; if (done) done(); pages.forEach(paintPage); overlay(); }); if (gl) frame(); }
    /* a press on the place the line is on, or on the one that goes with it across the sides */
    function onSpot(node) { var it = S.sel !== null ? items[S.sel] : null; return !!it && ['before', 'after'].some(function (d) { var m = pressedIn(it, d); return !!m && m.node === node; }); }
    return { onSpot: onSpot, pulse: pulse, build: build, clear: clear, paint: paint, hover: hover, unhover: unhover, dropHover: dropHover, select: select, unfocus: unfocus, toggle: toggle, swap: swap, settle: settle, scrolled: scrolled, glide: glide, nameRow: function (id) { return nameRow(items[id]); },
      state: function () { return { sel: S.sel, open: S.open, view: S.view, hv: S.hv, f: S.f, p: S.p, moving: Object.keys(runs).length > 0 }; }, openable: openable, intro: function (on) { inp0.intro = on; }, progress: function () { return S.p; } };
  }
  root.CoCheckMarks = { make: make };
})(typeof globalThis !== 'undefined' ? globalThis : this);
