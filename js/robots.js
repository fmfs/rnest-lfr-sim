/* rNest LFR Sim — custom robot designer: turns a robot definition into a model the simulator can run.
 * Robot frame: origin = wheel axle centre, f = mm forward, l = mm to the right. Sensor 0 = far left.
 */
(function (LFR) {
  'use strict';

  const r1 = (v) => Math.round(v * 10) / 10;

  function defaultCustom() {
    return {
      name: 'Custom robot',
      layout: { type: 'line', count: 5, spacing: 15, offset: 80, radius: 120, angle: 25 },
      sensors: null,                       // explicit positions when layout.type === 'custom'
      body: { shape: 'rounded', length: 130, width: 110, front: 55 },
      board: { show: true, width: 16 },     // sensor PCB strip
      caster: { f: -45 },
      bus: { type: 'direct', S: ['8', '9', '10', '11'], SIG: 'A0' },
      pcb: null,                            // copied PCB outlines (shape 'pcb')
    };
  }

  function genSensors(L) {
    const n = Math.max(1, Math.min(16, L.count | 0)), out = [], mid = (n - 1) / 2;
    for (let i = 0; i < n; i++) {
      const k = i - mid;
      if (L.type === 'arc') {
        const R = Math.max(20, L.radius), th = k * L.spacing / R;
        out.push({ f: r1(L.offset - R * (1 - Math.cos(th))), l: r1(R * Math.sin(th)) });
      } else if (L.type === 'v') {
        const a = L.angle * Math.PI / 180;
        out.push({ f: r1(L.offset - Math.abs(k) * L.spacing * Math.sin(a)), l: r1(k * L.spacing * Math.cos(a)) });
      } else {
        out.push({ f: r1(L.offset), l: r1(k * L.spacing) });
      }
    }
    return out;
  }

  function sensorsOf(def) {
    if (def.layout.type === 'custom' && Array.isArray(def.sensors) && def.sensors.length) return def.sensors;
    return genSensors(def.layout);
  }

  // Body outline as [[f, l], ...]
  function genBody(B, pcb) {
    const L = Math.max(20, B.length), W = Math.max(20, B.width), F = B.front, Rr = F - L;
    const pts = [];
    if (B.shape === 'pcb' && pcb && pcb.carrier) {
      const o = pcb.carrier.outline;
      const fs = o.map((p) => p[0]), ls = o.map((p) => p[1]);
      const f0 = Math.min(...fs), f1 = Math.max(...fs), l0 = Math.min(...ls), l1 = Math.max(...ls);
      const sf = L / (f1 - f0), sl = W / (l1 - l0), lc = (l0 + l1) / 2;
      return o.map(([f, l]) => [r1(Rr + (f - f0) * sf), r1((l - lc) * sl)]);
    }
    if (B.shape === 'circle') {
      for (let i = 0; i < 48; i++) { const t = i / 48 * Math.PI * 2; pts.push([r1(F - L / 2 + Math.cos(t) * L / 2), r1(Math.sin(t) * W / 2)]); }
      return pts;
    }
    if (B.shape === 'delta') {
      const c = Math.min(W * 0.3, L * 0.45);
      return [[F, -W / 2 + c], [F, W / 2 - c], [F - c, W / 2], [Rr, W / 2], [Rr, -W / 2], [F - c, -W / 2]];
    }
    const rad = B.shape === 'rounded' ? Math.min(L, W) * 0.18 : 0;
    if (!rad) return [[F, -W / 2], [F, W / 2], [Rr, W / 2], [Rr, -W / 2]];
    const corner = (cf, cl, a0) => { for (let i = 0; i <= 6; i++) { const t = a0 + i / 6 * Math.PI / 2; pts.push([r1(cf + Math.cos(t) * rad), r1(cl + Math.sin(t) * rad)]); } };
    corner(F - rad, W / 2 - rad, 0);
    corner(Rr + rad, W / 2 - rad, Math.PI / 2);
    corner(Rr + rad, -W / 2 + rad, Math.PI);
    corner(F - rad, -W / 2 + rad, Math.PI * 1.5);
    return pts;
  }

  function buildModel(def, cfg) {
    const sensors = sensorsOf(def);
    const bus = def.bus.type === 'mux'
      ? { type: 'mux', S: def.bus.S.slice(0, 4), SIG: def.bus.SIG }
      : { type: 'direct', pins: sensors.map((_, i) => 'A' + i) };
    return {
      id: 'custom', custom: true, name: def.name || 'Custom robot',
      sensors, layoutType: def.layout.type,
      body: genBody(def.body, def.pcb),
      sensorBoard: def.body.shape === 'pcb' && def.pcb && def.pcb.sensorBoard ? def.pcb.sensorBoard : null,
      board: def.board, caster: def.caster,
      wheel: { d: cfg.wheelD, w: 15, track: cfg.wheelBase },
      drive: { maxSpeed: cfg.maxSpeed, tau: cfg.tau, deadband: cfg.deadband },
      mcu: def.bus.type === 'mux' ? 'MCU + 16-ch mux' : 'Arduino',
      bus,
      driver: { type: 'Motor driver', pins: cfg.pins, note: '' },
    };
  }

  // Start a custom robot from the rNest PCB model (positions in the current axle frame).
  function fromRnest(sim) {
    const M = LFR.ROBOTS.rnest16, s = sim.axleShift || 0;
    const sh = (o) => o.map(([f, l]) => [r1(f + s), r1(l)]);
    const car = sh(M.carrier.outline), fs = car.map((p) => p[0]), ls = car.map((p) => p[1]);
    const def = defaultCustom();
    def.name = 'Custom (from rNest LFR)';
    def.layout = { type: 'custom', count: M.sensors.length, spacing: 13, offset: 140, radius: 120, angle: 25 };
    def.sensors = M.sensors.map((p) => ({ f: r1(p.f + s), l: r1(p.l) }));
    def.pcb = { carrier: { outline: car }, sensorBoard: { outline: sh(M.sensorBoard.outline), holes: [] } };
    def.body = { shape: 'pcb', length: r1(Math.max(...fs) - Math.min(...fs)), width: r1(Math.max(...ls) - Math.min(...ls)), front: r1(Math.max(...fs)) };
    def.bus = { type: 'mux', S: M.bus.S.slice(), SIG: M.bus.SIG };
    def.caster = { f: r1(Math.max(...fs) - 10) };
    return def;
  }

  function validDef(d) {
    return d && d.layout && d.body && d.bus && typeof d.layout.count === 'number' && typeof d.body.length === 'number';
  }

  LFR.Robot = { defaultCustom, genSensors, sensorsOf, genBody, buildModel, fromRnest, validDef };
})(window.LFR = window.LFR || {});
