// The robot the website opens with (fmfs's custom rNest design).
// The PCB outline comes from the rNest model; `def` overrides the parts that were changed.
(function (LFR) {
  LFR.SITE_DEFAULT = {
    label: 'rNest custom (16 sensors)',
    cfg: {
      model: 'custom', chMask: 65535, axleFromRear: 10,
      wheelD: 46, wheelW: 31, wheelColor: '#0072FC', wheelTread: 'chevron',
      sensorCount: 16, sensorSpacing: 22, sensorOffset: 107, noise: 15,
      maxSpeed: 1530, wheelBase: 140, tau: 90, deadband: 25, balL: 100, balR: 100,
      pins: { ENA: '', IN1: 'PA6', IN2: 'PA7', ENB: '', IN3: 'PB0', IN4: 'PB1' },
      timeLimit: 120, laps: 1
    },
    def: {
      // sensors: the full 16-sensor rNest array (from the PCB). Lower the count and it trims from both ends.
      name: 'Custom (from rNest LFR)',
      body: { shape: 'pcb', length: 72.9, width: 136, front: 71 },
      board: { show: true, width: 16 },
      caster: { f: 155 },
      bus: { type: 'mux', S: ['PB12', 'PB13', 'PB14', 'PB15'], SIG: 'PA4' }
    }
  };
})(window.LFR = window.LFR || {});
