/* lfr.sim — simulation core: field raster, sensors, motors, virtual Arduino board */
(function (LFR) {
  'use strict';

  const DEFAULT_CFG = {
    model: 'rnest16',
    chMask: 0xFFFF,          // sensor channels in use (bit i = S i)
    axleFromRear: 10,        // rNest model: wheel axle distance from the carrier rear edge (mm)
    wheelD: 43,              // wheel diameter = length seen from the top (drawing)
    wheelW: 15,              // wheel width / tyre thickness (drawing)
    wheelColor: '#121417',   // tyre colour
    wheelTread: 'lines',     // smooth | lines | blocks | chevron | knobby
    sensorCount: 5, sensorSpacing: 15, sensorOffset: 80, noise: 12,
    maxSpeed: 900, wheelBase: 120, tau: 60, deadband: 20, balL: 100, balR: 100,
    pins: { ENA: '5', IN1: '7', IN2: '8', ENB: '6', IN3: '9', IN4: '10' },
    timeLimit: 120, laps: 1,
  };

  // Analog model: white mat ≈ 80, black tape ≈ 900 (0..1023)
  const WHITE_RAW = 40, SPAN_RAW = 930, THRESH = 512;

  function pinNum(p) {
    if (p == null) return -1;
    if (typeof p === 'number') return p;
    const s = String(p).trim().toUpperCase();
    if (!s || s === '-' || s === 'NC' || s === 'JUMPER') return -1;
    const m = s.match(/^A([0-7])$/);
    if (m) return 14 + Number(m[1]);
    const st = s.match(/^P([A-C])(\d{1,2})$/);          // STM32 pin names: PA0..PC15 -> 100..147
    if (st && Number(st[2]) < 16) return 100 + 'ABC'.indexOf(st[1]) * 16 + Number(st[2]);
    const n = parseInt(s, 10);
    return Number.isNaN(n) ? -1 : n;
  }

  function pinName(n) {
    if (n >= 14 && n <= 21) return 'A' + (n - 14);
    if (n >= 100 && n < 148) return 'P' + 'ABC'[Math.floor((n - 100) / 16)] + ((n - 100) % 16);
    return String(n);
  }

  function gauss() {
    let u = 0, v = 0;
    while (!u) u = Math.random();
    while (!v) v = Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  function segCross(ax, ay, bx, by, cx, cy, dx, dy) {
    const d = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx);
    if (!d) return false;
    const t = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / d;
    const u = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / d;
    return t >= 0 && t <= 1 && u >= 0 && u <= 1;
  }

  const MAT = '#F3F3EF', GRID = '#E4E4DF', TAPE = '#121212';

  // Render the field at 1 px = 1 mm. The same image is what the sensors "see".
  function rasterize(f) {
    const c = document.createElement('canvas');
    c.width = f.w; c.height = f.h;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.fillStyle = MAT; g.fillRect(0, 0, f.w, f.h);
    g.strokeStyle = GRID; g.lineWidth = 2;
    g.beginPath();
    for (let x = 100; x < f.w; x += 100) { g.moveTo(x, 0); g.lineTo(x, f.h); }
    for (let y = 100; y < f.h; y += 100) { g.moveTo(0, y); g.lineTo(f.w, y); }
    g.stroke();
    g.lineCap = 'round'; g.lineJoin = 'round';
    const drawStrokes = (color) => {
      g.strokeStyle = color;
      for (const s of f.strokes) {
        if (!s.pts || s.pts.length < 2) continue;
        g.lineWidth = s.w || f.lineWidth || 20;
        g.setLineDash(s.dash || []);           // dashed line = gaps in the track
        g.lineCap = s.dash ? 'butt' : 'round';
        g.beginPath();
        g.moveTo(s.pts[0][0], s.pts[0][1]);
        for (let i = 1; i < s.pts.length; i++) g.lineTo(s.pts[i][0], s.pts[i][1]);
        g.stroke();
      }
      g.setLineDash([]); g.lineCap = 'round';
    };
    drawStrokes(TAPE);
    // inverted zones: black mat with a white line
    for (const z of f.inverts || []) {
      g.save();
      g.beginPath(); g.rect(z.x, z.y, z.w, z.h); g.clip();
      g.fillStyle = TAPE; g.fillRect(z.x, z.y, z.w, z.h);
      drawStrokes(MAT);
      g.restore();
    }
    const d = g.getImageData(0, 0, f.w, f.h).data;
    const lum = new Uint8Array(f.w * f.h);
    for (let i = 0, j = 0; i < lum.length; i++, j += 4) lum[i] = d[j];
    return { canvas: c, lum };
  }

  const API_NAMES = [
    'analogRead', 'digitalRead', 'digitalWrite', 'analogWrite', 'pinMode',
    'millis', 'micros', 'delay', 'delayMicroseconds', 'Serial', 'print',
    'motor', 'readSensors', 'SENSOR_COUNT',
    'constrain', 'map', 'abs', 'min', 'max', 'sq', 'sqrt', 'pow', 'round', 'floor', 'ceil', 'fabs',
    'sin', 'cos', 'tan', 'atan2', 'random', 'randomSeed', 'tone', 'noTone', 'pulseIn',
    'HIGH', 'LOW', 'INPUT', 'OUTPUT', 'INPUT_PULLUP', 'LED_BUILTIN',
    'A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7',
    'DEC', 'HEX', 'BIN', 'OCT', 'PI', 'TWO_PI', 'HALF_PI', 'F', 'NULL',
    'analogReadResolution', 'analogWriteResolution', 'analogWriteFrequency',
    '__tick', '__G',
  ];
  const STM_PINS = [];
  for (const p of 'ABC') for (let i = 0; i < 16; i++) STM_PINS.push(`P${p}${i}`);
  API_NAMES.push(...STM_PINS);

  class Sim {
    constructor() {
      this.cfg = JSON.parse(JSON.stringify(DEFAULT_CFG));
      this.logs = [];
      this.onError = null;
      this.field = null;
      this.sensors = new Float32Array(16);
      this.r = { x: 0, y: 0, a: 0, vL: 0, vR: 0 };
      this.status = 'idle';
      this.model = null;
      this.applyCfg();
    }

    // Robot model from our PCBs (LFR.ROBOTS) or null for the configurable generic robot.
    applyCfg() {
      const c = this.cfg;
      if (c.model === 'generic') c.model = 'custom';
      if (c.model === 'custom') {
        if (!this.customDef) this.customDef = LFR.Robot.defaultCustom();
        const m = LFR.Robot.buildModel(this.customDef, c);
        this.model = m;
        c.sensorCount = m.sensors.length;
        this.axleShift = 0;
        const b = m.bus;
        this._mux = b.type === 'mux' ? { S: b.S.map(pinNum), SIG: pinNum(b.SIG) } : null;
        this._pins = {
          ENA: pinNum(c.pins.ENA), IN1: pinNum(c.pins.IN1), IN2: pinNum(c.pins.IN2),
          ENB: pinNum(c.pins.ENB), IN3: pinNum(c.pins.IN3), IN4: pinNum(c.pins.IN4),
        };
        return;
      }
      this.model = (c.model && LFR.ROBOTS && LFR.ROBOTS[c.model]) || null;
      if (this.model) {
        c.sensorCount = this.model.sensors.length;
        // PCB geometry is stored relative to the preview axle; move the axle to axleFromRear (mm in front of the rear edge)
        if (this.model._rearF === undefined) this.model._rearF = Math.min(...this.model.carrier.outline.map((p) => p[0]));
        this.axleShift = -(this.model._rearF + (Number(c.axleFromRear) || 0));
        const b = this.model.bus;
        this._mux = b && b.type === 'mux' ? { S: b.S.map(pinNum), SIG: pinNum(b.SIG) } : null;
      } else {
        this._mux = null;
        this.axleShift = 0;
        c.sensorCount = Math.max(2, Math.min(8, c.sensorCount | 0));
      }
      const p = this.model ? this.model.driver.pins : c.pins;   // model wiring is fixed by the PCB
      this._pins = {
        ENA: pinNum(p.ENA), IN1: pinNum(p.IN1), IN2: pinNum(p.IN2),
        ENB: pinNum(p.ENB), IN3: pinNum(p.IN3), IN4: pinNum(p.IN4),
      };
    }

    setField(f) {
      this.field = f;
      const r = rasterize(f);
      this.mat = r.canvas; this.lum = r.lum;
      // a lap / finish only counts after driving most of the track (stops short cuts and wrong-way crossings)
      let len = 0;
      for (const s of f.strokes) for (let i = 1; i < s.pts.length; i++) len += Math.hypot(s.pts[i][0] - s.pts[i - 1][0], s.pts[i][1] - s.pts[i - 1][1]);
      this.minLapDist = Math.max(400, len * 0.6);
      this.reset();
    }

    reset() {
      const s = this.field.start;
      this.r = { x: s.x, y: s.y, a: s.a, vL: 0, vR: 0 };
      this.t = 0; this.dist = 0; this.gateDist = 0; this.laps = 0;
      this.trail = [[s.x, s.y]]; this.hist = [];
      this.onLine = 0; this.steps = 0;
      this.cpu = null; this.board = { out: {}, api: null, badReads: new Set() }; this.maxCmd = 0; this.wiringChecked = false; this.cmd = [0, 0];
      this.status = 'idle'; this.msg = ''; this.result = null;
      this.readSensors();
    }

    lumAt(x, y) {
      x |= 0; y |= 0;
      const f = this.field;
      if (x < 0 || y < 0 || x >= f.w || y >= f.h) return 255;
      return this.lum[y * f.w + x];
    }

    sensorFL(i) {
      const c = this.cfg;
      if (this.model) { const s = this.model.sensors[i]; return [s.f + this.axleShift, s.l]; }
      return [c.sensorOffset, (i - (c.sensorCount - 1) / 2) * c.sensorSpacing];
    }

    sensorXY(i) {
      const r = this.r;
      const [f, l] = this.sensorFL(i);
      const ca = Math.cos(r.a), sa = Math.sin(r.a);
      return [r.x + f * ca - l * sa, r.y + f * sa + l * ca];
    }

    chOn(i) { return ((this.cfg.chMask >>> i) & 1) === 1; }

    readSensors() {
      const c = this.cfg;
      for (let i = 0; i < c.sensorCount; i++) {
        if (!this.chOn(i)) { this.sensors[i] = 0; continue; }   // channel switched off = sensor not fitted
        const [x, y] = this.sensorXY(i);
        const lum = (2 * this.lumAt(x, y) + this.lumAt(x + 3, y) + this.lumAt(x - 3, y) +
                     this.lumAt(x, y + 3) + this.lumAt(x, y - 3)) / 6;
        let v = WHITE_RAW + (1 - lum / 255) * SPAN_RAW;
        if (c.noise) v += gauss() * c.noise;
        this.sensors[i] = Math.max(0, Math.min(1023, Math.round(v)));
      }
    }

    // Normalised line position −1 (left) … +1 (right), or null when no sensor sees the line.
    linePos() {
      const n = this.cfg.sensorCount;
      let s = 0, w = 0, mx = 0;
      for (let i = 0; i < n; i++) {
        const raw = this.sensors[i];
        const v = Math.max(0, raw - 150);
        s += v; w += v * i; if (raw > mx) mx = raw;
      }
      if (mx < THRESH || !s) return null;
      return (w / s) / (n - 1) * 2 - 1;
    }

    linePct() { return this.steps ? (this.onLine / this.steps) * 100 : 0; }

    log(text, kind = 'out') {
      this.logs.push({ t: this.t, text: String(text), kind });
      if (this.logs.length > 3000) this.logs.splice(0, 1500);
    }
    drainLogs() { const l = this.logs; this.logs = []; return l; }

    // ---------- virtual board ----------
    makeApi() {
      const sim = this;
      let line = '';
      let tick = 0;
      let adcBits = 10, pwmBits = 8;
      const adc = (v10) => Math.round(v10 * ((1 << adcBits) - 1) / 1023);
      const n = () => sim.cfg.sensorCount;
      const muxChannel = () => {
        const m = sim._mux; let ch = 0;
        for (let b = 0; b < 4; b++) if ((sim.board.out[m.S[b]] || 0) > 0) ch |= 1 << b;
        return ch;
      };
      const sensorIndex = (pin) => {
        const p = pinNum(pin);
        if (p >= 14 && p <= 21) return p - 14;
        return -1;
      };
      const fmt = (v, d) => {
        if (typeof v === 'number') {
          if (Number.isInteger(v)) return (d === 16 || d === 2 || d === 8) ? v.toString(d).toUpperCase() : String(v);
          const digits = (typeof d === 'number' && d >= 0 && d <= 10 && d !== 2 && d !== 8 && d !== 16) ? d : 2;
          return v.toFixed(digits);
        }
        if (typeof v === 'boolean') return v ? '1' : '0';
        return String(v);
      };
      const Serial = {
        begin() {}, end() {}, flush() {}, available() { return 0; }, read() { return -1; },
        print(v = '', d) { line += fmt(v, d); },
        println(v = '', d) { line += fmt(v, d); sim.log(line); line = ''; },
        write(v) { line += String(v); },
      };
      const api = {
        analogRead(pin) {
          const p = pinNum(pin);
          if (sim._mux) {                                   // 16 sensors behind a CD74HC4067
            if (p !== sim._mux.SIG) { sim.board.badReads.add(p); return 0; }
            const ch = muxChannel();
            return ch < n() ? adc(sim.sensors[ch]) : 0;
          }
          let i = sensorIndex(pin);
          if (i < 0 && p >= 0 && p < 8) i = p;
          if (i < 0 || i >= n()) sim.board.badReads.add(p);
          return i >= 0 && i < n() ? adc(sim.sensors[i]) : 0;
        },
        digitalRead(pin) {
          const p = pinNum(pin);
          if (sim._mux && p === sim._mux.SIG) { const ch = muxChannel(); return ch < n() && sim.sensors[ch] > THRESH ? 1 : 0; }
          const i = sim._mux ? -1 : sensorIndex(pin);
          if (i >= 0) return i < n() && sim.sensors[i] > THRESH ? 1 : 0;
          return (sim.board.out[p] || 0) > 0 ? 1 : 0;
        },
        digitalWrite(pin, v) { sim.board.out[pinNum(pin)] = v ? 255 : 0; },
        analogWrite(pin, v) {
          const max = (1 << pwmBits) - 1;
          sim.board.out[pinNum(pin)] = Math.max(0, Math.min(255, Math.round((Number(v) || 0) * 255 / max)));
        },
        analogReadResolution(b) { adcBits = Math.max(8, Math.min(16, b | 0)); },
        analogWriteResolution(b) { pwmBits = Math.max(8, Math.min(16, b | 0)); },
        analogWriteFrequency() {},
        pinMode() {},
        millis() { return Math.floor(sim.now()); },
        micros() { return Math.floor(sim.now() * 1000); },
        delay(ms) { return { __wait: Number(ms) || 0 }; },
        delayMicroseconds(us) { return { __wait: (Number(us) || 0) / 1000 }; },
        Serial,
        print(...a) { sim.log(a.map(x => (typeof x === 'object' && x !== null) ? JSON.stringify(x) : String(x)).join(' ')); },
        motor(l, r) {
          const c = v => Math.max(-255, Math.min(255, Number(v) || 0));
          sim.board.api = [c(l), c(r)];
        },
        readSensors() {
          const out = [];
          for (let i = 0; i < n(); i++) out.push(Math.max(0, Math.min(1000, Math.round((sim.sensors[i] - WHITE_RAW) / SPAN_RAW * 1000))));
          return out;
        },
        SENSOR_COUNT: n(),
        constrain(x, a, b) { return x < a ? a : x > b ? b : x; },
        map(x, a, b, c, d) { return Math.trunc((x - a) * (d - c) / (b - a) + c); },
        abs: Math.abs, min: Math.min, max: Math.max, sq: x => x * x, sqrt: Math.sqrt, pow: Math.pow,
        round: Math.round, floor: Math.floor, ceil: Math.ceil, fabs: Math.abs,
        sin: Math.sin, cos: Math.cos, tan: Math.tan, atan2: Math.atan2,
        random(a, b) {
          if (b === undefined) { b = a; a = 0; }
          return Math.floor(a + Math.random() * (b - a));
        },
        randomSeed() {}, tone() {}, noTone() {}, pulseIn() { return 0; },
        HIGH: 1, LOW: 0, INPUT: 0, OUTPUT: 1, INPUT_PULLUP: 2, LED_BUILTIN: 13,
        A0: 14, A1: 15, A2: 16, A3: 17, A4: 18, A5: 19, A6: 20, A7: 21,
        DEC: 10, HEX: 16, BIN: 2, OCT: 8, PI: Math.PI, TWO_PI: Math.PI * 2, HALF_PI: Math.PI / 2,
        F: s => s, NULL: null,
        __tick() { if (++tick >= 200) { tick = 0; return true; } return false; },
        __G: { __guard: true },
      };
      STM_PINS.forEach((name) => { api[name] = pinNum(name); });
      return api;
    }

    load(factory) {
      this.board = { out: {}, api: null, badReads: new Set() }; this.maxCmd = 0; this.wiringChecked = false;
      const gen = factory(this.makeApi())();
      let r, guard = 0;
      do {
        r = gen.next();
        if (++guard > 200000) throw new Error('Top-level code never finished (infinite loop outside setup/loop?)');
      } while (!r.done);
      const { setup, loop } = r.value || {};
      if (typeof loop !== 'function') throw new Error('No loop() function found. Define  void loop() { ... }');
      this.cpu = { loop, gen: setup ? this.iter(setup) : null, now: 0 };
    }

    // Robot CPU time in ms (finer than the 1 ms physics step).
    now() { return this.cpu ? Math.max(this.t, this.cpu.now) : this.t; }

    iter(fn) {
      const it = fn();
      return it && typeof it.next === 'function' ? it : null;
    }

    // Run the robot CPU for this 1 ms physics step. delay()/delayMicroseconds() advance CPU time exactly;
    // one call of loop() costs LOOP_COST ms, 200 iterations of any user loop cost GUARD_COST ms.
    cpuStep() {
      const c = this.cpu;
      if (!c) return;
      const LOOP_COST = 0.02, GUARD_COST = 0.05, end = this.t + 1;
      if (c.now < this.t) c.now = this.t;
      let calls = 0;
      try {
        while (c.now < end) {
          if (!c.gen) {
            c.gen = this.iter(c.loop);
            c.now += LOOP_COST;
            if (!c.gen) continue;
          }
          const r = c.gen.next();
          if (r.done) { c.gen = null; continue; }
          const v = r.value;
          c.now += (v && typeof v.__wait === 'number') ? Math.max(0.001, v.__wait) : GUARD_COST;
          if (++calls > 20000) { c.now = end; break; }
        }
      } catch (e) {
        this.fail(e);
      }
    }

    motorCmd() {
      const b = this.board;
      if (b.api) return b.api;
      const p = this._pins, o = b.out;
      const lv = (pin, d) => (pin < 0 ? d : (o[pin] || 0));
      return [
        (lv(p.IN1, 0) - lv(p.IN2, 0)) * lv(p.ENA, 255) / 255,
        (lv(p.IN3, 0) - lv(p.IN4, 0)) * lv(p.ENB, 255) / 255,
      ];
    }

    // After 0.4 s: tell the user when the code drives / reads pins this robot doesn't have.
    checkWiring() {
      const b = this.board, p = this._pins, used = new Set([p.ENA, p.IN1, p.IN2, p.ENB, p.IN3, p.IN4]);
      if (this._mux) this._mux.S.forEach((x) => used.add(x));
      const strayWrites = Object.keys(b.out).map(Number).filter((n) => !used.has(n) && n !== 13);
      const msgs = [];
      if (!b.api && this.maxCmd === 0 && strayWrites.length) {
        msgs.push(`Motors get no power: your code writes to ${strayWrites.map(pinName).join(', ')}, but this robot's motor driver is on ` +
          `${[p.ENA, p.IN1, p.IN2, p.ENB, p.IN3, p.IN4].filter((x) => x >= 0).map(pinName).join(', ')}.`);
      }
      if (b.badReads.size) {
        msgs.push(`Sensors read 0: your code reads ${[...b.badReads].map(pinName).join(', ')}, but this robot's sensors are on ` +
          (this._mux ? `the mux (SIG ${pinName(this._mux.SIG)}, select ${this._mux.S.map(pinName).join(' ')}).` : `A0…A${this.cfg.sensorCount - 1}.`));
      }
      if (msgs.length) {
        for (const m of msgs) this.log(m, 'warn');
        this.log('Fix: Robot → Wiring → Preset, or change the pins in your code.', 'warn');
        if (this.onWiring) this.onWiring();
      }
    }

    wheelTarget(cmd, bal) {
      const c = this.cfg, m = Math.min(255, Math.abs(cmd));
      if (m <= c.deadband) return 0;
      return Math.sign(cmd) * (m - c.deadband) / (255 - c.deadband) * c.maxSpeed * bal / 100;
    }

    // One physics step = 1 ms of robot time.
    step() {
      if (this.status !== 'running') return;
      const c = this.cfg, r = this.r, dt = 0.001;
      this.readSensors();
      this.cpuStep();
      if (this.status !== 'running') return;

      const [cl, cr] = this.motorCmd();
      this.cmd[0] = cl; this.cmd[1] = cr;
      this.maxCmd = Math.max(this.maxCmd, Math.abs(cl), Math.abs(cr));
      if (!this.wiringChecked && this.t >= 400) { this.wiringChecked = true; this.checkWiring(); }
      const k = Math.min(1, 1 / Math.max(1, c.tau));
      r.vL += (this.wheelTarget(cl, c.balL) - r.vL) * k;
      r.vR += (this.wheelTarget(cr, c.balR) - r.vR) * k;
      const v = (r.vL + r.vR) / 2, w = (r.vL - r.vR) / c.wheelBase;
      const px = r.x, py = r.y;
      r.a += w * dt;
      r.x += v * Math.cos(r.a) * dt;
      r.y += v * Math.sin(r.a) * dt;
      this.dist += Math.hypot(r.x - px, r.y - py);
      this.t += 1; this.steps++;

      for (let i = 0; i < c.sensorCount; i++) if (this.sensors[i] > THRESH) { this.onLine++; break; }

      if (this.t % 20 === 0) {
        const L = this.trail[this.trail.length - 1];
        if (Math.hypot(L[0] - r.x, L[1] - r.y) > 3) this.trail.push([r.x, r.y]);
        if (this.trail.length > 8000) this.trail.splice(0, 2000);
      }
      if (this.t % 10 === 0) {
        this.hist.push([this.t, this.linePos(), cl, cr]);
        if (this.hist.length > 1200) this.hist.splice(0, 400);
      }

      const f = this.field, g = f.finish;
      const fwd = (r.x - px) * Math.cos(f.start.a) + (r.y - py) * Math.sin(f.start.a);
      if (g && this.dist - this.gateDist > this.minLapDist && segCross(px, py, r.x, r.y, g.x1, g.y1, g.x2, g.y2) && (f.closed ? fwd > 0 : true)) {
        this.laps++; this.gateDist = this.dist;
        const target = Math.max(1, c.laps | 0);
        if (this.laps >= target) { this.end('finished', 'Finished'); return; }
        this.log(`Lap ${this.laps}/${target} at ${(this.t / 1000).toFixed(3)} s`, 'sys');
      }
      if (r.x < -60 || r.y < -60 || r.x > f.w + 60 || r.y > f.h + 60) this.end('out', 'Robot left the field');
      else if (this.t >= c.timeLimit * 1000) this.end('timeout', 'Time limit reached');
    }

    end(status, msg) {
      this.status = status; this.msg = msg;
      this.result = { time: this.t, line: this.linePct(), laps: this.laps, dist: this.dist };
    }

    fail(e) {
      this.status = 'error'; this.msg = e && e.message ? e.message : String(e);
      if (this.onError) this.onError(e);
    }
  }

  LFR.Sim = Sim;
  LFR.DEFAULT_CFG = DEFAULT_CFG;
  LFR.API_NAMES = API_NAMES;
  LFR.THRESH = THRESH;
  LFR.pinNum = pinNum;
  LFR.pinName = pinName;
})(window.LFR = window.LFR || {});
