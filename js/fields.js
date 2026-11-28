/* rNest LFR Sim — track library. Units: millimetres, y points down, angle 0 = +x (east).
 * Tracks are drawn with a "turtle" (straight S, left L / right R turns with a radius, 0 = sharp corner)
 * or with smooth Catmull-Rom curves, then auto-sized onto a mat with a 300 mm border.
 */
(function (LFR) {
  'use strict';

  const LINE = 20, MARGIN = 300;
  const D2R = Math.PI / 180;

  // ---- path builders ----
  function turtle(cmds, step = 10) {
    let x = 0, y = 0, a = 0;
    const pts = [[0, 0]];
    for (const [k, v, r = 0] of cmds) {
      if (k === 'S') {
        const n = Math.max(1, Math.round(v / step));
        for (let i = 1; i <= n; i++) pts.push([x + Math.cos(a) * v * i / n, y + Math.sin(a) * v * i / n]);
        x += Math.cos(a) * v; y += Math.sin(a) * v;
      } else {
        const dir = k === 'R' ? 1 : -1, ang = v * D2R;        // y is down: right turn = angle increases
        if (!r) { a += dir * ang; continue; }
        const cx = x + Math.cos(a + dir * Math.PI / 2) * r, cy = y + Math.sin(a + dir * Math.PI / 2) * r;
        const t0 = a - dir * Math.PI / 2, n = Math.max(2, Math.ceil(r * ang / step));
        for (let i = 1; i <= n; i++) { const t = t0 + dir * ang * i / n; pts.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]); }
        a += dir * ang; x = pts[pts.length - 1][0]; y = pts[pts.length - 1][1];
      }
    }
    return pts;
  }

  function catmull(P, closed, seg = 24) {
    const out = [], n = P.length;
    const get = (i) => (closed ? P[(i + n) % n] : P[Math.max(0, Math.min(n - 1, i))]);
    const segs = closed ? n : n - 1;
    for (let i = 0; i < segs; i++) {
      const p0 = get(i - 1), p1 = get(i), p2 = get(i + 1), p3 = get(i + 2);
      for (let k = 0; k < seg; k++) {
        const t = k / seg, t2 = t * t, t3 = t2 * t;
        const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
        out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
      }
    }
    out.push(closed ? out[0].slice() : P[n - 1].slice());
    return out;
  }

  function resample(pts, step = 10) {
    const out = [pts[0].slice()];
    let carry = 0;
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
      const L = Math.hypot(bx - ax, by - ay);
      if (!L) continue;
      let d = step - carry;
      while (d <= L) { out.push([ax + (bx - ax) * d / L, ay + (by - ay) * d / L]); d += step; }
      carry = L - (d - step);
    }
    const last = pts[pts.length - 1], e = out[out.length - 1];
    if (Math.hypot(e[0] - last[0], e[1] - last[1]) > 1) out.push(last.slice());
    return out;
  }

  const r1 = (p) => p.map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]);
  const heading = (p, i) => {
    const a = p[i], b = p[Math.min(i + 1, p.length - 1)], c = p[Math.max(i - 1, 0)];
    return b === a ? Math.atan2(a[1] - c[1], a[0] - c[0]) : Math.atan2(b[1] - a[1], b[0] - a[0]);
  };
  function gateAt(p, i, len = 220) {
    const a = heading(p, i) + Math.PI / 2, [x, y] = p[i];
    const dx = Math.cos(a) * len / 2, dy = Math.sin(a) * len / 2;
    return { x1: x - dx, y1: y - dy, x2: x + dx, y2: y + dy };
  }

  /* Build a field from one path.
   * opts: closed, desc, group, dash ([on, off] mm), inverts ([[x0,y0,x1,y1] in path coords] or 'all'), polygon (sharp corners kept) */
  function makeField(id, name, raw, opts) {
    const closed = !!opts.closed;
    let pts = raw.slice();
    if (closed) { const a = pts[0], b = pts[pts.length - 1]; if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.5) pts.push(a.slice()); }
    pts = resample(pts, 10);
    // auto-size the mat around the path
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const minX = Math.min(...xs), minY = Math.min(...ys), maxX = Math.max(...xs), maxY = Math.max(...ys);
    const w = Math.ceil((maxX - minX + 2 * MARGIN) / 100) * 100, h = Math.ceil((maxY - minY + 2 * MARGIN) / 100) * 100;
    const ox = (w - (maxX - minX)) / 2 - minX, oy = (h - (maxY - minY)) / 2 - minY;
    const p = r1(pts.map(([x, y]) => [x + ox, y + oy]));
    // open tracks: finish gate 300 mm before the line ends (the sensors are well ahead of the wheels)
    const si = closed ? 0 : 4, gi = closed ? 6 : Math.max(si + 10, p.length - 31);
    const stroke = { w: LINE, pts: p };
    if (opts.dash) stroke.dash = opts.dash;
    let inverts = [];
    if (opts.inverts === 'all') inverts = [{ x: 0, y: 0, w, h }];
    else if (opts.inverts) inverts = opts.inverts.map(([x0, y0, x1, y1]) => ({ x: x0 + ox, y: y0 + oy, w: x1 - x0, h: y1 - y0 }));
    return {
      id, name, desc: opts.desc, group: opts.group, w, h, lineWidth: LINE, closed,
      strokes: [stroke], inverts,
      start: { x: p[si][0], y: p[si][1], a: heading(p, si) },
      finish: gateAt(p, gi),
    };
  }

  const PID = 'PID tracks', LOGIC = 'Logic tracks';
  const T = [];

  // ===================== PID tracks: smooth, wide curves =====================
  T.push(makeField('oval', 'Oval', turtle([['S', 1000], ['R', 180, 420], ['S', 1000], ['R', 180, 420]]),
    { closed: true, group: PID, desc: 'Warm-up loop: two straights, two 420 mm curves' }));

  T.push(makeField('bigrect', 'Grand loop', turtle([['S', 1800], ['R', 90, 380], ['S', 900], ['R', 90, 380], ['S', 1800], ['R', 90, 380], ['S', 900], ['R', 90, 380]]),
    { closed: true, group: PID, desc: 'Big rounded rectangle, long straights for top speed' }));

  T.push(makeField('circle', 'Big circle', turtle([['R', 360, 900]]),
    { closed: true, group: PID, desc: 'One constant 900 mm curve: tune Kp without corners' }));

  T.push(makeField('sprint', 'Sprint', catmull([[180, 1380], [560, 1380], [900, 1220], [1040, 860], [820, 560], [980, 250], [1400, 260], [1560, 640],
    [1760, 1080], [2080, 1220], [2240, 900], [2220, 520], [2220, 200]], false, 28),
  { group: PID, desc: 'Open course with S-curves, timed start to finish' }));

  {
    const pts = [];
    // sine wave with a smooth 500 mm ramp in and out (no kink where the straight meets the wave)
    const x0 = 300, x1 = 3500, ramp = 500;
    const ss = (t) => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
    for (let x = 0; x <= 3800; x += 10) {
      const env = Math.min(ss((x - x0) / ramp), ss((x1 - x) / ramp));
      pts.push([x, x < x0 || x > x1 ? 0 : 320 * env * Math.sin((x - x0) / 1600 * Math.PI * 2)]);
    }
    T.push(makeField('serpentine', 'Serpentine', pts, { group: PID, desc: 'Long sine wave, curves both ways (min radius ~215 mm)' }));
  }

  {
    const pts = [], A = 950;
    for (let i = 0; i <= 720; i++) { const t = (i / 720) * Math.PI * 2, s = Math.sin(t), c = Math.cos(t), d = 1 + s * s; pts.push([A * c / d, A * s * c / d]); }
    T.push(makeField('infinity', 'Infinity', pts, { closed: true, group: PID, desc: 'Figure-eight: hold the line across a 90° crossing' }));
  }

  T.push(makeField('bean', 'Bean', catmull([[0, 0], [900, -200], [1800, 0], [2300, 500], [1900, 1100], [1300, 900], [700, 1100], [100, 900], [-250, 450]], true, 28),
    { closed: true, group: PID, desc: 'Kidney shape: the dent makes the robot switch curve direction' }));

  T.push(makeField('circuit', 'Race circuit', catmull([[0, 0], [1400, 0], [2300, 150], [2700, 700], [2300, 1250], [1700, 1050], [1250, 1450], [600, 1550], [50, 1300], [200, 850], [-200, 450]], true, 30),
    { closed: true, group: PID, desc: 'Mixed fast and slow corners, like a real race track' }));

  T.push(makeField('hairpin', 'Hairpins', turtle([['S', 1600], ['R', 180, 260], ['S', 700], ['L', 180, 220], ['S', 700], ['R', 180, 260], ['S', 1600], ['R', 90, 300], ['S', 880], ['R', 90, 300]]),
    { closed: true, group: PID, desc: 'Tight 180° hairpins (220–260 mm): slow down or lose the line' }));

  // ===================== Logic tracks: corners, acute angles, inverted, gaps =====================
  T.push(makeField('left90', 'Left turns 90°', turtle([['S', 1400], ['L', 90], ['S', 900], ['L', 90], ['S', 1400], ['L', 90], ['S', 900], ['L', 90]]),
    { closed: true, group: LOGIC, desc: 'Square loop, four sharp 90° LEFT corners' }));

  T.push(makeField('right90', 'Right turns 90°', turtle([['S', 1400], ['R', 90], ['S', 900], ['R', 90], ['S', 1400], ['R', 90], ['S', 900], ['R', 90]]),
    { closed: true, group: LOGIC, desc: 'Square loop, four sharp 90° RIGHT corners' }));

  T.push(makeField('right', 'Mixed 90°', [[1050, 1320], [420, 1320], [420, 280], [1980, 280], [1980, 720], [1420, 720], [1420, 1320], [1050, 1320]],
    { closed: true, group: LOGIC, desc: 'Sharp 90° corners turning both ways' }));

  T.push(makeField('acuteR', 'Acute right', turtle([['S', 1700], ['R', 135], ['S', 1000], ['L', 135], ['S', 600], ['R', 135], ['S', 1000], ['L', 135], ['S', 900]]),
    { group: LOGIC, desc: 'Acute 45° corners: hard right then back left (open course)' }));

  T.push(makeField('acuteL', 'Acute left', turtle([['S', 1700], ['L', 135], ['S', 1000], ['R', 135], ['S', 600], ['L', 135], ['S', 1000], ['R', 135], ['S', 900]]),
    { group: LOGIC, desc: 'Acute 45° corners: hard left then back right (open course)' }));

  T.push(makeField('star', 'Acute loop', [[0, 1300], [700, 0], [1150, 1000], [1700, 0], [2250, 1000], [2800, 0], [3200, 1300]],
    { closed: true, group: LOGIC, desc: 'Closed loop with acute peaks (~40°) and sharp valleys both ways' }));

  T.push(makeField('zigzag', 'Zigzag', [[0, 400], [400, 400], [700, 0], [1000, 800], [1300, 0], [1600, 800], [1900, 0], [2200, 400], [2700, 400]],
    { group: LOGIC, desc: 'Fast alternating sharp corners (open course)' }));

  T.push(makeField('cross', 'Crossroad', [[300, 1000], [1700, 1000], [1700, 300], [1000, 300], [1000, 1700], [300, 1700], [300, 1000]],
    { closed: true, group: LOGIC, desc: 'Go straight over a + crossing, sharp corners left and right' }));

  T.push(makeField('gaps', 'Gaps', turtle([['S', 1600], ['R', 180, 420], ['S', 1600], ['R', 180, 420]]),
    { closed: true, group: LOGIC, dash: [260, 45], desc: 'Dashed line: 45 mm gaps, keep driving straight through them' }));

  T.push(makeField('invpart', 'Inverted zone', turtle([['S', 1600], ['R', 180, 420], ['S', 1600], ['R', 180, 420]]),
    { closed: true, group: LOGIC, inverts: [[500, -250, 1300, 250], [1100, 590, 2100, 1100]], desc: 'Two black zones with a WHITE line: detect and swap the logic' }));

  T.push(makeField('invfull', 'Inverted (all)', turtle([['S', 1400], ['R', 90, 300], ['S', 800], ['R', 90, 300], ['S', 1400], ['R', 90, 300], ['S', 800], ['R', 90, 300]]),
    { closed: true, group: LOGIC, inverts: 'all', desc: 'White line on a black mat for the whole lap' }));

  T.push(makeField('invcorner', 'Inverted 90°', turtle([['S', 1400], ['R', 90], ['S', 900], ['R', 90], ['S', 1400], ['R', 90], ['S', 900], ['R', 90]]),
    { closed: true, group: LOGIC, inverts: [[900, -300, 1700, 400], [-300, 500, 500, 1200]], desc: 'Sharp corners inside inverted zones' }));

  function blankField() {
    return { id: 'custom', name: 'Custom', desc: 'Your own field', w: 2400, h: 1600, lineWidth: LINE, closed: false, strokes: [], inverts: [], start: { x: 300, y: 800, a: 0 }, finish: null };
  }

  LFR.PRESET_FIELDS = T;
  LFR.blankField = blankField;
  LFR.resample = resample;
})(window.LFR = window.LFR || {});
