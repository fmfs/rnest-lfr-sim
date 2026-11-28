// The robot the website opens with (fmfs's custom rNest design).
// The PCB outline comes from the rNest model; `def` overrides the parts that were changed.
(function (LFR) {
  LFR.SITE_DEFAULT = {
    label: 'rNest custom (8 sensors)',
    cfg: {
      model: 'custom', chMask: 65535, axleFromRear: 10,
      wheelD: 46, wheelW: 31, wheelColor: '#0072FC', wheelTread: 'chevron',
      sensorCount: 8, sensorSpacing: 22, sensorOffset: 107, noise: 15,
      maxSpeed: 1530, wheelBase: 140, tau: 90, deadband: 25, balL: 100, balR: 100,
      pins: { ENA: '', IN1: 'PA6', IN2: 'PA7', ENB: '', IN3: 'PB0', IN4: 'PB1' },
      timeLimit: 120, laps: 1
    },
    def: {
      name: 'Custom (from rNest LFR)',
      layout: { type: 'custom', count: 8, spacing: 13, offset: 140, radius: 120, angle: 25 },
      sensors: [
        { f: 76.5, l: -74.7 }, { f: 94.8, l: -74.7 }, { f: 113.7, l: -69.1 }, { f: 129.3, l: -56.7 },
        { f: 143.1, l: -43.7 }, { f: 143.1, l: -30.8 }, { f: 143.1, l: -17.9 }, { f: 143.1, l: -4.4 }
      ],
      body: { shape: 'pcb', length: 72.9, width: 136, front: 71 },
      board: { show: true, width: 16 },
      caster: { f: 155 },
      bus: { type: 'mux', S: ['PB12', 'PB13', 'PB14', 'PB15'], SIG: 'PA4' }
    }
  };
})(window.LFR = window.LFR || {});
