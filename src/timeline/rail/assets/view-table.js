/* The pure half of the review page's drawing: a View (src/timeline/render/types.ts) in, a plain description of each pane out.
   review.js turns the description into DOM; the tests run this file in node. No DOM here, no markup built. */
(function (root) {
  'use strict';
  var SHA = /^[0-9a-f]{64}$/;

  function flat(t) { return String(t == null ? '' : t).replace(/\s+/g, ' ').trim(); }
  /* The card clipper, ONE function: src/timeline/notes.ts (the model's cards) and the notes column of the page both use it.
     A card's text is cut at 240 characters; a pair of old and new words is cut around the first difference, both sides in one window. */
  var MAX_CARD_TEXT = 240, LEAD = 40;
  function clip(v) {
    if (v == null) return null;
    var f = String(v).replace(/\s+/g, ' ').trim();
    if (f === '') return null;
    return f.length > MAX_CARD_TEXT ? f.slice(0, MAX_CARD_TEXT - 1).replace(/\s+$/, '') + '\u2026' : f;
  }
  function clipPair(b, a) {
    var fb = b == null ? null : String(b).replace(/\s+/g, ' ').trim(), fa = a == null ? null : String(a).replace(/\s+/g, ' ').trim();
    if (fb === null || fb === '' || fa === null || fa === '' || (fb.length <= MAX_CARD_TEXT && fa.length <= MAX_CARD_TEXT)) return [clip(b), clip(a)];
    var d = 0;
    while (d < fb.length && d < fa.length && fb.charAt(d) === fa.charAt(d)) d++;
    var start = Math.max(0, d - LEAD);
    if (start > 0) { var sp = fb.lastIndexOf(' ', start + 10); if (sp >= Math.max(0, start - 20) && sp < d) start = sp + 1; }
    var room = MAX_CARD_TEXT - (start > 0 ? 1 : 0);
    function cut(t) { var body = t.length - start > room ? t.slice(start, start + room - 1).replace(/\s+$/, '') + '\u2026' : t.slice(start); return start > 0 ? '\u2026' + body : body; }
    return [cut(fb), cut(fa)];
  }
  /* The hover callout's words: a word-level diff of a change's public `before` and `after` strings, so any connector's change gets it.
     Segments in reading order, { k: 'same' | 'del' | 'add' | 'gap', t }: removed words before the added words that replace them, runs merged, and an
     unchanged run longer than 2 * DIFF_CTX + 1 words cut to DIFF_CTX words beside each change with one 'gap' (an ellipsis), so the card stays short;
     a third argument true keeps every word (no gap), for a view that must show the whole value.
     Common ends are trimmed first; the middle is a longest-common-subsequence diff when small enough, else all removed then all added. */
  var DIFF_CTX = 4, DIFF_CELLS = 200000;
  function words(t) { var f = flat(t); return f ? f.split(' ') : []; }
  function wordDiff(before, after, whole) {
    var a = words(before), b = words(after), ops = [], p = 0, s = 0;
    while (p < a.length && p < b.length && a[p] === b[p]) p++;
    while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
    var A = a.slice(p, a.length - s), B = b.slice(p, b.length - s), i, j;
    for (i = 0; i < p; i++) ops.push(['same', a[i]]);
    if (A.length && B.length && A.length * B.length <= DIFF_CELLS) {
      var n = A.length, m = B.length, L = [];
      for (i = 0; i <= n; i++) L.push(new Array(m + 1).fill(0));
      for (i = n - 1; i >= 0; i--) for (j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
      var dels = [], adds = [];
      var flush = function () { dels.forEach(function (w) { ops.push(['del', w]); }); adds.forEach(function (w) { ops.push(['add', w]); }); dels = []; adds = []; };
      i = 0; j = 0;
      while (i < n || j < m) {
        if (i < n && j < m && A[i] === B[j]) { flush(); ops.push(['same', A[i]]); i++; j++; }
        else if (j >= m || (i < n && L[i + 1][j] >= L[i][j + 1])) dels.push(A[i++]);
        else adds.push(B[j++]);
      }
      flush();
    } else {
      A.forEach(function (w) { ops.push(['del', w]); }); B.forEach(function (w) { ops.push(['add', w]); });
    }
    for (i = a.length - s; i < a.length; i++) ops.push(['same', a[i]]);
    var runs = [];
    ops.forEach(function (o) { var r = runs[runs.length - 1]; if (r && r.k === o[0]) r.w.push(o[1]); else runs.push({ k: o[0], w: [o[1]] }); });
    var out = [], changed = runs.some(function (r) { return r.k !== 'same'; }), max = whole ? Infinity : 2 * DIFF_CTX + 1;
    runs.forEach(function (r, x) {
      if (r.k !== 'same' || !changed || r.w.length <= max) { out.push({ k: r.k, t: r.w.join(' ') }); return; }
      var first = x === 0, last = x === runs.length - 1, gap = { k: 'gap', t: '…' };
      if (!first) out.push({ k: 'same', t: r.w.slice(0, DIFF_CTX).join(' ') });
      out.push(gap);
      if (!last) out.push({ k: 'same', t: r.w.slice(r.w.length - DIFF_CTX).join(' ') });
    });
    return out;
  }
  /* ---- change-first drawing (feat/change-first-views). Pure: the page turns these descriptions into DOM. ---- */
  /* The page pads a box about 0.7% of the image width on every side, clipped to the picture; the result is in percent of the picture, ready for style left/top/width/height. */
  /* a box is drawn 0.7% of the picture width out from its rect at the sides, a quarter of that above and below: a connector's line or paragraph
     rect ends between two lines of text, and the outline (its offset and width are the page's own) already clears the glyphs, so a full pad
     there would lay the edge across the next line's capitals */
  var PAD_V = 0.25;
  function padBox(rect, w, h) {
    var P = w * 0.007, V = P * PAD_V, x0 = Math.max(0, rect.x - P), y0 = Math.max(0, rect.y - V), x1 = Math.min(w, rect.x + rect.w + P), y1 = Math.min(h, rect.y + rect.h + V);
    return { left: 100 * x0 / w, top: 100 * y0 / h, width: 100 * (x1 - x0) / w, height: 100 * (y1 - y0) / h };
  }
  /* The boxes of one side of one picture as drawn, so no edge runs along a neighbour's text: `list` is [{ rect, key }] in picture pixels, `key`
     the change. Boxes of the same change that overlap or touch once padded draw as one (their union). Two boxes of different changes stacked
     one over the other (or side by side), touching or overlapping by less than half the smaller one, keep their padding away from each other:
     the shared edge sits midway between them, minus a hair, so the two outlines meet in the gap between the lines and never cross either.
     A box inside another keeps its own padding. Returns, per entry of `list`, the drawn box in percent ({ left, top, width, height }), or null
     for a box drawn as part of an earlier one of its change. `near` is for the regions CoCheck's own picture comparison found: they sit close already
     and take less padding, and pieces of one line of text (a comma, then a word) join across the gap between words. */
  /* boxes of one change that overlap or touch become one; { key, i, x0, y0, x1, y1 } in picture pixels, `i` the first entry of `list` each stands for */
  function mergeBoxes(list, w, h, near) {
    var P = w * 0.007, rx = near ? w * 0.025 : 2 * P, ry = near ? w * 0.004 : 2 * P, groups = [];
    arr(list).forEach(function (e, i) {
      var r = e && e.rect; if (!r || !(r.w > 0) || !(r.h > 0) || !(w > 0) || !(h > 0)) return;
      var g = { key: e.key, i: i, x0: r.x, y0: r.y, x1: r.x + r.w, y1: r.y + r.h };
      for (var k = 0; k < groups.length; k++) {
        var o = groups[k];
        if (o.key !== g.key || g.x0 > o.x1 + rx || o.x0 > g.x1 + rx || g.y0 > o.y1 + ry || o.y0 > g.y1 + ry) continue;
        o.x0 = Math.min(o.x0, g.x0); o.y0 = Math.min(o.y0, g.y0); o.x1 = Math.max(o.x1, g.x1); o.y1 = Math.max(o.y1, g.y1);
        /* the grown union may now reach another group of the change: fold it in */
        for (var m = groups.length - 1; m >= 0; m--) {
          var q = groups[m]; if (q === o || q.key !== o.key || q.x0 > o.x1 + rx || o.x0 > q.x1 + rx || q.y0 > o.y1 + ry || o.y0 > q.y1 + ry) continue;
          o.x0 = Math.min(o.x0, q.x0); o.y0 = Math.min(o.y0, q.y0); o.x1 = Math.max(o.x1, q.x1); o.y1 = Math.max(o.y1, q.y1); o.i = Math.min(o.i, q.i); groups.splice(m, 1);
        }
        return;
      }
      groups.push(g);
    });
    return groups;
  }
  function drawBoxes(list, w, h, near) {
    var P = w * 0.007, out = arr(list).map(function () { return null; }), groups = mergeBoxes(list, w, h, near);
    /* `near`: regions CoCheck found itself, which sit close around the pixels already */
    if (near) P = w * 0.003;
    var V = P * PAD_V, pad = groups.map(function (g) { return { x0: Math.max(0, g.x0 - P), y0: Math.max(0, g.y0 - V), x1: Math.min(w, g.x1 + P), y1: Math.min(h, g.y1 + V) }; });
    var hair = P * 0.25;
    function inside(a, b) { return a.x0 >= b.x0 && a.y0 >= b.y0 && a.x1 <= b.x1 && a.y1 <= b.y1; }
    groups.forEach(function (a, i) {
      groups.forEach(function (b, j) {
        if (j <= i || a.key === b.key || inside(a, b) || inside(b, a)) return;
        var ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
        var minH = Math.min(a.y1 - a.y0, b.y1 - b.y0), minW = Math.min(a.x1 - a.x0, b.x1 - b.x0);
        /* stacked: they share columns, and meet (or nearly meet) in rows */
        if (ox > 0 && oy > -2 * P && oy < minH / 2) {
          var top = a.y0 <= b.y0 ? i : j, bot = top === i ? j : i, mid = (groups[top].y1 + groups[bot].y0) / 2;
          pad[top].y1 = Math.min(pad[top].y1, mid - hair); pad[bot].y0 = Math.max(pad[bot].y0, mid + hair);
        } else if (oy > 0 && ox > -2 * P && ox < minW / 2) {
          var lft = a.x0 <= b.x0 ? i : j, rgt = lft === i ? j : i, midx = (groups[lft].x1 + groups[rgt].x0) / 2;
          pad[lft].x1 = Math.min(pad[lft].x1, midx - hair); pad[rgt].x0 = Math.max(pad[rgt].x0, midx + hair);
        }
      });
    });
    groups.forEach(function (g, k) {
      var p = pad[k]; if (!(p.x1 > p.x0) || !(p.y1 > p.y0)) p = { x0: g.x0, y0: g.y0, x1: g.x1, y1: g.y1 };
      out[g.i] = { left: 100 * p.x0 / w, top: 100 * p.y0 / h, width: 100 * (p.x1 - p.x0) / w, height: 100 * (p.y1 - p.y0) / h };
    });
    return out;
  }
  /* ---------- the marks: numbered corners ----------
     Pure geometry, in picture pixels or screen pixels as named; marks.js draws with it. A mark is { r: {x,y,w,h} } in picture pixels. */
  function clampN(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function growR(r, n, m) { var k = m === undefined ? n : m; return { x: r.x - n, y: r.y - k, w: r.w + 2 * n, h: r.h + 2 * k }; }
  function meetR(a, b) { return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h; }
  function shareR(a, b) { return Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)); }
  function insideR(a, b) { return a.x >= b.x - 1 && a.y >= b.y - 1 && a.x + a.w <= b.x + b.w + 1 && a.y + a.h <= b.y + b.h + 1; }
  /* One corner for the whole page, set by its smallest change (`min`, screen pixels): every mark has the same arms, the same thickness. Where the smallest change is
     only a line of small text high, the arms give way so they never lie on its first or last letters. */
  function cornerSize(min) {
    var tight = clampN((min - 12) / 20, 0, 1), L = clampN(min * (0.24 + 0.12 * tight), 3, 16);
    return { l: L, t: Math.min(4.5, L * 0.46), inset: 1.2 + 1.8 * tight };
  }
  /* one corner arm of rect `r` as a solid path: i 0 top left, 1 top right, 2 bottom left, 3 bottom right */
  function cornerPath(r, i, z) {
    var L = z.l, t = z.t, sx = i % 2 ? -1 : 1, sy = i > 1 ? -1 : 1, X = i % 2 ? r.x + r.w : r.x, Y = i > 1 ? r.y + r.h : r.y;
    function P(a, b) { return (X + sx * a).toFixed(2) + ' ' + (Y + sy * b).toFixed(2); }
    return 'M' + P(0, 0) + 'L' + P(L, 0) + 'L' + P(L, t) + 'L' + P(t, t) + 'L' + P(t, L) + 'L' + P(0, L) + 'Z';
  }
  /* The marks of one picture, laid out against each other. Sets on each: depth (how many larger marks hold it), touch (a neighbour is close: it draws inside its own area),
     kids (the marks inside it, cut out of its fill), q (its area with every shared edge split down the middle). `min` is the smallest change's side, in picture pixels. */
  function layMarks(list, min) {
    var near = min * 0.4, big = function (m) { return m.r.w * m.r.h; };
    list.forEach(function (m) {
      var o = list.filter(function (x) { return x !== m; });
      m.depth = o.filter(function (x) { return big(x) > big(m) && insideR(m.r, x.r); }).length;
      m.touch = o.some(function (x) { return meetR(growR(x.r, near), m.r); });
      m.kids = o.filter(function (x) { return big(x) < big(m) && insideR(x.r, m.r); });
      m.q = { x: m.r.x, y: m.r.y, w: m.r.w, h: m.r.h };
    });
    for (var i = 0; i < list.length; i++) for (var j = i + 1; j < list.length; j++) {
      var a = list[i], b = list[j], A = a.r, B = b.r;
      if (insideR(A, B) || insideR(B, A)) continue;
      var ox = Math.min(A.x + A.w, B.x + B.w) - Math.max(A.x, B.x), oy = Math.min(A.y + A.h, B.y + B.h) - Math.max(A.y, B.y);
      if (ox < -near || oy < -near) continue;
      if (oy < ox) {
        var u = A.y < B.y ? a : b, d = u === a ? b : a, mid = (u.r.y + u.r.h + d.r.y) / 2, e = d.q.y + d.q.h;
        if (mid - u.q.y > 1 && e - mid > 1) { u.q.h = Math.min(u.q.h, mid - u.q.y); d.q.y = Math.max(d.q.y, mid); d.q.h = e - d.q.y; }
      } else {
        var l = A.x < B.x ? a : b, t = l === a ? b : a, mx = (l.r.x + l.r.w + t.r.x) / 2, ex = t.q.x + t.q.w;
        if (mx - l.q.x > 1 && ex - mx > 1) { l.q.w = Math.min(l.q.w, mx - l.q.x); t.q.x = Math.max(t.q.x, mx); t.q.w = ex - t.q.x; }
      }
    }
    return list;
  }
  /* One order for everything: the numbers, the header row, the pulse, the breath, N and B. `spots` is [{ id, page, x, y }], the top left corner of each change's first place
     (page: its picture's place in the column), null where it has none. Pictures in order; on one, top to bottom then left to right, corners within `slack` of each other
     being one row; a change with no place comes last, in the order it came. Returns the ids. */
  function readingOrder(spots, slack) {
    var on = spots.filter(function (s) { return s.page !== null && s.page !== undefined; }).sort(function (a, b) { return a.page - b.page || a.y - b.y; }), rows = [];
    on.forEach(function (s) { var l = rows[rows.length - 1]; if (l && l[0].page === s.page && s.y - l[0].y <= slack) l.push(s); else rows.push([s]); });
    var out = []; rows.forEach(function (l) { l.sort(function (a, b) { return a.x - b.x; }).forEach(function (s) { out.push(s.id); }); });
    return out.concat(spots.filter(function (s) { return s.page === null || s.page === undefined; }).map(function (s) { return s.id; }));
  }
  /* Where a number sits, one rule for every file: slid round its mark, just inside, on the edge and just outside. A place is open when no ink lies under it (`ink` counts it, in
     screen pixels from the page's corner), no other number is there and it is clear of the corner arms. Of the open places: inside first, then outside, then nearest the
     top right corner. `list` is [{ f: frame, w: number width, depth, big }] in screen pixels; returns [{ dx, dy }] from each frame's corner, or null for one that fits nowhere on the page. */
  var NUM_H = 16;
  function placeNumbers(list, z, page, ink, alone) {
    var out = list.map(function () { return null; }), taken = [], nh = NUM_H;
    list.map(function (m, i) { return i; }).sort(function (a, b) { return list[a].f.w * list[a].f.h - list[b].f.w * list[b].f.h; }).forEach(function (i) {
      var m = list[i], r = m.f, nw = m.w, best = null, pad = z.t + 2;
      var arms = [0, 1, 2, 3].map(function (k) { return { x: k % 2 ? r.x + r.w - z.l : r.x, y: k > 1 ? r.y + r.h - z.l : r.y, w: z.l, h: z.l }; });
      function tryAt(x, y, base) {
        var n = { x: x, y: y, w: nw, h: nh };
        if (x < page.x - 0.5 || y < page.y - 0.5 || x + nw > page.x + page.w + 0.5 || y + nh > page.y + page.h + 0.5) return;
        if (taken.some(function (t) { return meetR(growR(t, 2), n); })) return;
        var c = base + Math.hypot(x + nw - (r.x + r.w), y - r.y) * 0.14;
        if (best && c >= best.c) return;
        c += ink({ x: x - 3, y: y - 1, w: nw + 6, h: nh + 2 }) * 60;
        arms.forEach(function (k) { c += shareR(n, k) * 0.6; });
        list.forEach(function (o) { if (o === m) return; var holds = o.f.w * o.f.h > r.w * r.h && m.depth > o.depth && meetR(r, o.f); if (!holds) c += shareR(n, o.f) * 0.12; });
        if (!best || c < best.c) best = { x: x, y: y, c: c };
      }
      var xs = [], ys = [], sx = Math.max(3, (r.w - nw) / 60), sy = Math.max(4, (r.h - nh) / 60), x, y;
      for (x = r.x + r.w - nw; x > r.x; x -= sx) xs.push(x); xs.push(r.x);
      for (y = r.y; y < r.y + r.h - nh; y += sy) ys.push(y); ys.push(r.y + r.h / 2 - nh / 2);
      xs.forEach(function (v) {
        var X = clampN(v, r.x + pad, Math.max(r.x + pad, r.x + r.w - pad - nw));
        tryAt(X, r.y + Math.min(pad, Math.max(0, (r.h - nh) / 2)), 0); if (r.h > 2 * nh) tryAt(X, r.y + r.h - nh - pad, 2);
        tryAt(v, r.y - nh - 3, 14); tryAt(v, r.y + r.h + 3, 16);
      });
      ys.forEach(function (v) { tryAt(r.x + r.w + 5, v, 9); tryAt(r.x - nw - 5, v, 10); });
      if (!best) return;
      if (!alone) taken.push({ x: best.x, y: best.y, w: nw, h: nh });
      out[i] = { dx: best.x - r.x, dy: best.y - r.y };
    });
    return out;
  }
  /* A change's name and the place it is in, from its label: "Brownies!A9" is A9 in Brownies, "Part 1 / Box 4 / number 1" Box 4 in Part 1, "Sheet1!3:3" Row 3 in Sheet1. */
  function placeName(label) {
    var l = String(label || ''), at = l.lastIndexOf('!'), n = l, pl = '', m;
    if (at > 0 && at < l.length - 1) { pl = l.slice(0, at); n = l.slice(at + 1); m = /^(\d+):\1$/.exec(n); if (m) n = 'Row ' + m[1]; }
    else { var a = l.split(' / '); if (a.length > 1) { pl = a[0]; n = a[1]; } }
    return { name: n ? n.charAt(0).toUpperCase() + n.slice(1) : '', place: pl };
  }
  /* The edited text: [{ k: '' | 'del' | 'ins', t }], the kept words once, the old words struck, the new ones after them. One phrase stays one phrase: a kept word between
     two changes joins them. A value with line breaks, runs of spaces or characters drawn as marks is shown whole on each side, since a word diff would flatten it. */
  function redline(b, a) {
    var hb = typeof b === 'string', ha = typeof a === 'string';
    if (!hb && !ha) return [];
    if (hb && ha && b === a) return [{ k: '', t: a }];
    var whole = (hb ? [{ k: 'del', t: b }] : []).concat(ha ? [{ k: 'ins', t: a }] : []);
    if (!hb || !ha || /^\s|\s$|\s{2}|[\n\r\t]/.test(b) || /^\s|\s$|\s{2}|[\n\r\t]/.test(a)) return whole;
    if (visibleValue(b).concat(visibleValue(a)).some(function (g) { return g.ws; })) return whole;
    var x = b.split(' '), y = a.split(' '), n = x.length, m = y.length; if (n * m > DIFF_CELLS) return whole;
    var L = [], i, j, ops = []; for (i = 0; i <= n; i++) L.push(new Uint16Array(m + 1));
    for (i = n - 1; i >= 0; i--) for (j = m - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    i = 0; j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && x[i] === y[j]) { ops.push({ k: '', t: x[i] }); i++; j++; }
      else if (i < n && (j >= m || L[i + 1][j] >= L[i][j + 1])) ops.push({ k: 'del', t: x[i++] });
      else ops.push({ k: 'ins', t: y[j++] });
    }
    for (i = 1; i < ops.length - 1; i++) if (!ops[i].k && ops[i - 1].k && ops[i + 1].k) ops[i].k = 'both';
    var out = [], d = [], s = [];
    function flush() { if (d.length) out.push({ k: 'del', t: d.join(' ') }); if (s.length) out.push({ k: 'ins', t: s.join(' ') }); d = []; s = []; }
    ops.forEach(function (o) {
      if (!o.k) { flush(); var z = out[out.length - 1]; if (z && !z.k) z.t += ' ' + o.t; else out.push({ k: '', t: o.t }); return; }
      if (o.k !== 'ins') d.push(o.t); if (o.k !== 'del') s.push(o.t);
    });
    flush(); return out;
  }
  /* ---- the v1 document (cocheck.changes/1) -> what the page draws. The page reads ONLY the document. ----
     panes come from pictures[] (CoCheck's own grid and text data from pictures[].private), every change and box from changes[].
     the page takes no drawing hint from a public field. The hints Office needs (a card of the notes column, a bare region mark, a speaker-notes picture)
     are `private` data (changes[].private.kind, pictures[].private.of), read only when the document says CoCheck drew it (source.by 'cocheck'). A stranger's
     change with kind 'card' or 'region', or a picture whose id ends in '/notes', is an ordinary change and draws as one. */
  /* cpic/<sha>: a connector's PNG, lifted out of its answer when the step was frozen and served by CoCheck from the task's sealed store */
  var SRC = /^(preview\/[0-9a-f]{64}|pdfpage\/[0-9a-f]{64}\/[0-9]+|cpic\/[0-9a-f]{64})$/;
  function arr(v) { return Array.isArray(v) ? v : []; }
  /* the page's own hint for a change, from private data; null unless the document is CoCheck's own. Kept for CoCheck's own drawing only (view-v1 marks a region the reviewer drew on a text, PDF or picture view as 'region', in CoCheck's own documents (and export
     mode's). No built-in connector sends `by: "cocheck"`, so no Office hint (a paragraph card, a deck's speaker notes) is read. */
  /* a cpic picture's pane picture; a whole page number (v1 `page`) rides along so the page can pair and scroll pages. The address stays cpic/<sha>. */
  function cpicPicture(sha, p) {
    var pic = { sha: sha, width: p.width, height: p.height, cpic: true };
    if (typeof p.page === 'number' && p.page >= 1 && Math.floor(p.page) === p.page) pic.page = p.page;
    if (pic.page && typeof p.pageCount === 'number' && p.pageCount >= pic.page && Math.floor(p.pageCount) === p.pageCount) pic.pageCount = p.pageCount;
    return pic;
  }
  function hintOf(ch, own) { return own && ch && ch.private && typeof ch.private === 'object' && typeof ch.private.kind === 'string' ? ch.private.kind : null; }
  function comment(ch) {
    var verb = ch.mark === 'added' ? 'Added' : ch.mark === 'removed' ? 'Removed' : null;
    return { head: typeof ch.label === 'string' && ch.label ? ch.label : null, verb: verb, before: flat(ch.before) || null, after: flat(ch.after) || null, text: typeof ch.text === 'string' && ch.text ? ch.text : null, lines: arr(ch.lines).filter(function (l) { return typeof l === 'string'; }).concat(moreLine(ch.more) ? [moreLine(ch.more)] : []) };
  }
  /* A card of the notes column: the full words of the change clipped by the model's own clipper. */
  function noteCard(ch) {
    var c = comment(ch), pair = clipPair(c.before, c.after), words = !!(pair[0] || pair[1]);
    return { place: c.head || '', verb: c.verb, before: pair[0], after: pair[1], text: c.text ? (words ? ' ' + c.text : c.text) : null };
  }
  /* ---- who made the document, the tally, the groups, the coverage line. Pure; the page draws the strings as text. ---- */
  var FRAME = /^http:\/\/127\.0\.0\.1:[0-9]{1,5}\/v\/[0-9a-f]{32}$/;
  function sourceOf(s) {
    if (!s || typeof s !== 'object') return null;
    if ((s.by !== 'connector' && s.by !== 'cocheck') || typeof s.name !== 'string' || !s.name || s.name.length > 80 || (s.level !== 1 && s.level !== 2 && s.level !== 3)) return null;
    return s.nothingChanged === true ? { by: s.by, name: s.name, level: s.level, nothingChanged: true } : { by: s.by, name: s.name, level: s.level };
  }
  /* who drew the pictures, in the reader's words. A connector's pictures are "Drawn by <tool>" from the document's
     own picture renderedBy (spec v1 "General fields"), never the connector's internal id; with no renderedBy there is no line. CoCheck's own drawing
     (export mode included) is "Drawn by CoCheck from the text". A level-1 change list keeps "Change list from <name>". */
  function drawnBy(pictures) {
    var ps = arr(pictures);
    for (var i = 0; i < ps.length; i++) {
      var rb = ps[i] && ps[i].renderedBy, t = rb && typeof rb === 'object' && typeof rb.tool === 'string' ? rb.tool.trim() : '';
      if (t && t.length <= 80) return t;
    }
    return '';
  }
  function sourceLine(s, pictures) {
    if (s.by === 'cocheck') return 'Drawn by CoCheck from the text';
    if (s.level === 1) return 'Change list from ' + s.name;
    var tool = drawnBy(pictures);
    return tool ? 'Drawn by ' + tool : '';
  }
  var MARK_ORDER = ['added', 'removed', 'changed', 'moved', 'described'];
  /* "3 changed, 1 added": each mark's count, the most first (ties in the order added, removed, changed, moved, described) */
  function tallyLine(changes, own) {
    var n = {}, any = false;
    arr(changes).forEach(function (ch) { if (ch && hintOf(ch, own) !== 'region' && MARK_ORDER.indexOf(ch.mark) >= 0) { n[ch.mark] = (n[ch.mark] || 0) + 1; any = true; } });
    if (!any) return '';
    return MARK_ORDER.filter(function (m) { return n[m]; }).sort(function (a, b) { return n[b] - n[a] || MARK_ORDER.indexOf(a) - MARK_ORDER.indexOf(b); }).map(function (m) { return n[m] + ' ' + m; }).join(', ');
  }
  /* The changes as groups: each change that names a parent present in the list goes under it (to any depth, a cycle breaks at the first repeat); the others lead. */
  function groupChanges(changes) {
    var list = arr(changes).filter(function (ch) { return ch && typeof ch.id === 'string'; }), byId = {}, kids = {};
    list.forEach(function (ch) { byId[ch.id] = ch; });
    function parentOf(ch) { var p = typeof ch.parent === 'string' && ch.parent !== ch.id && byId[ch.parent] ? ch.parent : null; if (!p) return null; var q = p, n = 0; while (q && n++ <= list.length) { if (q === ch.id) return null; var up = byId[q].parent; q = typeof up === 'string' && byId[up] ? up : null; } return p; }
    var tops = [];
    list.forEach(function (ch) { var p = parentOf(ch); if (p) (kids[p] = kids[p] || []).push(ch); else tops.push(ch); });
    function build(ch) { return { change: ch, children: (kids[ch.id] || []).map(build) }; }
    return tops.map(build);
  }
  /* Every picture compared and matching (`unchanged`) with no change listed: only saved-file details differ (timestamps), so the page says so. */
  var NOTHING_VISIBLE = 'Nothing visible changed: both versions look the same.';
  /* the same line when there is no picture to look at. An empty list the connector vouches for: no status, nothing pending, no caveat */
  var NOTHING_CHANGED = 'Saved again: nothing changed.';
  /* a step recorded before its file had a connector gets its change list read later, from the copies CoCheck kept; the page says so */
  var READ_LATER = 'This change list was read later than the step, from the copies CoCheck kept.';
  /* spec v1.2 `issues`: at most this many are drawn, each cut to ISSUE_CHARS characters, then "and N more". Outside data: always drawn as text */
  var ISSUES_SHOWN = 50, ISSUE_CHARS = 300;
  /* Every issue of the document (document, pictures, changes), in document order, capped: { shown: [{ text, side?, where? }], total, more } or null when there is none */
  function issuesOf(doc) {
    doc = doc && typeof doc === 'object' ? doc : {};
    var all = [];
    function take(v) { arr(v).forEach(function (it) { if (it && typeof it === 'object' && typeof it.text === 'string' && it.text) all.push(it); }); }
    take(doc.issues);
    arr(doc.pictures).forEach(function (p) { if (p) take(p.issues); });
    arr(doc.changes).forEach(function (c) { if (c) take(c.issues); });
    if (!all.length) return null;
    var shown = all.slice(0, ISSUES_SHOWN).map(function (it) {
      var o = { text: it.text.length > ISSUE_CHARS ? it.text.slice(0, ISSUE_CHARS) + '\u2026' : it.text };
      if (it.side === 'before' || it.side === 'after') o.side = it.side;
      if (typeof it.where === 'string' && it.where) o.where = it.where.slice(0, ISSUE_CHARS);
      return o;
    });
    return { shown: shown, total: all.length, more: all.length - shown.length };
  }
  /* spec v1.2 `more`: "and N more", in place; the page never adds a place word of its own */
  function moreLine(n) { return typeof n === 'number' && n > 0 && Math.floor(n) === n ? 'and ' + n + ' more' : ''; }
  /* "2 changes have no place in the picture": changes with no box, where the picture can box (level 3 with a picture). A child inside its parent's box is placed. */
  function coverageLine(doc) {
    doc = doc && typeof doc === 'object' ? doc : {};
    var src = sourceOf(doc.source), level = src ? src.level : 3, own = !!src && src.by === 'cocheck';
    if (!arr(doc.changes).length && !(typeof doc.more === 'number' && doc.more > 0) && arr(doc.pictures).length && arr(doc.pictures).every(function (p) { return p && p.unchanged === true; })) return NOTHING_VISIBLE;
    /* only a connector whose hello opted in (recorded at capture on the envelope) vouches for an empty list with no picture; without it an empty list is no claim */
    if (src && src.nothingChanged === true && !arr(doc.changes).length && !arr(doc.pictures).length && doc.status === undefined && doc.pendingRetry === undefined && doc.pending !== true && doc.failed !== true && !arr(doc.caveats).length && !arr(doc.issues).length && !(typeof doc.more === 'number' && doc.more > 0)) return NOTHING_CHANGED; /* the lane rule's P3 (nothing-changed-rule.ts), word for word (status is tested against undefined: null, '' and 0 are statuses; test/timeline-nothing-changed-page-rule-parity.test.ts pins the pair): no level test, since a captured empty list is always drawn at level 1; an issue is a warning the line must not hide */
    if (level !== 3 || !arr(doc.pictures).length) return '';
    var changes = arr(doc.changes).filter(function (c) { return c && typeof c.id === 'string' && hintOf(c, own) !== 'region'; }), byId = {};
    arr(doc.changes).forEach(function (c) { if (c && typeof c.id === 'string') byId[c.id] = c; });
    var picIds = {}; arr(doc.pictures).forEach(function (p) { if (p && typeof p.id === 'string') picIds[p.id] = 1; });
    function boxed(c) { return arr(c.boxes).some(function (b) { return b && picIds[b.picture]; }); }
    var n = changes.filter(function (c) { var par = typeof c.parent === 'string' ? byId[c.parent] : null; return !boxed(c) && !(par && boxed(par)); }).length;
    return n === 0 ? '' : n + (n === 1 ? ' change has' : ' changes have') + ' no place in the picture';
  }
  /* The connector's status (spec v1.1, why a side could not be drawn) when it is about the file itself: the app showed a prompt instead of opening it, or would not open it.
     Shown as a finding on the change; other kinds (a hang, an app that is not there) stay with the view's limits. The evidence is the connector's own text. */
  function findingOne(st) {
    if (!st || typeof st !== 'object' || (st.kind !== 'prompt' && st.kind !== 'refused') || typeof st.evidence !== 'string' || !st.evidence) return undefined;
    return { kind: st.kind, text: st.evidence };
  }
  /* The document's status, or (spec v1.1) the status on a side's stand-in picture (no src: that side could not be drawn), joined in side order. */
  function findingOf(doc) {
    var d = findingOne(doc.status);
    if (d) return d;
    var got = arr(doc.pictures).filter(function (p) { return p && !p.src && findingOne(p.status); }).map(function (p) { return findingOne(p.status); });
    return got.length ? { kind: got[0].kind, text: got.map(function (f) { return f.text; }).join(' ') } : undefined;
  }
  /* A stand-in picture carries only a status: it is never a pane. */
  function standIn(p) { return !!(p && !p.src && p.status && typeof p.status === 'object'); }
  /* The sides the app would not open (a stand-in with a prompt or refused status), by kind: their empty pane says so, never "There is nothing here" (that is a deleted file) */
  function notOpenedOf(doc) {
    var out = {};
    arr(doc.pictures).forEach(function (p) { var f = standIn(p) ? findingOne(p.status) : undefined; if (f && (p.side === 'before' || p.side === 'after') && !out[p.side]) out[p.side] = f.kind; });
    return out;
  }
  /* The words in a pane with no picture: a side the app would not open says why; otherwise the file was not there (before) or is not there (after) */
  /* a file with one side that could not be opened: the banner says which, and no side is called new or gone */
  var NOT_OPENED = /^The (.*) version could not be opened, so nothing is compared\.$/;
  function notOpenedSay(b) { return b && typeof b.title === 'string' && NOT_OPENED.test(b.title) ? b.title : ''; }
  function emptyPaneText(scene, side) {
    if (notOpenedSay(scene.banner)) return 'Could not be opened';
    var k = scene && scene.notOpened ? scene.notOpened[side] : undefined;
    if (k === 'prompt') return 'Not pictured: the app stopped at a question before opening this file (such as a repair, sign-in or update prompt); CoCheck never answers those.';
    if (k === 'refused') return 'Not pictured: the app did not open this file.';
    /* one word for a side that did not exist, not a sentence ("New" for any subject, not "new file") */
    return side === 'before' ? 'New' : 'Deleted';
  }
  /* A file CoCheck compared itself (a PDF, a picture) has no list of changes, only places that differ on each side. Each becomes a change: the pieces of one line join, and a
     place on the before goes with the place on the after it lies over most, on the same page. One that has no partner stands alone; the page then shows the same spot on the other side. */
  function regionItems(marks, before, after) {
    var per = {}, paneOf = {}, out = [];
    ['before', 'after'].forEach(function (side) { (side === 'before' ? before : after).forEach(function (p) { if (p.picture) paneOf[p.id] = { side: side, pane: p, key: String(p.id).replace(/^(before|after):/, '') }; }); });
    marks.forEach(function (m) { var p = paneOf[m.pane]; if (!p) return; var k = per[p.key] = per[p.key] || { before: [], after: [], pane: {} }; k.pane[p.side] = p.pane; k[p.side].push({ rect: m.rect, key: 'r' }); });
    Object.keys(per).forEach(function (key) {
      var g = per[key], side = {}, used = {};
      ['before', 'after'].forEach(function (d) { var p = g.pane[d]; side[d] = p ? mergeBoxes(g[d], p.picture.width, p.picture.height, true).map(function (q) { return { x: q.x0, y: q.y0, w: q.x1 - q.x0, h: q.y1 - q.y0 }; }) : []; });
      var any = g.pane.after || g.pane.before, name = any.picture.page ? 'Page ' + any.picture.page : 'Spot', pairs = [];
      side.before.forEach(function (b, i) { side.after.forEach(function (a, j) { var c = shareR(a, b), u = a.w * a.h + b.w * b.h - c; if (c > 0 && c / u > 0.2) pairs.push({ i: i, j: j, v: c / u }); }); });
      pairs.sort(function (x, y) { return y.v - x.v; }).forEach(function (p) { if (used['b' + p.i] || used['a' + p.j]) return; used['b' + p.i] = used['a' + p.j] = true; add([['before', side.before[p.i]], ['after', side.after[p.j]]]); });
      ['before', 'after'].forEach(function (d) { side[d].forEach(function (r, i) { if (!used[d.charAt(0) + i]) add([[d, r]]); }); });
      function add(l) { var id = 'g' + out.length, boxes = l.map(function (x) { return { side: x[0], pane: g.pane[x[0]].id, change: id, rect: x[1] }; }); out.push({ id: id, kind: 'change', region: true, still: !any.picture.page, parent: null, boxes: boxes, lines: [], mark: 'described', comment: { head: name, verb: null, before: null, after: null, text: null, lines: [] }, change: { id: id, boxes: boxes } }); }
    });
    return out;
  }
  function sceneOf(doc) {
    doc = doc && typeof doc === 'object' ? doc : {};
    if (doc.spec === 'cocheck.changes/2') return sceneOfV2(doc);
    /* the level is the connector's (the served source); a document with no source is drawn as level 3. The page draws no more than the level claims (1: cards only, 2: pictures unboxed, 3: boxes) */
    var source = sourceOf(doc.source), level = source ? source.level : 3, own = !!source && source.by === 'cocheck';
    var pics = level === 1 ? [] : arr(doc.pictures).filter(function (p) { return !standIn(p); }), before = [], after = [], byId = {}, i;
    pics.forEach(function (p) { if (p && typeof p.id === 'string') byId[p.id] = p; });
    pics.forEach(function (p, seq) {
      if (!p || typeof p.id !== 'string') return;
      var pv = p.private && typeof p.private === 'object' ? p.private : {};
      var pane = { id: p.id, label: typeof p.label === 'string' ? p.label : '' };
      /* a grid picture is a name for where boxes sit; the page draws no grid, so its changes are listed in words */
      if (p.type === 'text' && pv.text) pane.text = pv.text;
      else if (p.type === 'html' && typeof p.src === 'string' && FRAME.test(p.src)) pane.frame = p.src;
      else if (p.type === 'image' && typeof p.src === 'string' && SRC.test(p.src) && p.width > 0 && p.height > 0) {
        var m = /^pdfpage\/([0-9a-f]{64})\/([0-9]+)$/.exec(p.src), pm = /^preview\/([0-9a-f]{64})$/.exec(p.src), cm = /^cpic\/([0-9a-f]{64})$/.exec(p.src);
        pane.picture = m ? { sha: m[1], width: p.width, height: p.height, page: Number(m[2]) } : cm ? cpicPicture(cm[1], p) : { sha: pm[1], width: p.width, height: p.height };
      }
      if (typeof p.note === 'string' && p.note) pane.note = p.note;
      /* v1.1 `group` and `order`: the set this picture belongs to and its place on its side of the set; `seq` keeps the document's order of sets */
      if (typeof p.group === 'string' && p.group) { pane.group = p.group; pane.seq = seq; if (typeof p.order === 'number' && p.order >= 0 && Math.floor(p.order) === p.order) pane.order = p.order; }
      ['absent', 'unchanged', 'reflowed', 'changed'].forEach(function (k) { if (p[k] === true) pane[k] = true; });
      (p.side === 'before' ? before : after).push(pane);
    });
    /* A connector's pictures that all carry page numbers (v1 picture field `page`) draw as scrolled pages, from the document alone: every pane is a cpic
       picture with a page or an absent stand-in, and at least one has a page. A document that names its own kind keeps it; a mix keeps the tabs. */
    var panes = before.concat(after);
    var pagedPictures = !doc.kind && panes.some(function (q) { return q.picture && q.picture.cpic && typeof q.picture.page === 'number'; })
      && panes.every(function (q) { return q.absent === true && !q.picture || (q.picture && q.picture.cpic && typeof q.picture.page === 'number'); });
    /* pictures that name their set (v1.1 `group`) draw the same way, the sets side by side: every pane a connector picture, at least one in a group */
    if (!doc.kind && !pagedPictures && panes.some(function (q) { return q.group && q.picture && q.picture.cpic; }) && panes.every(function (q) { return q.absent === true && !q.picture || (q.picture && q.picture.cpic); })) pagedPictures = true;
    var marks = [], items = [];
    arr(doc.changes).forEach(function (ch) {
      if (!ch || typeof ch.id !== 'string') return;
      var boxes = [];
      arr(level === 3 ? ch.boxes : []).forEach(function (b) {
        var pic = byId[b.picture]; if (!pic) return;
        /* a box's side is its picture's side */
        var mk = { side: pic.side === 'before' ? 'before' : 'after', pane: b.picture, change: ch.id };
        if (b.cell) mk.cell = b.cell; /* no pane draws a cell box: a cell change is a words-list row */
        else if (b.lines) mk.line = b.lines.from;
        else if (b.rect) { mk.rect = b.rect; if (b.highlights) mk.highlights = b.highlights; }
        /* v1.2 box fields: `absent` (nothing of the change on this side: the box marks the empty place) and `caption` (a few words drawn beside it, as text) */
        if (b.absent === true) mk.absent = true;
        if (typeof b.caption === 'string' && b.caption.trim() !== '') mk.caption = b.caption.slice(0, 40);
        marks.push(mk); boxes.push(mk);
      });
      items.push({ id: ch.id, kind: hintOf(ch, own), parent: ch.parent || null, boxes: boxes, unplaced: ch.unplaced, lines: arr(ch.lines), comment: comment(ch), mark: ch.mark, change: ch });
    });
    if (own && items.length && items.every(function (it) { return it.kind === 'region' && it.boxes.length && it.boxes.every(function (b) { return b.rect; }); })) { items = regionItems(marks, before, after); marks = []; items.forEach(function (it) { marks = marks.concat(it.boxes); }); }
    /* 'region' (CoCheck's own) is a bare mark with no card; every other change is drawn as boxes and comments, or a words-list row */
    var cards = items.filter(function (it) { return it.kind !== 'region' && !it.region; });
    var changeFirst = pics.length > 0 && (items.some(function (it) { return it.kind !== 'region'; }) || (!items.length && (!!doc.banner || pics.some(function (p) { return p && p.type === 'grid'; }))));
    var scene = { level: level, coverage: source ? coverageLine(doc) : '', source: source ? { by: source.by, name: source.name, level: source.level, text: sourceLine(source, doc.pictures) } : undefined, kind: doc.kind || (pagedPictures ? 'pages' : 'card'), engine: doc.engine || '', file: doc.file || '', pending: doc.pending === true ? true : undefined, waiting: doc.pending === true && doc.pendingRetry !== undefined ? true : undefined, failed: doc.failed === true ? true : undefined, banner: doc.banner || (source && (coverageLine(doc) === NOTHING_VISIBLE || coverageLine(doc) === NOTHING_CHANGED) ? coverageLine(doc) : undefined), issues: issuesOf(doc) || undefined, more: moreLine(doc.more) || undefined, status: findingOf(doc), notOpened: notOpenedOf(doc), caveats: (doc.readLater === true ? [READ_LATER] : []).concat(arr(doc.caveats)), before: before, after: after, marks: marks, items: items, cards: cards, changeFirst: changeFirst };
    return scene;
  }
  /* ---- the v2 document (cocheck.changes/2), served with the core's split (src/connector/open-rule.ts) -> what the page draws. ----
     Every change is a chip: kind icon and word, name (or the label), the label in grey, before -> after, xN. The core decides what opens; the page
     only draws it. No sentence is made here: the strings are the document's values, tab names and counts. */
  var KINDS_V2 = ['content', 'logic', 'look', 'layout', 'link', 'access', 'setting', 'note', 'info', 'outward', 'other'];
  var KIND_ICON = { content: '\u270e', logic: '\u0192', look: '\u25d0', layout: '\u25a6', link: '\u21c4', access: '\u26b7', setting: '\u2261', note: '\u275d', info: '\u24d8', outward: '\u2197', other: '\u2022' };
  function kindV2(k) { return k === undefined ? 'content' : KINDS_V2.indexOf(k) >= 0 ? k : 'other'; }
  /* A value with its whitespace and invisible characters made visible, as segments { t, ws }: a space at either edge or in a run of two or more
     is \u2423, a line break \u23ce, a tab \u21e5, a no-break space \u237d, any other invisible code point or space separator \u27e8hex\u27e9. A single space between words
     stays a space. An empty value is one mark, "" (\u2205 is a side with no value at all). */
  var INVISIBLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u2000-\u200f\u2028-\u202e\u1680\u205f\u2060-\u206f\u3000\u3164\ufe00-\ufe0f\ufeff\ufff9-\ufffb]/;
  var NBSP = /[\u00a0\u2007\u202f]/;
  function visibleValue(v) {
    var s = String(v == null ? '' : v), out = [], i = 0, n = s.length;
    if (!n) return [{ t: '""', ws: true }];
    function push(t, ws) { var last = out[out.length - 1]; if (last && !!last.ws === !!ws) last.t += t; else out.push(ws ? { t: t, ws: true } : { t: t }); }
    while (i < n) {
      var c = s.charAt(i);
      if (c === ' ') {
        var j = i; while (j < n && s.charAt(j) === ' ') j++;
        if (i === 0 || j === n || j - i > 1) push(new Array(j - i + 1).join('\u2423'), true); else push(' ', false);
        i = j; continue;
      }
      if (c === '\r' && s.charAt(i + 1) === '\n') { push('\u23ce', true); i += 2; continue; }
      if (c === '\n' || c === '\r') push('\u23ce', true);
      else if (c === '\t') push('\u21e5', true);
      else if (NBSP.test(c)) push('\u237d', true);
      else if (INVISIBLE.test(c)) push('\u27e8' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0') + '\u27e9', true);
      else push(c, false);
      i++;
    }
    return out;
  }
  /* a value cut to CHIP_CHARS around its first difference from the other side, so a change at the end of a long value stays in sight */
  var CHIP_CHARS = 80;
  function chipCut(v, other) {
    if (v == null) return null;
    var s = String(v), o = other == null ? '' : String(other);
    if (s.length <= CHIP_CHARS) return s;
    var d = 0; while (d < s.length && d < o.length && s.charAt(d) === o.charAt(d)) d++;
    var start = Math.max(0, Math.min(d - 20, s.length - CHIP_CHARS));
    return (start > 0 ? '\u2026' : '') + s.slice(start, start + CHIP_CHARS) + (start + CHIP_CHARS < s.length ? '\u2026' : '');
  }
  /* one change -> its chip: { id, kind, icon, lead, label, before, after, count, follow, error, cause }. lead, label, before and after are visibleValue segments
     (label [] when the name leads; before or after null when that side is absent). error: the sides the item's app reports as an error ("before", "after"
     or "both"), else null; cause: the lead of the change it follows from, as segments, else null */
  var ERRORS_V2 = ['after', 'before', 'both'];
  /* the whole value a chip expands to: up to CHIP_FULL characters, then "and N more characters" */
  var CHIP_FULL = 4000;
  function chipFull(v) { var s = String(v); return s.length > CHIP_FULL ? s.slice(0, CHIP_FULL) + '\u2026 and ' + (s.length - CHIP_FULL) + ' more characters' : s; }
  function chipOf(ch, id, follow, cause) {
    ch = ch || {};
    var kind = kindV2(ch.kind), name = typeof ch.name === 'string' && ch.name ? ch.name : null, label = typeof ch.label === 'string' ? ch.label : '';
    var b = typeof ch.before === 'string' ? chipCut(ch.before, ch.after) : null, a = typeof ch.after === 'string' ? chipCut(ch.after, ch.before) : null;
    return { id: id, kind: kind, icon: KIND_ICON[kind], full: { before: typeof ch.before === 'string' ? chipFull(ch.before) : null, after: typeof ch.after === 'string' ? chipFull(ch.after) : null }, lead: visibleValue(name || label), label: name ? visibleValue(label) : [], before: b === null ? null : visibleValue(b), after: a === null ? null : visibleValue(a),
      count: typeof ch.count === 'number' && ch.count > 1 && Math.floor(ch.count) === ch.count ? ch.count : 1, follow: follow || 0,
      error: ERRORS_V2.indexOf(ch.error) >= 0 ? ch.error : null, cause: cause || null };
  }
  /* the grey line: "+7", "3 look", "2 layout", "+4 not listed" (each part a string); the parts not compared are chips (caveatChips) */
  function foldedParts(f) {
    f = f || {}; var parts = [];
    if (f.count > 0) { parts.push('+' + f.count); arr(f.kinds).forEach(function (k) { parts.push(k.count + ' ' + kindV2(k.kind)); }); }
    if (f.more > 0) parts.push('+' + f.more + ' not listed');
    return parts;
  }
  /* the grey chips of the parts not compared, one per noun: [{ text, detail }]. A plain string over 40 characters (a sentence) reads "Not compared" with
     the whole string as its detail; entries with one chip text collapse into one chip whose detail lists each of theirs */
  var CAVEAT_NOUN_MAX = 40;
  function caveatChips(f) {
    f = f || {}; var out = [], at = {};
    arr(f.notCompared).forEach(function (e) {
      var name = typeof e === 'string' ? e : e && typeof e.name === 'string' ? e.name : '', detail = e && typeof e === 'object' && typeof e.detail === 'string' ? e.detail : '';
      if (!name) return;
      var text = name, tip = detail;
      if (name.length > CAVEAT_NOUN_MAX) { text = 'Not compared'; tip = detail ? name + '\n' + detail : name; }
      var chip = at[text]; if (!chip) { chip = at[text] = { text: text, detail: '' }; out.push(chip); }
      if (tip && chip.detail.split('\n\n').indexOf(tip) < 0) chip.detail = chip.detail ? chip.detail + '\n\n' + tip : tip;
    });
    return out;
  }
  function sceneOfV2(doc) {
    var sizes = doc.viewSizes && typeof doc.viewSizes === 'object' ? doc.viewSizes : {}, texts = doc.viewText && typeof doc.viewText === 'object' ? doc.viewText : {};
    var views = arr(doc.views).filter(function (v) { return v && typeof v.id === 'string'; }), byView = {}, before = [], after = [];
    var split = doc.split && typeof doc.split === 'object' ? doc.split : { open: [], onBox: [], consequences: [], folded: {} };
    /* consecutive views with one label read as pages: "Summary 2 of 5" */
    views.forEach(function (v, i) {
      var lb = typeof v.label === 'string' ? v.label : '', j = i, k = i;
      while (j > 0 && views[j - 1].label === v.label) j--;
      while (k < views.length - 1 && views[k + 1].label === v.label) k++;
      var title = k > j ? (lb ? lb + ' ' : '') + (i - j + 1) + ' of ' + (k - j + 1) : lb;
      byView[v.id] = { view: v, title: title };
      ['before', 'after'].forEach(function (side) {
        if (typeof v[side] !== 'string') return;
        var pane = { id: side + ':' + v.id, label: title }, m = /^cpic\/([0-9a-f]{64})$/.exec(v[side]), sz = sizes[v.id] && sizes[v.id][side];
        if (m && sz && sz.width > 0 && sz.height > 0) pane.picture = { sha: m[1], width: sz.width, height: sz.height, cpic: true };
        else if (texts[v.id] && Array.isArray(texts[v.id][side])) pane.text = { lines: texts[v.id][side].map(function (t, n) { return { n: n + 1, text: String(t) }; }) };
        (side === 'before' ? before : after).push(pane);
      });
    });
    function has(side, view) { var v = byView[view] && byView[view].view; return !!v && typeof v[side] === 'string'; }
    function rects(g) { return g && typeof g.x === 'number' ? [g] : Array.isArray(g) && g.length && typeof g[0] === 'object' ? g : []; }
    function lines(g) { return Array.isArray(g) && g.length === 2 && typeof g[0] === 'number' ? g : null; }
    /* the anchors the core found the page can draw (src/connector/open-rule.ts drawableAnchors), by change, box and side: nothing else is drawn,
       so a change sits on a box here exactly when the open rule counted it there */
    var canDraw = {};
    arr(split.drawable).forEach(function (d) { if (d && Array.isArray(d.at)) canDraw[d.change + ':' + d.box + ':' + d.side] = d.at; });
    var marks = [], items = [], refs = {}, changes = arr(doc.changes), follow = {}, byCid = {};
    changes.forEach(function (ch) { if (ch && typeof ch.id === 'string' && !byCid[ch.id]) byCid[ch.id] = ch; });
    /* the lead of the change a change follows from (its name, else its label), for the cause glyph's hover */
    function causeOf(ch) { var c = typeof ch.causedBy === 'string' ? byCid[ch.causedBy] : null; return c && c !== ch ? visibleValue(typeof c.name === 'string' && c.name ? c.name : typeof c.label === 'string' ? c.label : '') : null; }
    var whyOf = {}; arr(split.open).forEach(function (o) { if (o && typeof o.why === 'string') whyOf[o.change] = o.why; });
    arr(split.consequences).forEach(function (c) { follow[c.change] = arr(c.changes).length; });
    changes.forEach(function (ch, i) {
      if (!ch) return;
      var id = String(i), boxes = [], gone = ch.mark === 'added' || (ch.after !== undefined && ch.before === undefined && ch.mark === undefined) ? 'before' : ch.mark === 'removed' || (ch.before !== undefined && ch.after === undefined && ch.mark === undefined) ? 'after' : null;
      arr(ch.boxes).forEach(function (b, bi) {
        if (!b || !byView[b.view]) return;
        ['before', 'after'].forEach(function (side) {
          var at = canDraw[i + ':' + bi + ':' + side];
          if (!at || !has(side, b.view) || b[side] === undefined) return;
          var ln = lines(b[side]);
          if (ln) { var mk = { side: side, pane: side + ':' + b.view, change: id, line: ln[0] }; marks.push(mk); boxes.push(mk); return; }
          rects(b[side]).forEach(function (r, ri) {
            if (at.indexOf(ri) < 0) return;
            /* the side where the thing does not exist marks the place it was inserted or removed: hatched */
            var m2 = { side: side, pane: side + ':' + b.view, change: id, rect: r }; if (gone === side) m2.hatch = true;
            marks.push(m2); boxes.push(m2);
          });
        });
        /* a side the box gives no rect for gets nothing: the same place on the other picture may hold something else (a row that was there all along) */
      });
      /* the changed words a connector marked inside a box: drawn with the change's first box on that picture */
      arr(doc.highlights && doc.highlights[i]).forEach(function (h) {
        var on = h && boxes.filter(function (m) { return m.rect && m.pane === h.side + ':' + h.view; })[0];
        if (on) on.highlights = (on.highlights || []).concat(rects(h.rects));
      });
      arr(ch.refs).forEach(function (b) {
        if (!b || !byView[b.view]) return;
        ['before', 'after'].forEach(function (side) { if (has(side, b.view)) rects(b[side]).forEach(function (r) { (refs[id] = refs[id] || []).push({ side: side, pane: side + ':' + b.view, rect: r }); }); });
      });
      var chip = chipOf(ch, id, follow[i], causeOf(ch));
      if (whyOf[i]) chip.why = whyOf[i];
      items.push({ id: id, kind: null, parent: null, boxes: boxes, lines: [], comment: { head: ch.label || null, verb: null, before: null, after: null, text: null, lines: [] }, chip: chip, refs: refs[id] || [], mark: ch.mark, change: { id: id, boxes: boxes }, title: hoverOf(doc.hover, i) });
    });
    var byId = {}; items.forEach(function (it) { byId[it.id] = it; });
    /* while a picture is still loading (a pending list), a change that opens only because its picture's size is not known yet is held back, not drawn as an open chip;
       `openAll` is the row with the held ones in, for when the picture fails or never arrives */
    var held = {};
    if (doc.pending === true) arr(split.open).forEach(function (o) {
      var ch = changes[o.change];
      if (o.why === 'unboxed' && ch && arr(ch.boxes).some(function (b) { var v = b && byView[b.view] && byView[b.view].view; return !!v && ['before', 'after'].some(function (s) { return typeof v[s] === 'string' && /^cpic\//.test(v[s]) && b[s] !== undefined; }); })) held[o.change] = true;
    });
    function openOf(skip) { return arr(split.open).filter(function (o) { return !(skip && held[o.change]); }).map(function (o) { return byId[String(o.change)] && byId[String(o.change)].chip; }).filter(Boolean); }
    var open = openOf(true);
    var st = doc.status && typeof doc.status === 'object' ? doc.status : null;
    /* a list that failed (the app broke, or CoCheck could not read the kept list) is the failure band: the app's evidence when it gave some, else one word */
    var finding = st && (st.kind === 'prompt' || st.kind === 'refused') && typeof st.evidence === 'string' && st.evidence ? { kind: st.kind, text: st.evidence }
      : st && st.kind === 'failed' ? { kind: 'failed', text: typeof st.evidence === 'string' && st.evidence ? st.evidence : 'Failed' } : undefined;
    var notOpened = {}; if (finding) { if (st.side === 'before' || st.side === 'after') notOpened[st.side] = st.kind; else { notOpened.before = st.kind; notOpened.after = st.kind; } }
    var name = doc.source && typeof doc.source.name === 'string' ? doc.source.name.slice(0, 80) : 'connector';
    /* the nothing-changed line needs the connector's hello opt-in (recorded on the envelope at capture) and a list that says nothing else: the lane rule's P3 in v2 terms */
    var nothing = !!doc.source && doc.source.nothingChanged === true && !changes.length && !views.length && !st && doc.pending !== true && !(doc.more > 0) && !arr(doc.notCompared).length ? NOTHING_CHANGED : undefined;
    return { v2: true, level: 3, coverage: nothing || '', source: { by: 'connector', name: name, level: 3, text: typeof doc.drawnBy === 'string' ? doc.drawnBy.slice(0, 120) : '' }, kind: 'card', engine: '', file: '',
      pending: doc.pending === true ? true : undefined, waiting: doc.pending === true ? true : undefined, /* a served v2 list marked pending is a connector that asked to be asked again */ failed: undefined, banner: nothing, issues: undefined, more: undefined,
      status: finding, notOpened: notOpened, caveats: (doc.readLater === true ? [READ_LATER] : []).concat(arr(doc.caveats)), before: before, after: after, marks: marks, items: items, cards: [],
      changeFirst: before.length + after.length > 0, chips: { open: open, openAll: openOf(false), folded: foldedParts(split.folded), caveats: caveatChips(split.folded), split: split } };
  }
  /* the words a v1 list carried for a change, kept for the box's tooltip only (never drawn on the page) */
  function hoverOf(h, i) {
    var e = h && typeof h === 'object' ? h[i] : null; if (!e || typeof e !== 'object') return '';
    return [typeof e.text === 'string' ? e.text : ''].concat(arr(e.lines)).filter(function (t) { return typeof t === 'string' && t; }).join('\n').slice(0, 600);
  }
  /* The sides of a change that show nothing, for the one plain words list under the panes: each side the producer named in `unplaced`, each side whose boxes the page could
     not mount (`mounted` = { before: bool, after: bool }, true when that side has an element), and a change with no box at all and no reason ("not marked"). Never empty for a change nobody can see. */
  function missingSides(change, mounted, changes) {
    var un = change.unplaced || {}, out = [], boxes = change.boxes || [], par = null;
    if (change.parent && changes) for (var i = 0; i < changes.length; i++) if (changes[i] && changes[i].id === change.parent) par = changes[i];
    /* a child change sits inside its parent's box: a side where the parent has a box is covered there, so the child is not "not marked" on it */
    function covered(s) { return !!par && (par.boxes || []).some(function (b) { return b.side === s; }); }
    ['before', 'after'].forEach(function (s) {
      if (covered(s)) return;
      if (typeof un[s] === 'string' && un[s]) { out.push({ side: s, why: un[s] }); return; }
      if (boxes.some(function (b) { return b.side === s; }) && !(mounted && mounted[s])) out.push({ side: s, why: 'not marked' });
    });
    if (!out.length && !boxes.length && !covered('before') && !covered('after') && !Object.keys(un).length) out.push({ side: 'after', why: 'not marked' });
    return out;
  }

  /* ---- the Details log: the quiet notes of one step, verbatim, as the system produced them. Pure. ----
     A note says how a step was drawn (who drew the picture, the tally, a change the picture could not mark with the drawing's own reason, the view's caveats).
     None of it sits in the page flow: the page lists every note of the run in one raw log. Each note names its source: the connector's id, or 'cocheck' for
     CoCheck's own drawing and checks. A genuine file problem (a repair banner, an app that refused the file, a failed picture) is a warning on the page, never a note. */
  /* one comment as plain words (a box's label, a log line) */
  function commentText(c) {
    c = c || {};
    var w = c.before && c.after && !c.verb ? 'Edited: “' + c.before + '” to “' + c.after + '”' : (c.verb ? c.verb + (c.before || c.after ? ': ' : '') : '') + (c.before || '') + (c.before && c.after ? ' ' : '') + (c.after || '');
    if (c.text) w += (w ? ' ' : '') + c.text;
    return w || 'Changed';
  }
  /* the source of a view's notes: the connector's id, or 'cocheck' */
  function sourceId(view) { var s = view && view.source; return s && s.by === 'connector' ? s.name : 'cocheck'; }
  /* The sides a change's boxes can be drawn on, judged from the document alone (the page's own drawing refines it): a picture box; a cell box never */
  function drawableSides(it) {
    var m = { before: false, after: false };
    (it.boxes || []).forEach(function (b) { if (!b.cell && b.rect) m[b.side] = true; });
    return m;
  }
  /* one log line per unseen side: "unplaced <side>: <the reason, verbatim> | <place>: <the change>". A technical reason kept in private.unplacedWhy wins over the words. */
  function unplacedNotes(it, missing, src) {
    var c = it.comment || {}, pv = it.change && it.change.private && typeof it.change.private === 'object' ? it.change.private.unplacedWhy : null;
    var what = (c.head ? c.head + ': ' : '') + commentText(c) + (c.lines && c.lines.length ? ' (' + c.lines.join('; ') + ')' : '');
    return (missing || []).map(function (m) {
      var why = pv && typeof pv[m.side] === 'string' ? pv[m.side] : m.why;
      return { kind: 'unplaced', src: src, change: it.id, text: 'unplaced ' + m.side + ': ' + why + ' | ' + what };
    });
  }
  /* Every note of one view. `missing` (optional) maps a change id to the sides the page really could not draw; without it they are judged from the document. */
  function stepNotes(view, missing) {
    /* a failed change list says why in the body of its step (every caveat): it has no notes */
    if (!view || typeof view !== 'object' || view.failed) return [];
    var out = [], items = arr(view.items), own = !!(view.source && view.source.by === 'cocheck'), src = sourceId(view);
    function add(kind, text) { if (typeof text === 'string' && text) out.push({ kind: kind, src: src, text: text }); }
    if (view.source && view.source.text) add('source', view.source.text);
    add('tally', tallyLine(items.map(function (it) { return it.change; }), own));
    if (view.changeFirst) {
      items.forEach(function (it) {
        var ms = missing ? missing[it.id] : missingSides(it, drawableSides(it), items);
        if (ms && ms.length) out = out.concat(unplacedNotes(it, ms, src));
      });
    } else if (view.coverage !== NOTHING_VISIBLE && view.coverage !== NOTHING_CHANGED) add('coverage', view.coverage);
    /* the banner's full words (the page shows one plain line for it) */
    if (view.banner && view.banner.text) add('banner', (view.banner.title ? view.banner.title + ': ' : '') + view.banner.text);
    arr(view.caveats).forEach(function (c) { add('caveat', c); });
    return out;
  }
  /* The run's log, deduplicated, in step order: `perStep` is [{ step, notes }] in rail order. A note said on several steps (the same source, words and change id)
     is one entry listing every step it is on; two changes of one step are never merged. */
  function groupNotes(perStep) {
    var byKey = {}, list = [];
    arr(perStep).forEach(function (ps, si) {
      arr(ps && ps.notes).forEach(function (n) {
        var key = (n.src || '') + '\u0001' + n.text + '\u0001' + (n.change || ''), e = Object.prototype.hasOwnProperty.call(byKey, key) ? byKey[key] : null;
        if (!e) { e = byKey[key] = { text: n.text, kind: n.kind, src: n.src || 'cocheck', change: n.change || null, steps: [], first: si }; list.push(e); }
        if (e.steps.indexOf(ps.step) < 0) e.steps.push(ps.step);
      });
    });
    return { count: list.length, entries: list };
  }

  /* one Pane -> {id,label,kind:'text'|'frame'|'picture'|'card', ...}. `boxes` is boxesOf(), each match keeps its index in that list. */
  function describePane(pane, boxes, side) {
    var mine = [];
    boxes.forEach(function (b, bi) { if (b.side === side && b.pane === pane.id) mine.push({ box: b, index: bi }); });
    if (pane.text && Array.isArray(pane.text.lines)) {
      var hitsT = {};
      mine.forEach(function (m) { var n = typeof m.box.line === 'number' && isFinite(m.box.line) ? String(m.box.line) : lineOf(m.box.cell); if (n !== null && hitsT[n] === undefined) hitsT[n] = m.index; });
      return {
        id: pane.id, label: pane.label, kind: 'text',
        lines: pane.text.lines.map(function (l) {
          if (!l) return { gap: true, hidden: 0 };
          if (l.filler) return { filler: true };
          if (l.gap) return { gap: true, hidden: typeof l.hidden === 'number' && isFinite(l.hidden) && l.hidden > 0 ? Math.floor(l.hidden) : 0 };
          var n = String(l.n), text = String(l.text == null ? '' : l.text);
          return { n: n, text: text, kind: l.kind === 'add' || l.kind === 'del' || l.kind === 'edit' ? l.kind : null, marks: marksOf(l.marks, text.length), box: hitsT[n] === undefined ? null : hitsT[n] };
        }),
      };
    }
    if (typeof pane.frame === 'string' && FRAME.test(pane.frame)) return { id: pane.id, label: pane.label, kind: 'frame', src: pane.frame };
    if (pane.picture && SHA.test(pane.picture.sha) && pane.picture.width > 0 && pane.picture.height > 0) {
      var p = pane.picture;
      return {
        id: pane.id, label: pane.label, kind: 'picture', note: typeof pane.note === 'string' ? pane.note : '', sha: p.sha, page: (typeof p.page === 'number' && p.page >= 1 && Math.floor(p.page) === p.page) ? p.page : null, width: p.width, height: p.height, cpic: p.cpic === true,
        /* regions side by side on one line (a comma, then a word) are one box */
        rects: (function () {
          var on = mine.filter(function (m) { return m.box.rect; }), at = drawBoxes(on.map(function (m) { return { rect: m.box.rect, key: 'picture' }; }), p.width, p.height, true);
          return on.map(function (m, k) { return at[k] ? { box: m.index, left: at[k].left, top: at[k].top, width: at[k].width, height: at[k].height } : null; }).filter(Boolean);
        })(),
      };
    }
    return { id: pane.id, label: pane.label, kind: 'card' };
  }

  /* The word ranges inside an edited line, checked against the line: sorted, inside it, never overlapping, [] when malformed */
  function marksOf(marks, len) {
    var out = [], at = 0;
    if (!Array.isArray(marks)) return out;
    for (var i = 0; i < marks.length; i++) {
      var m = marks[i];
      if (!Array.isArray(m) || typeof m[0] !== 'number' || typeof m[1] !== 'number' || !(m[0] >= at) || !(m[1] > m[0]) || m[1] > len) return [];
      out.push([m[0], m[1]]); at = m[1];
    }
    return out;
  }

  /* a box on a text pane names its line by the line number as a string; "L12" and "12:3" are read as line 12 */
  function lineOf(cell) { var m = typeof cell === 'string' || typeof cell === 'number' ? /^\D*(\d+)/.exec(String(cell)) : null; return m ? String(parseInt(m[1], 10)) : null; }

  /* Stepping to a change that must be fetched: everything the last step drew leaves the screen first (panes, tabs, the
     caveats, tethered notes, leaders, trees), and each pane area gets makeNode(label) with the label of its loading widget. `get(id)`
     returns an element (or a stub with textContent, hidden, and an optional append/empty hook). Pure of the document so a node test can run it. */
  function loadingScreen(get, makeNode) {
    ['vb', 'va', 'tb', 'ta', 'caveats', 'notes', 'svg', 'trb', 'tra'].forEach(function (id) { var n = get(id); n.textContent = ''; if (id === 'trb' || id === 'tra') n.hidden = true; });
    ['vb', 'va'].forEach(function (id) { var n = get(id); if (makeNode) n.append(makeNode(id === 'vb' ? 'Loading the before picture' : 'Loading the after picture')); });
  }

  /* The one loading widget (src/timeline/loading.ts builds the same markup on the server). Every place that is still waiting draws
     this, never its own text; a finished or failed state is words. `make` is the page's el(tag, attrs, ...children), which must make the
     svg, g, circle and path tags in the SVG namespace; `label` names what is loading, for a screen reader and on hover. The mark is
     the icon's rig, one g per factor of its transform (scripts/loader-css.mjs): translate(P) rotate(R) translate(D) rotate(-R) scale(S), H for the handle. */
  function loader(make, label) {
    var g = function (c) { var kids = Array.prototype.slice.call(arguments, 1); return make.apply(null, ['g', c ? { class: c } : {}].concat(kids)); };
    var at41 = function () { return make.apply(null, ['g', { transform: 'translate(-41 -41)' }].concat(Array.prototype.slice.call(arguments))); };
    var lens = at41(make('circle', { class: 'ild-rim', cx: '41', cy: '41', r: '34' }), make('path', { class: 'ild-glint', d: 'M22 33A21 21 0 0 1 33 22' }));
    var handle = g('ild-h', at41(make('path', { class: 'ild-neck', d: 'M69 69L80 80' }), make('path', { class: 'ild-grip', d: 'M83 83L100 100' })));
    var mark = make('svg', { class: 'iload-mark', viewBox: '0 0 128 128', 'aria-hidden': 'true', focusable: 'false' },
      g('ild-p', g('ild-r', g('ild-d', g('ild-c', g('ild-s', lens, handle))))));
    /* no label: a wordless spinner (a v2 step draws no words), still announced as busy */
    if (!label) return make('span', { class: 'iload', role: 'status', 'aria-busy': 'true' }, mark);
    return make('span', { class: 'iload', role: 'status', title: label }, mark, make('span', { class: 'iload-sr' }, label));
  }

  /* Stack the notes down the margin. items: [{cy}] anchor heights; heights: note heights. The notes keep the order of their anchors, so a
     leader (anchor -> its note) never crosses another. Returns [{top, ny}] in the items' own order, and `end`, the y below the last note. */
  function stackNotes(items, heights, top, gap) {
    /* a note whose anchor is on screen takes its place by anchor height; a note with none (`hidden`: anchor on another tab or page, or no line at all) waits below them in list order */
    var seen = items.map(function (it, i) { return i; }).filter(function (i) { return !items[i].hidden; }).sort(function (p, q) { return items[p].cy - items[q].cy || p - q; });
    var order = seen.concat(items.map(function (it, i) { return i; }).filter(function (i) { return items[i].hidden; }));
    var y = top, res = [];
    order.forEach(function (i) {
      var t = items[i].hidden ? y : Math.max(items[i].cy - 22, y);
      res[i] = { top: t, ny: t + 20 };
      y = t + heights[i] + gap;
    });
    return { slots: res, end: y };
  }

  /* A line through points with its corners rounded: straight runs, and at each corner a curve no longer than half of either run. */
  function roundPath(pts, r) {
    var n = function (v) { return Math.round(v * 100) / 100; }, d = 'M' + n(pts[0][0]) + ',' + n(pts[0][1]);
    for (var i = 1; i < pts.length; i++) {
      var p = pts[i], q = pts[i + 1], o = pts[i - 1];
      if (q) {
        var l1 = Math.hypot(p[0] - o[0], p[1] - o[1]), l2 = Math.hypot(q[0] - p[0], q[1] - p[1]), k = Math.min(r, l1 / 2, l2 / 2);
        if (k > 0.5) {
          d += ' L' + n(p[0] - (p[0] - o[0]) / l1 * k) + ',' + n(p[1] - (p[1] - o[1]) / l1 * k) + ' Q' + n(p[0]) + ',' + n(p[1]) + ' ' + n(p[0] + (q[0] - p[0]) / l2 * k) + ',' + n(p[1] + (q[1] - p[1]) / l2 * k);
          continue;
        }
      }
      d += ' L' + n(p[0]) + ',' + n(p[1]);
    }
    return d;
  }
  /* The polyline of one leader: out along the anchor's row to a common elbow just left of the notes, then down or up to the note. The
     common elbow is what keeps leaders in anchor order from crossing: all horizontals end on one x, all slants sit between that x and nl. */
  function leaderPoints(x1, y1, nl, ny) {
    var mid = nl - 26;
    if (x1 + 10 > mid) mid = x1 + 10;
    return [[x1, y1], [mid, y1], [nl, ny]];
  }
  /* The rows of a paged view whose panes name their set (v1.1 `group`): one row per (set, place), the k-th picture of the set on each side by
     `order` (ties keep the document's order); a side with fewer pictures in that set gets an empty place, never another set's picture. Sets come
     in the order of their first picture; panes without a set follow, paired by position. Pure. */
  function groupedRows(B, A) {
    var sets = [], bySet = {}, loose = { before: [], after: [] };
    function add(p, side) {
      if (!p || p.absent) return;
      if (typeof p.group !== 'string' || !p.group) { loose[side].push(p); return; }
      var s = bySet[p.group];
      if (!s) { s = bySet[p.group] = { id: p.group, seq: typeof p.seq === 'number' ? p.seq : 1e9, before: [], after: [] }; sets.push(s); }
      if (typeof p.seq === 'number' && p.seq < s.seq) s.seq = p.seq;
      s[side].push(p);
    }
    (B || []).forEach(function (p) { add(p, 'before'); });
    (A || []).forEach(function (p) { add(p, 'after'); });
    function byOrder(x, y) { var ox = typeof x.order === 'number' ? x.order : 1e9, oy = typeof y.order === 'number' ? y.order : 1e9; return ox - oy || (x.seq || 0) - (y.seq || 0); }
    var rows = [];
    sets.sort(function (x, y) { return x.seq - y.seq; }).forEach(function (s) {
      s.before.sort(byOrder); s.after.sort(byOrder);
      for (var k = 0; k < Math.max(s.before.length, s.after.length); k++) rows.push({ before: s.before[k] || null, after: s.after[k] || null, group: s.id });
    });
    for (var k = 0; k < Math.max(loose.before.length, loose.after.length); k++) rows.push({ before: loose.before[k] || null, after: loose.after[k] || null });
    return rows;
  }
  /* ---- the stage: open on the box, the close-up row, the picture strip. Pure, and keyed only on public fields: box rects and highlights,
     picture width, height, page, pageCount, label, group, order and changed. Any connector's image pictures get the same treatment. ---- */
  /* a close-up pads the change's drawn box by a fifth of its size (at least 24 picture pixels), is skipped when the change covers more than half the
     picture or would gain less than 1.2x over the full picture, and never shows more than one picture pixel per CSS pixel */
  var CLOSE = { pad: 0.2, padMin: 24, maxCover: 0.5, minGain: 1.2, maxAspect: 4 };
  /* a zoomed pane shows the change at about 60% of the pane's width or height, never below fit-width, never past the picture's own pixels */
  function okRect(r) { return !!(r && typeof r === 'object' && isFinite(r.x) && isFinite(r.y) && r.w > 0 && r.h > 0); }
  /* the smallest rectangle holding every rect, in picture pixels; null when none is usable */
  function unionRect(rects) {
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, any = false;
    arr(rects).forEach(function (r) { if (!okRect(r)) return; any = true; x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y); x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h); });
    return any ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
  }
  /* the region a close-up shows: the union padded on every side, clipped to the picture */
  function cropRegion(rects, w, h) {
    var u = unionRect(rects); if (!u || !(w > 0) || !(h > 0)) return null;
    /* around the box as drawn (padBox pads at most 0.7% of the picture width), then a fifth of the box, at least padMin */
    var P = w * 0.007, px = P + Math.max(CLOSE.padMin, u.w * CLOSE.pad), py = P + Math.max(CLOSE.padMin, u.h * CLOSE.pad);
    var x0 = Math.max(0, u.x - px), y0 = Math.max(0, u.y - py), x1 = Math.min(w, u.x + u.w + px), y1 = Math.min(h, u.y + u.h + py);
    if (!(x1 > x0) || !(y1 > y0)) return null;
    /* a wide, short box gets height for context: no wider than CLOSE.maxAspect to 1, grown evenly above and below, shifted back inside the picture */
    var minH = Math.min(h, (x1 - x0) / CLOSE.maxAspect);
    if (y1 - y0 < minH) {
      var mid = (y0 + y1) / 2, a = Math.max(0, Math.min(h - minH, mid - minH / 2));
      y0 = a; y1 = a + minH;
    }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  /* a picture's label without a leading side word ("Before, page 2" reads "Page 2"), the way the label row shows it */
  function sideFree(label) {
    var t = String(label || '').replace(/^\s*(?:before|after)\s*[,:\u2013\u2014-]\s*/i, '');
    return t ? t.charAt(0).toUpperCase() + t.slice(1) : '';
  }
  /* what a picture is called on the stage: its own label, else "N of M" from page and pageCount, else its page number, else nothing. Never a noun of CoCheck's. */
  function pictureName(pane) {
    var t = pane ? sideFree(pane.label) : '';
    if (t) return t;
    var p = pane && pane.picture;
    if (p && p.page && p.pageCount) return p.page + ' of ' + p.pageCount;
    return p && p.page ? String(p.page) : '';
  }
  /* the picture on the other side a picture pairs with (spec "mate"): same group and order, else the same label, else the only picture there */
  function mateOf(pane, others) {
    var pics = arr(others).filter(function (p) { return p && p.picture && !p.absent; });
    if (!pane) return null;
    if (typeof pane.group === 'string' && pane.group && typeof pane.order === 'number') {
      var g = pics.filter(function (p) { return p.group === pane.group && p.order === pane.order; });
      if (g.length) return g[0];
    }
    var name = sideFree(pane.label);
    if (name) { var l = pics.filter(function (p) { return sideFree(p.label) === name; }); if (l.length) return l[0]; }
    return pics.length === 1 ? pics[0] : null;
  }
  /* Pane zoom. The multiplier z is relative to fit-width (1). The slider runs from -100 to 100 with fit-width in the middle: out to ZOOM_OUT on its left half, in to
     ZOOM_IN on its right, each half even in steps of proportion, and a small catch around the middle. ZOOM_MAX is the hard cap (the split may pass the slider's end). */
  var ZOOM_MAX = 16, ZOOM_OUT = 0.4, ZOOM_IN = 6, ZOOM_CATCH = 4;
  function zoomAt(pos) {
    var p = Math.max(-100, Math.min(100, Number(pos) || 0));
    return Math.abs(p) <= ZOOM_CATCH ? 1 : Math.round(Math.pow(p < 0 ? 1 / ZOOM_OUT : ZOOM_IN, p / 100) * 1000) / 1000;
  }
  function zoomPos(z) {
    if (!(z > 0) || Math.abs(z - 1) < 0.005) return 0;
    return Math.max(-100, Math.min(100, Math.round(100 * Math.log(z) / Math.log(z < 1 ? 1 / ZOOM_OUT : ZOOM_IN))));
  }
  /* The zoom one press of plus (dir 1) or minus (dir -1) away: a fifth of a half of the slider, stopping at fit-width on the way past it; null at the end. */
  function zoomStep(zNow, dir) {
    var p = zoomPos(zNow), q = Math.max(-100, Math.min(100, p + 20 * dir));
    if (p * q < 0) q = 0;
    return q === p ? null : zoomAt(q);
  }
  function zoomText(z) { return Math.abs(z - 1) < 0.005 ? 'Fit' : Math.round(z * 100) + '%'; }
  /* A key event as a zoom command: Cmd/Ctrl with plus, minus or 0 is 'in', 'out', 'fit'; null for anything else, and always null in a text field (the browser keeps its zoom there). */
  function zoomShortcut(e) {
    if (!e || !(e.metaKey || e.ctrlKey) || e.altKey) return null;
    var t = e.target, g = t && t.tagName;
    if (g === 'TEXTAREA' || g === 'INPUT' || g === 'SELECT' || (t && t.isContentEditable)) return null;
    var k = e.key;
    return k === '+' || k === '=' ? 'in' : k === '-' || k === '_' ? 'out' : k === '0' ? 'fit' : null;
  }
  /* The picture strip of one side: an entry per place (panes in row order, null where this side has no picture). An image picture is a thumbnail,
     anything else a numbered chip (its page, else the first number of its label, else its place); a dot when the picture has a box or `changed`. */
  function stripOf(panes, marks) {
    var boxed = {};
    arr(marks).forEach(function (m) { if (m && m.pane) boxed[m.pane] = true; });
    return arr(panes).map(function (p, i) {
      if (!p || p.absent) return { i: i, pane: null, thumb: false, text: String(i + 1), name: '', dot: false, none: true };
      var n = p.picture && p.picture.page ? p.picture.page : (/(\d+)/.exec(String(p.label || '')) || [])[1];
      return { i: i, pane: p.id, thumb: !!p.picture, text: String(n || i + 1), name: pictureName(p), dot: !!boxed[p.id] || p.changed === true, none: false };
    });
  }
  root.CoCheckViewTable = { notOpenedSay: notOpenedSay, mergeBoxes: mergeBoxes, cornerSize: cornerSize, cornerPath: cornerPath, layMarks: layMarks, readingOrder: readingOrder, placeNumbers: placeNumbers, placeName: placeName, redline: redline, NUM_H: NUM_H, growR: growR, meetR: meetR, shareR: shareR, visibleValue: visibleValue, chipOf: chipOf, foldedParts: foldedParts, caveatChips: caveatChips, sceneOfV2: sceneOfV2, wordDiff: wordDiff, groupedRows: groupedRows, sourceLine: sourceLine, tallyLine: tallyLine, groupChanges: groupChanges, coverageLine: coverageLine, NOTHING_VISIBLE: NOTHING_VISIBLE, NOTHING_CHANGED: NOTHING_CHANGED, READ_LATER: READ_LATER, ISSUES_SHOWN: ISSUES_SHOWN, ISSUE_CHARS: ISSUE_CHARS, issuesOf: issuesOf, moreLine: moreLine, padBox: padBox, drawBoxes: drawBoxes, sceneOf: sceneOf, emptyPaneText: emptyPaneText, comment: comment, noteCard: noteCard, clip: clip, clipPair: clipPair, missingSides: missingSides, commentText: commentText, stepNotes: stepNotes, groupNotes: groupNotes, describePane: describePane, loadingScreen: loadingScreen, unionRect: unionRect, cropRegion: cropRegion, mateOf: mateOf, ZOOM_MAX: ZOOM_MAX, zoomAt: zoomAt, zoomPos: zoomPos, zoomStep: zoomStep, zoomText: zoomText, zoomShortcut: zoomShortcut, stripOf: stripOf, pictureName: pictureName, sideFree: sideFree, loader: loader, stackNotes: stackNotes, leaderPoints: leaderPoints, roundPath: roundPath };
})(typeof globalThis !== 'undefined' ? globalThis : this);
