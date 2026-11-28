/* rNest LFR Sim — UI */
(function (LFR) {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const LS = {
    get(k, d) { try { const v = localStorage.getItem('rnest.lfr.' + k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } },
    set(k, v) {
      try { localStorage.setItem('rnest.lfr.' + k, JSON.stringify(v)); }
      catch (_) {   // storage full or blocked: say so once, so work is not lost silently
        if (!LS.warned) { LS.warned = true; setTimeout(() => sysLog('Browser storage is full or blocked: changes are not being saved. Remove the robot picture or download your code (↓).', 'warn'), 0); }
      }
    },
  };
  const fmtTime = (ms) => {
    const m = Math.floor(ms / 60000), s = Math.floor(ms / 1000) % 60, x = Math.floor(ms % 1000);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(x).padStart(3, '0')}`;
  };
  const SPEEDS = [0.1, 0.25, 0.5, 1, 2, 4];

  // ---------- state ----------
  const sim = new LFR.Sim();
  {
    const saved = LS.get('cfg', null);
    if (saved && typeof saved === 'object') {
      for (const k of Object.keys(LFR.DEFAULT_CFG)) if (k !== 'pins' && saved[k] !== undefined) sim.cfg[k] = saved[k];
      sim.cfg.pins = Object.assign({}, LFR.DEFAULT_CFG.pins, saved.pins || {});
      sim.applyCfg();
    }
  }
  let lang = LS.get('lang', 'arduino');
  let fileName = LS.get('file', 'pid_follower.ino');
  let speed = LS.get('speed', 1);
  let custom = LS.get('customField', null) || LFR.blankField();
  let field = null;
  let editing = false, moving = false, follow = false;
  let tool = 'pen', lineW = 20;
  let undo = [];
  let startOverride = null;
  let lapTimes = [];
  let dockTab = 'console';
  let ranCode = null;
  let prevStatus = 'idle';
  let errorCount = 0;

  // ---------- editor ----------
  const editor = new LFR.CodeEditor($('#editor'), {
    onChange: (v) => { LS.set('code', v); editor.clearError(); markDirty(); },
    onCursor: (l, c) => { $('#sbCursor').textContent = `Ln ${l}, Col ${c}`; },
  });
  editor.value = LS.get('code', null) ?? LFR.EXAMPLES[0].code;

  function markDirty() {
    $('#fileDot').classList.toggle('dirty', ranCode !== null && editor.value !== ranCode && sim.status !== 'idle');
  }

  function setLang(l, renameFile) {
    lang = l === 'js' ? 'js' : 'arduino';
    LS.set('lang', lang);
    $$('#langSeg button').forEach((b) => b.classList.toggle('on', b.dataset.lang === lang));
    if (renameFile) {
      fileName = fileName.replace(/\.(ino|cpp|c|h|js|txt)$/i, '') + (lang === 'js' ? '.js' : '.ino');
      setFileName(fileName);
    }
    $('#sbLang').textContent = lang === 'js' ? 'JavaScript' : 'Arduino C++';
  }
  function setFileName(n) { fileName = n; LS.set('file', n); $('#fileName').textContent = n; }

  $$('#langSeg button').forEach((b) => b.addEventListener('click', () => setLang(b.dataset.lang, true)));

  // examples
  {
    const sel = $('#exampleSelect');
    for (const ex of LFR.EXAMPLES) sel.insertAdjacentHTML('beforeend', `<option value="${ex.id}">${esc(ex.name)}</option>`);
    sel.addEventListener('change', () => {
      const ex = LFR.EXAMPLES.find((e) => e.id === sel.value);
      sel.value = '';
      if (!ex) return;
      const isExample = LFR.EXAMPLES.some((e) => e.code === editor.value);
      if (!isExample && editor.value.trim() && !confirm(`Replace the current code with "${ex.name}"?`)) return;
      loadExample(ex);
    });
  }
  function loadExample(ex) {
    stopRun();
    editor.value = ex.code; LS.set('code', ex.code);
    setFileName(ex.file); setLang(ex.lang, false);
    const keepCustom = ex.cfg && ex.cfg.model === 'rnest16' && sim.cfg.model === 'custom';
    if (keepCustom) {                     // rNest code on a custom robot: keep the robot, use the rNest board wiring
      const D = sim.customDef;
      D.bus = { type: 'mux', S: ['PB12', 'PB13', 'PB14', 'PB15'], SIG: 'PA4' };
      sim.cfg.pins = Object.assign({}, LFR.ROBOTS.rnest16.driver.pins);
      LS.set('customRobot', D); saveCfg(); buildSettings();
    } else {
      if (ex.robot) {                     // example needs a particular sensor layout on the custom robot
        const D = sim.customDef;
        Object.assign(D.layout, ex.robot.layout || {});
        if (ex.robot.bus) Object.assign(D.bus, ex.robot.bus);
        D.sensorsAll = null;
        LS.set('customRobot', D);
        sysLog('This example sets up the custom robot it needs. Robot > More > Reset to defaults brings the default robot back.', 'sys');
      }
      if (ex.cfg) { Object.assign(sim.cfg, ex.cfg); saveCfg(); buildSettings(); }
    }
    if (ex.field) selectField(ex.field);
    sysLog(`Loaded example: ${ex.name}`, 'ok');
  }

  // upload / download / drop
  $('#uploadBtn').addEventListener('click', () => $('#fileInput').click());
  $('#fileInput').addEventListener('change', (e) => { loadFile(e.target.files[0]); e.target.value = ''; });
  $('#downloadBtn').addEventListener('click', () => download(fileName, editor.value, 'text/plain'));

  function loadFile(f) {
    if (!f) return;
    if (f.size > 512 * 1024) { sysLog(`${f.name}: file too large (max 512 KB)`, 'err'); return; }
    f.text().then((txt) => {
      stopRun();
      editor.value = txt; LS.set('code', txt);
      setFileName(f.name);
      setLang(/\.js$/i.test(f.name) ? 'js' : 'arduino', false);
      sysLog(`Uploaded ${f.name} · ${txt.split('\n').length} lines · press Run`, 'ok');
    });
  }
  {
    const pane = $('#editorPane'), hint = $('#dropHint');
    let depth = 0;
    pane.addEventListener('dragenter', (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { depth++; hint.hidden = false; e.preventDefault(); } });
    pane.addEventListener('dragover', (e) => { if (!hint.hidden) e.preventDefault(); });
    pane.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; hint.hidden = true; } });
    pane.addEventListener('drop', (e) => { e.preventDefault(); depth = 0; hint.hidden = true; loadFile(e.dataTransfer.files[0]); });
  }

  function download(name, text, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ---------- console ----------
  const consoleEl = $('#console');
  function addLine(t, text, kind) {
    const atBottom = consoleEl.scrollTop + consoleEl.clientHeight >= consoleEl.scrollHeight - 4;
    const d = document.createElement('div');
    d.className = 'ln ' + kind;
    d.innerHTML = `<span class="ts">${(t / 1000).toFixed(3)}</span><span>${esc(text)}</span>`;
    consoleEl.appendChild(d);
    while (consoleEl.childElementCount > 600) consoleEl.firstChild.remove();
    if (atBottom) consoleEl.scrollTop = consoleEl.scrollHeight;
  }
  function sysLog(text, kind = 'sys') { addLine(sim.t || 0, text, kind); }
  function flushLogs() {
    let L = sim.drainLogs();
    if (!L.length) return;
    if (L.length > 150) { const skipped = L.length - 150; L = L.slice(-150); addLine(L[0].t, `… ${skipped} lines skipped`, 'warn'); }
    for (const l of L) addLine(l.t, l.text, l.kind);
  }
  $('#clearConsole').addEventListener('click', () => {
    if (dockTab === 'laps') { lapTimes = []; renderLaps(); } else consoleEl.innerHTML = '';
  });

  // ---------- dock tabs ----------
  $$('#dockTabs button').forEach((b) => b.addEventListener('click', () => setDock(b.dataset.tab)));
  function setDock(tab) {
    dockTab = tab;
    $$('#dockTabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
    $$('.dock-body [data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== tab; });
    if (tab === 'telemetry') sizeTelemetry();
    if (tab === 'laps') renderLaps();
  }

  // ---------- errors ----------
  function reportError(err, line) {
    let ln = line ?? LFR.errorLine(err);
    if (ln && ln > editor.value.split('\n').length) ln = null;   // error came from the simulator's own wrapper code
    const name = err && err.name && err.name !== 'Error' ? err.name : 'Error';
    const msg = (err && err.message) || String(err);
    sysLog(`${name}${ln ? ` · line ${ln}` : ''}: ${msg}`, 'err');
    if (ln) editor.markError(ln);
    errorCount++;
    setDock('console');
  }
  sim.onError = (e) => reportError(e);
  sim.onWiring = () => setDock('console');

  // ---------- fields ----------
  const fieldSel = $('#fieldSelect');
  function buildFieldSelect() {
    const groups = [];
    for (const f of LFR.PRESET_FIELDS) { const gname = f.group || 'Tracks'; let gr = groups.find((x) => x.name === gname); if (!gr) groups.push(gr = { name: gname, items: [] }); gr.items.push(f); }
    fieldSel.innerHTML = groups.map((gr) => `<optgroup label="${esc(gr.name)}">` + gr.items.map((f) => `<option value="${f.id}">${esc(f.name)}</option>`).join('') + '</optgroup>').join('') +
      `<optgroup label="Your field"><option value="custom">Custom${custom.strokes.length ? '' : ' (empty)'}</option></optgroup>`;
    if (field) fieldSel.value = field.id;
  }
  function selectField(id) {
    field = id === 'custom' ? custom : (LFR.PRESET_FIELDS.find((f) => f.id === id) || LFR.PRESET_FIELDS[0]);
    startOverride = null;
    sim.setField(field);
    LS.set('field', field.id);
    buildFieldSelect();
    fitView();
    updateUI();
  }
  fieldSel.addEventListener('change', () => { stopRun(); if (editing) exitEdit(); selectField(fieldSel.value); });

  function saveCustom() { LS.set('customField', custom); }
  function rebuildCustom() {
    saveCustom();
    sim.setField(custom);
    if (startOverride) applyStart();
    buildFieldSelect();
  }

  // ---------- run control ----------
  async function run() {
    if (sim.status === 'running') { sim.status = 'paused'; updateUI(); return; }
    if (sim.status === 'paused') { sim.status = 'running'; updateUI(); return; }
    if (editing) exitEdit();
    if (designing) setDesign(false);
    matchWiringToCode();
    editor.clearError();
    const code = editor.value;
    const res = await LFR.compile(code, lang);
    $('#compiled').textContent = res.gen || res.js || '';
    if (res.error) {
      reportError(res.error, res.line);
      if (lang === 'arduino') sysLog('Arduino mode supports a common C++ subset. See README → "Supported Arduino code".', 'sys');
      else if (/\bvoid\s+(setup|loop)\s*\(/.test(code)) sysLog('This looks like an Arduino sketch. Switch the editor to Arduino (top right of the code pane).', 'warn');
      sim.status = 'error'; updateUI();
      return;
    }
    resetRobot();
    try { sim.load(res.factory); }
    catch (e) { reportError(e); sim.status = 'error'; updateUI(); return; }
    ranCode = code;
    errorCount = 0;
    sim.status = 'running';
    sysLog(`Run ${fileName} on ${field.name} · ${sim.cfg.sensorCount} sensors · ${speed}×`, 'sys');
    updateUI();
  }
  function stopRun() { if (sim.status !== 'idle') resetRobot(); }
  function resetRobot() {
    sim.reset();
    applyStart();
    prevStatus = 'idle';
    updateUI();
  }
  function applyStart() {
    if (!startOverride) return;
    Object.assign(sim.r, { x: startOverride.x, y: startOverride.y, a: startOverride.a, vL: 0, vR: 0 });
    sim.trail = [[startOverride.x, startOverride.y]];
    sim.readSensors();
  }
  $('#runBtn').addEventListener('click', run);
  $('#resetBtn').addEventListener('click', () => { resetRobot(); sysLog('Reset', 'sys'); });

  // speed
  {
    const seg = $('#speedSeg');
    seg.innerHTML = SPEEDS.map((s) => `<button data-s="${s}">${s}×</button>`).join('');
    seg.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setSpeed(Number(b.dataset.s)); });
  }
  function setSpeed(s) {
    speed = SPEEDS.includes(s) ? s : 1; LS.set('speed', speed);
    $$('#speedSeg button').forEach((b) => b.classList.toggle('on', Number(b.dataset.s) === speed));
  }

  function onStatusChange(st) {
    if (st === 'finished') {
      const r = sim.result;
      lapTimes.unshift({ field: field.name, file: fileName, time: r.time, line: r.line, laps: r.laps, dist: r.dist, at: new Date() });
      if (lapTimes.length > 50) lapTimes.pop();
      renderLaps();
      sysLog(`FINISHED  ${fmtTime(r.time)}  ·  on line ${r.line.toFixed(1)}%  ·  ${(r.dist / 1000).toFixed(2)} m`, 'ok');
    } else if (st === 'out' || st === 'timeout') {
      sysLog(`${sim.msg} at ${fmtTime(sim.t)}`, 'warn');
    }
  }

  function renderLaps() {
    const el = $('#laps');
    if (!lapTimes.length) { el.innerHTML = '<div class="empty">No finished runs yet. Results appear here when the robot crosses the finish gate.</div>'; return; }
    const best = {};
    for (const l of lapTimes) if (!best[l.field] || l.time < best[l.field]) best[l.field] = l.time;
    el.innerHTML = '<table><thead><tr><th>Field</th><th>Code</th><th>Time</th><th>On line</th><th>Distance</th></tr></thead><tbody>' +
      lapTimes.map((l) => `<tr class="${best[l.field] === l.time ? 'best' : ''}"><td>${esc(l.field)}</td><td>${esc(l.file)}</td><td>${fmtTime(l.time)}</td><td>${l.line.toFixed(1)}%</td><td>${(l.dist / 1000).toFixed(2)} m</td></tr>`).join('') +
      '</tbody></table>';
  }

  // ---------- settings ----------
  // Each control is bound with data-k="cfg:key" (simulator setting) or data-k="def:path" (custom robot design).
  const R = LFR.Robot;
  sim.customDef = (() => { const d = LS.get('customRobot', null); return R.validDef(d) ? d : R.defaultCustom(); })();
  sim.applyCfg();

  const CH_PRESETS = [
    ['All', () => 0xFFFF],
    ['Front 8', () => 0x0FF0],
    ['Centre 12', () => 0x3FFC],
    ['None', () => 0],
  ];

  const getPath = (o, p) => p.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
  const setPath = (o, p, v) => { const ks = p.split('.'); const last = ks.pop(); ks.reduce((a, k) => a[k], o)[last] = v; };
  const isCustom = () => sim.cfg.model === 'custom';
  const def = () => sim.customDef;

  function saveCfg() { sim.applyCfg(); LS.set('cfg', sim.cfg); if (sim.status === 'idle' || sim.status === 'paused') sim.readSensors(); updateStatusbar(); buildStrip(); }
  function saveDef() { LS.set('customRobot', sim.customDef); saveCfg(); }

  function setModel(id) {
    const m = LFR.ROBOTS && LFR.ROBOTS[id];
    sim.cfg.model = m ? id : 'custom';
    const d = m ? m.drive : LFR.DEFAULT_CFG;
    sim.cfg.maxSpeed = d.maxSpeed; sim.cfg.tau = d.tau; sim.cfg.deadband = d.deadband;
    sim.cfg.wheelBase = m ? m.wheel.track : LFR.DEFAULT_CFG.wheelBase;
    sim.cfg.wheelD = m ? m.wheel.d : 36;
    sim.cfg.axleFromRear = LFR.DEFAULT_CFG.axleFromRear;
    sim.cfg.chMask = 0xFFFF;
    if (designing && m) setDesign(false);
    if (!m) matchWiringToCode(false);
    saveCfg(); buildSettings();
    sysLog(m ? `Robot: ${m.name}` : `Robot: ${def().name}`, 'sys');
  }

  // ---- simple robot panel: tabs + live diagram + number boxes ----
  let panelTab = LS.get('panelTab', 'body');
  const TABS = [['body', 'Body'], ['sensors', 'Sensors'], ['wheels', 'Wheels'], ['wiring', 'Wiring'], ['more', 'More']];

  // number box with − / +; k = "cfg:key" | "def:path" | "pic:key"
  function num(k, label, unit, min, max, step, v) {
    return `<div class="nrow"><span class="nlab">${label}</span><div class="num" data-min="${min}" data-max="${max}" data-step="${step}">` +
      `<button class="nb" data-d="-1" tabindex="-1">−</button><input class="ni mono" data-k="${k}" type="number" min="${min}" max="${max}" step="${step}" value="${v}">` +
      `<button class="nb" data-d="1" tabindex="-1">+</button></div><span class="nu">${unit}</span></div>`;
  }
  function chips(k, label, opts, v) {
    return `<div class="crow">${label ? `<span class="nlab">${label}</span>` : ''}<div class="chips" data-k="${k}">` +
      opts.map(([val, txt]) => `<button data-val="${val}" class="${String(val) === String(v) ? 'on' : ''}">${txt}</button>`).join('') + '</div></div>';
  }
  const cfgNum = (key, label, unit, min, max, step) => num('cfg:' + key, label, unit, min, max, step, sim.cfg[key]);
  const defNum = (path, label, unit, min, max, step) => num('def:' + path, label, unit, min, max, step, getPath(def(), path));
  const sec = (title, body) => `<div class="sec">${title ? `<div class="sec-t">${title}</div>` : ''}${body}</div>`;
  const hint = (t) => `<div class="note">${t}</div>`;

  function channelGrid() {
    const n = sim.cfg.sensorCount;
    let h = '<div class="chgrid">';
    for (let i = 0; i < n; i++) h += `<button class="ch ${sim.chOn(i) ? 'on' : ''}" data-ch="${i}" title="Sensor S${i}">${i}</button>`;
    h += '</div><div class="chpre">' + CH_PRESETS.map(([l], k) => `<button class="btn sm ghost" data-pre="${k}">${l}</button>`).join('') + '</div>';
    return h;
  }

  function buildSettings() {
    const side = $('#side'), model = sim.model, custom = isCustom(), D = def();
    if (!TABS.some(([t]) => t === panelTab)) panelTab = 'body';
    let h = '<div class="side-head"><span>Robot</span></div>';
    h += '<div class="sec top">' +
      `<select class="select wide" id="modelSel">${Object.values(LFR.ROBOTS || {}).map((r) => `<option value="${r.id}" ${!custom && model && model.id === r.id ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}` +
      `<option value="custom" ${custom ? 'selected' : ''}>Custom robot</option></select>` +
      '<canvas id="mini" class="mini"></canvas>' +
      `<button class="btn sm wide-btn ${designing ? 'on' : ''}" id="designBtn">${designing ? 'Close robot designer' : 'Open robot designer (drag sensors)'}</button>` +
      '</div>';
    h += '<div class="tabs" id="panelTabs">' + TABS.map(([t, l]) => `<button data-tab="${t}" class="${t === panelTab ? 'on' : ''}">${l}</button>`).join('') + '</div>';

    let b = '';
    if (panelTab === 'body') {
      if (custom) {
        const shapes = [['rect', 'Box'], ['rounded', 'Rounded'], ['delta', 'Arrow'], ['circle', 'Round']];
        if (D.pcb) shapes.push(['pcb', 'PCB']);
        b += sec('', chips('def:body.shape', 'Shape', shapes, D.body.shape) +
          defNum('body.length', 'Length', 'mm', 30, 320, 1) +
          defNum('body.width', 'Width', 'mm', 30, 260, 1) +
          defNum('body.front', 'Front from wheels', 'mm', -60, 260, 1) +
          hint('Measured from the wheel axle. Positive = ahead of the wheels.'));
      } else {
        b += sec('', hint('The rNest body and sensor positions come from our PCB files, so they are fixed.') +
          '<button class="btn sm" id="makeCopy">Make an editable copy</button>');
      }
    } else if (panelTab === 'sensors') {
      if (custom) {
        const L = D.layout;
        let s = defNum('layout.count', 'Sensors', '', 1, 16, 1) +
          chips('def:layout.type', 'Arrangement', [['line', 'Line'], ['arc', 'Arc'], ['v', 'V'], ['custom', 'Free']], L.type);
        if (L.type !== 'custom') {
          s += defNum('layout.spacing', 'Sensor gap', 'mm', 3, 45, 0.5) + defNum('layout.offset', 'Ahead of wheels', 'mm', 0, 320, 1);
          if (L.type === 'arc') s += defNum('layout.radius', 'Arc radius', 'mm', 30, 500, 5);
          if (L.type === 'v') s += defNum('layout.angle', 'V angle', '°', 0, 75, 1);
        } else s += hint('Free: drag each sensor in the robot designer. Pick Line, Arc or V to start over.');
        s += chips('def:board.show', 'Sensor board', [['true', 'Show'], ['false', 'Hide']], String(D.board.show));
        if (D.board.show && !(D.pcb && D.body.shape === 'pcb')) s += defNum('board.width', 'Board width', 'mm', 6, 50, 1);
        b += sec('', s);
      }
      b += sec('Sensors in use', channelGrid() + hint('Switched-off sensors read 0.'));
    } else if (panelTab === 'wheels') {
      b += sec('', cfgNum('wheelBase', 'Motor gap', 'mm', 40, 260, 1) +
        (custom ? defNum('caster.f', 'Caster from wheels', 'mm', -200, 300, 1) : cfgNum('axleFromRear', 'Wheels from back', 'mm', 0, 110, 1)) +
        hint(custom ? 'Motor gap = wheel centre to wheel centre. Caster: + ahead of the wheels, − behind.' : 'Motor gap = wheel centre to wheel centre. Wheels from back = axle distance from the PCB back edge.'));
      const WCOL = ['#121417', '#4A5059', '#B8312B', '#0072FC', '#2E8B57', '#E08A1E', '#E4E6E9'];
      const cur = (sim.cfg.wheelColor || '#121417').toLowerCase();
      b += sec('Wheel look', cfgNum('wheelD', 'Wheel length (diameter)', 'mm', 15, 100, 1) +
        cfgNum('wheelW', 'Wheel width', 'mm', 4, 50, 1) +
        '<div class="crow"><span class="nlab">Tyre colour</span><div class="swatches">' +
        WCOL.map((cl) => `<button class="sw ${cl.toLowerCase() === cur ? 'on' : ''}" data-col="${cl}" style="background:${cl}" title="${cl}"></button>`).join('') +
        `<label class="sw pick ${WCOL.some((cl) => cl.toLowerCase() === cur) ? '' : 'on'}" title="Any colour"><input type="color" id="wheelColPick" value="${cur}"><span style="background:${cur}"></span></label>` +
        '</div></div>' +
        chips('cfg:wheelTread', 'Tread', [['smooth', 'Smooth'], ['lines', 'Lines'], ['blocks', 'Blocks'], ['chevron', 'Chevron'], ['knobby', 'Knobby']], sim.cfg.wheelTread || 'lines'));
      b += sec('Motors', cfgNum('maxSpeed', 'Top speed', 'mm/s', 200, 3000, 10) +
        cfgNum('balL', 'Left motor', '%', 70, 130, 1) + cfgNum('balR', 'Right motor', '%', 70, 130, 1));
    } else if (panelTab === 'wiring') {
      if (!custom && model) {
        const pn = model.driver.pins, bu = model.bus, x = model.extras || {};
        b += sec(`${esc(model.mcu)}`, '<table class="wire mono">' +
          `<tr><td>Mux S0–S3</td><td>${bu.S.join(' ')}</td></tr><tr><td>Mux SIG</td><td>${bu.SIG}</td></tr>` +
          `<tr><td>Left motor</td><td>${pn.IN1} ${pn.IN2}</td></tr><tr><td>Right motor</td><td>${pn.IN3} ${pn.IN4}</td></tr>` +
          Object.entries(x).map(([k, v]) => `<tr><td>${k.replace('_', ' ').toLowerCase()}</td><td>${v}</td></tr>`).join('') +
          '</table>' + hint('Sensor S<i>n</i> = mux channel <i>n</i>, S0 far left. 12-bit ADC: white ≈ 330, black ≈ 3600.'));
      } else {
        const mux = D.bus.type === 'mux';
        const P = sim.cfg.pins;
        const isRn = mux && D.bus.SIG === 'PA4' && P.IN1 === 'PA6' && P.IN3 === 'PB0';
        const isAr = !mux && P.ENA === '5' && P.IN1 === '7' && P.ENB === '6';
        b += sec('Preset', '<div class="chips" id="wirePreset">' +
          `<button data-wp="rnest" class="${isRn ? 'on' : ''}">rNest board</button><button data-wp="arduino" class="${isAr ? 'on' : ''}">Arduino + L298N</button></div>` +
          hint('rNest board = Black Pill + 16-ch mux (PB12–PB15, PA4) + TB6612 (PA6 PA7 PB0 PB1); use with the rNest examples. Arduino + L298N = sensors A0–A7, motors 5 7 8 / 6 9 10; use with the Custom examples.'));
        let w = chips('def:bus.type', 'Sensors connect', [['direct', 'A0–A7'], ['mux', '16-ch mux']], D.bus.type);
        if (mux) w += '<div class="pins">' + ['S0', 'S1', 'S2', 'S3'].map((nm, i) => `<label>${nm}<input class="pin" data-bus="${i}" value="${esc(D.bus.S[i])}" spellcheck="false"></label>`).join('') +
          `<label>SIG<input class="pin" data-bus="SIG" value="${esc(D.bus.SIG)}" spellcheck="false"></label></div>`;
        w += hint(mux ? 'Pick a channel on S0–S3, then <code>analogRead(SIG)</code>.' : 'Sensor S<i>n</i> → <code>A<i>n</i></code>, left to right. Black ≈ 900, white ≈ 80.');
        b += sec('Sensors', w);
        b += sec('Motor driver', '<div class="pins">' + [['ENA', 'Left speed'], ['IN1', 'Left dir 1'], ['IN2', 'Left dir 2'], ['ENB', 'Right speed'], ['IN3', 'Right dir 1'], ['IN4', 'Right dir 2']]
          .map(([pn, t]) => `<label title="${t}">${pn}<input class="pin" data-pin="${pn}" value="${esc(sim.cfg.pins[pn] ?? '')}" spellcheck="false"></label>`).join('') + '</div>' +
          hint('Leave ENA / ENB empty for a TB6612 or jumpered driver.'));
      }
    } else {
      let p = '<div class="picrow"><button class="btn sm" id="picUpload">Upload robot picture</button>' + (robotPic ? '<button class="btn sm ghost" id="picRemove">Remove</button>' : '') + '</div>' +
        '<input type="file" id="picInput" accept="image/png,image/jpeg,image/webp,image/svg+xml" hidden>';
      if (robotPic) p += num('pic:len', 'Picture length', 'mm', 30, 400, 1, picCfg.len) + num('pic:off', 'Picture centre', 'mm', -150, 250, 1, picCfg.off);
      p += hint('Top view, front pointing up.');
      b += sec('Picture', p);
      b += sec('Fine tuning', cfgNum('noise', 'Sensor noise', '', 0, 80, 1) + cfgNum('tau', 'Motor response', 'ms', 10, 300, 1) + cfgNum('deadband', 'Dead zone (PWM)', '', 0, 80, 1));
      b += sec('Run', cfgNum('laps', 'Laps', '', 1, 10, 1) + cfgNum('timeLimit', 'Time limit', 's', 10, 600, 5));
      const myDef = LS.get('myDefault', null);
      b += sec('My default robot', '<div class="picrow"><button class="btn sm primary" id="saveDefault">Make this my default</button>' +
        (myDef ? '<button class="btn sm" id="loadDefault">Load my default</button>' : '') + '</div>' +
        hint(myDef ? `Saved: <b>${esc(myDef.label || 'robot')}</b>, ${new Date(myDef.at).toLocaleString()}. Opens with this robot, and <i>Reset</i> returns to it.` : 'Saves this robot (shape, sensors, wheels, colours, wiring, picture) as the one the simulator opens with.'));
      b += sec('Robot file', '<div class="picrow">' +
        (custom ? '<button class="btn sm" id="defExport">Export</button><button class="btn sm" id="defImport">Import</button><button class="btn sm ghost" id="copyRnest">Copy rNest</button>' : '') +
        `<button class="btn sm ghost" id="cfgDefaults">${myDef ? 'Reset to my default' : 'Reset to defaults'}</button>` +
        (myDef ? '<button class="btn sm ghost" id="factoryReset">Factory reset</button>' : '') +
        '</div><input type="file" id="defInput" accept=".json" hidden>');
    }
    h += `<div class="tabbody">${b}</div>`;
    side.innerHTML = h;
    bindSettings();
    drawMini();
  }

  function onDefChange(path, v, rebuild) {
    const D = def();
    if (path === 'layout.type') {
      if (v === 'custom') D.sensors = R.sensorsOf(D).map((p) => ({ ...p }));
      D.layout.type = v;
      D.sensorsAll = null;   // the new set becomes the full array for trimming
    } else if (path === 'layout.count') {
      const n = Math.max(1, Math.min(16, Math.round(Number(v)) || 1));
      if (D.layout.type === 'custom') {
        // Keep the full array; fewer sensors = trim equally from both ends so the rest stay centred.
        const cur = R.sensorsOf(D);
        if (!Array.isArray(D.sensorsAll) || D.sensorsAll.length < cur.length) D.sensorsAll = cur.map((p) => ({ ...p }));
        const all = D.sensorsAll.map((p) => ({ ...p })), sp = D.layout.spacing;
        while (all.length < n) {   // more than the full array: add one per side, alternating
          if (all.length % 2) { const a = all[0] || { f: D.layout.offset, l: 0 }; all.unshift({ f: a.f, l: Math.round((a.l - sp) * 10) / 10 }); }
          else { const b = all[all.length - 1] || { f: D.layout.offset, l: -sp }; all.push({ f: b.f, l: Math.round((b.l + sp) * 10) / 10 }); }
        }
        const st = Math.floor((all.length - n) / 2);
        D.sensors = all.slice(st, st + n);
      }
      D.layout.count = n;
      if (n > 8 && D.bus.type === 'direct') { D.bus.type = 'mux'; sysLog('More than 8 sensors: wiring switched to the 16-ch mux (A0–A7 only has 8 inputs).', 'warn'); }
      rebuild = true;
    } else if (path === 'board.show') setPath(D, path, v === 'true');
    else if (path === 'bus.type') {
      D.bus.type = v;
      if (v === 'direct' && D.layout.count > 8) { onDefChange('layout.count', 8); sysLog('A0–A7 has 8 inputs: sensor count set to 8.', 'warn'); }
    } else setPath(D, path, typeof getPath(D, path) === 'number' ? Number(v) : v);
    saveDef();
    if (rebuild) buildSettings(); else drawMini();
  }

  function applyValue(k, v, rebuild) {
    const [src, key] = k.split(':');
    if (src === 'cfg') { sim.cfg[key] = v; saveCfg(); drawMini(); }
    else if (src === 'def') onDefChange(key, v, rebuild);
    else if (src === 'pic') { picCfg[key] = v; LS.set('picCfg', picCfg); drawMini(); }
  }

  // hold-to-repeat for the − / + buttons; one timer for the whole page, stopped on any release
  let repeatTimer = null;
  function stopRepeat() { clearInterval(repeatTimer); repeatTimer = null; }
  ['pointerup', 'pointercancel', 'blur'].forEach((ev) => window.addEventListener(ev, stopRepeat));
  document.addEventListener('visibilitychange', stopRepeat);

  function bindSettings() {
    $$('#panelTabs button').forEach((bt) => bt.addEventListener('click', () => { panelTab = bt.dataset.tab; LS.set('panelTab', panelTab); buildSettings(); }));
    $$('#side .num').forEach((box) => {
      const inp = box.querySelector('input'), min = Number(box.dataset.min), max = Number(box.dataset.max), st = Number(box.dataset.step);
      const k = inp.dataset.k;
      // the panel can be rebuilt while a button is held, so always use the input that is on screen now
      const live = () => document.querySelector(`#side input[data-k="${k}"]`) || inp;
      const commit = (v) => {
        const el = live();
        v = Math.max(min, Math.min(max, Number.isFinite(v) ? v : Number(el.defaultValue)));
        v = Math.round(v / st) * st; v = Math.round(v * 100) / 100;
        el.value = v; applyValue(k, v, false);
      };
      inp.addEventListener('change', () => commit(Number(inp.value)));
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); commit(Number(inp.value)); inp.blur(); } });
      box.querySelectorAll('.nb').forEach((nb) => {
        let reps = 0;
        const bump = () => { if (++reps > 400) return stopRepeat(); commit(Number(live().value) + Number(nb.dataset.d) * st); };
        nb.addEventListener('pointerdown', (e) => { e.preventDefault(); stopRepeat(); reps = 0; bump(); repeatTimer = setInterval(bump, 110); });
        nb.addEventListener('pointerup', stopRepeat); nb.addEventListener('pointerleave', stopRepeat);
      });
    });
    $$('#side .chips').forEach((c) => c.querySelectorAll('button').forEach((bt) => bt.addEventListener('click', () => {
      const [src, key] = c.dataset.k.split(':');
      if (src === 'def') onDefChange(c.dataset.k.slice(4), bt.dataset.val, true);
      else if (src === 'cfg') { sim.cfg[key] = bt.dataset.val; saveCfg(); buildSettings(); }
    })));
    $$('#wirePreset [data-wp]').forEach((bt) => bt.addEventListener('click', () => applyWiringPreset(bt.dataset.wp)));
    const setWheelCol = (cl) => { sim.cfg.wheelColor = cl; saveCfg(); buildSettings(); };
    $$('#side .sw[data-col]').forEach((bt) => bt.addEventListener('click', () => setWheelCol(bt.dataset.col)));
    const wp = $('#wheelColPick');
    if (wp) {
      wp.addEventListener('input', () => { sim.cfg.wheelColor = wp.value; wp.nextElementSibling.style.background = wp.value; drawMini(); });
      wp.addEventListener('change', () => setWheelCol(wp.value));
    }
    $$('#side .pin').forEach((inp) => inp.addEventListener('change', () => {
      const v = inp.value.trim().toUpperCase();
      const back = inp.dataset.pin ? sim.cfg.pins[inp.dataset.pin] : (inp.dataset.bus === 'SIG' ? def().bus.SIG : def().bus.S[Number(inp.dataset.bus)]);
      if (v && LFR.pinNum(v) < 0) { inp.value = back; sysLog(`Pin "${v}" not understood: use a number, A0…A7 or PA0…PC15`, 'warn'); return; }
      inp.value = v;
      if (inp.dataset.pin) { sim.cfg.pins[inp.dataset.pin] = v; saveCfg(); }
      else { if (inp.dataset.bus === 'SIG') def().bus.SIG = v; else def().bus.S[Number(inp.dataset.bus)] = v; saveDef(); }
    }));
    const on = (id, fn) => { const el = $('#' + id); if (el) el.addEventListener('click', fn); };
    const factory = () => {
      const site = siteDefault();
      if (site) { loadMyDefault(false, site); return; }
      const m = sim.cfg.model;
      sim.cfg = clone(LFR.DEFAULT_CFG); sim.cfg.model = m;
      if (m === 'custom') { sim.customDef = R.defaultCustom(); LS.set('customRobot', sim.customDef); dview.fitted = false; }
      setModel(m);
    };
    on('cfgDefaults', () => {
      if (LS.get('myDefault', null)) { if (confirm('Go back to your default robot?')) loadMyDefault(true); return; }
      if (confirm(sim.cfg.model === 'custom' ? 'Reset the custom robot and all settings to defaults?' : 'Reset all settings to defaults?')) factory();
    });
    on('factoryReset', () => {
      if (!confirm('Factory reset: forget your default robot and go back to the built-in settings?')) return;
      LS.set('myDefault', null); factory();
    });
    on('saveDefault', saveMyDefault);
    on('loadDefault', () => loadMyDefault(true));
    $('#modelSel').addEventListener('change', (e) => setModel(e.target.value));
    on('designBtn', () => setDesign(!designing));
    on('copyRnest', copyRnest);
    on('makeCopy', () => setDesign(true));
    on('defExport', () => {
      const out = Object.assign({ format: 'rnest-lfr-robot', version: 1 }, clone(def()), { wheels: { track: sim.cfg.wheelBase, d: sim.cfg.wheelD }, pins: sim.cfg.pins });
      download(`${(def().name || 'robot').replace(/[^\w-]+/g, '_')}.json`, JSON.stringify(out, null, 1), 'application/json');
    });
    on('defImport', () => $('#defInput').click());
    const di = $('#defInput');
    if (di) di.addEventListener('change', (e) => {
      const f = e.target.files[0]; e.target.value = '';
      if (!f) return;
      f.text().then((t) => {
        try {
          const d = JSON.parse(t);
          if (!R.validDef(d)) throw new Error('not a robot file');
          const base = R.defaultCustom();
          sim.customDef = Object.assign(base, d, { layout: Object.assign(base.layout, d.layout), body: Object.assign(base.body, d.body), bus: Object.assign(base.bus, d.bus) });
          if (d.wheels) { sim.cfg.wheelBase = d.wheels.track; sim.cfg.wheelD = d.wheels.d; }
          if (d.pins) sim.cfg.pins = Object.assign({}, sim.cfg.pins, d.pins);
          saveDef(); buildSettings(); dview.fitted = false;
          sysLog(`Imported robot ${f.name}`, 'ok');
        } catch (err) { sysLog(`Import failed: ${err.message}`, 'err'); }
      });
    });
    $$('#side .ch').forEach((bt) => bt.addEventListener('click', () => {
      sim.cfg.chMask ^= 1 << Number(bt.dataset.ch);
      bt.classList.toggle('on', sim.chOn(Number(bt.dataset.ch)));
      saveCfg(); drawMini();
    }));
    $$('#side [data-pre]').forEach((bt) => bt.addEventListener('click', () => {
      sim.cfg.chMask = CH_PRESETS[Number(bt.dataset.pre)][1]();
      saveCfg(); buildSettings();
    }));
    on('picUpload', () => $('#picInput').click());
    const pi = $('#picInput');
    if (pi) pi.addEventListener('change', (e) => { loadPicture(e.target.files[0]); e.target.value = ''; });
    on('picRemove', () => { robotPic = null; robotPicImg = null; LS.set('robotPic', null); buildSettings(); });
  }

  // ---- live diagram: robot front-up with the measurements of the open tab ----
  let noLit = false;
  function drawMini() {
    const cv = $('#mini');
    if (!cv || !sim.model) return;
    const W = cv.clientWidth || 236, H = cv.clientHeight || 170, k = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(W * k)) { cv.width = Math.round(W * k); cv.height = Math.round(H * k); }
    const g = cv.getContext('2d'), M = sim.model, c = sim.cfg;
    g.setTransform(k, 0, 0, k, 0, 0);
    g.fillStyle = '#0D0F12'; g.fillRect(0, 0, W, H);
    // bounds in robot frame
    const pts = [];
    if (M.custom) M.body.forEach((p) => pts.push(p));
    else { const s = sim.axleShift; [M.carrier.outline, M.sensorBoard.outline].forEach((o) => o.forEach(([f, l]) => pts.push([f + s, l]))); }
    for (let i = 0; i < c.sensorCount; i++) pts.push(sim.sensorFL(i));
    pts.push([c.wheelD / 2, c.wheelBase / 2 + 8], [-c.wheelD / 2, -c.wheelBase / 2 - 8]);
    const fs = pts.map((p) => p[0]), ls = pts.map((p) => p[1]);
    const f0 = Math.min(...fs), f1 = Math.max(...fs), l0 = Math.min(...ls), l1 = Math.max(...ls);
    const padX = 34, padY = 26;
    const s = Math.min((W - 2 * padX) / (l1 - l0), (H - 2 * padY) / (f1 - f0));
    const cx = W / 2 - (l0 + l1) / 2 * s, cy = H / 2 + (f0 + f1) / 2 * s;
    const X = (l) => cx + l * s, Y = (f) => cy - f * s;
    g.save(); g.translate(cx, cy); g.scale(s, s); g.rotate(-Math.PI / 2);
    noLit = true; drawRobot(g, { x: 0, y: 0, a: 0 }, c, false); noLit = false;
    g.restore();
    // dimension helper
    const dim = (x1, y1, x2, y2, label, side) => {
      g.strokeStyle = '#4C9BFF'; g.fillStyle = '#4C9BFF'; g.lineWidth = 1;
      g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
      const a = Math.atan2(y2 - y1, x2 - x1);
      for (const [px, py, aa] of [[x1, y1, a + Math.PI], [x2, y2, a]]) {
        g.beginPath(); g.moveTo(px, py); g.lineTo(px - 5 * Math.cos(aa - 0.45), py - 5 * Math.sin(aa - 0.45)); g.lineTo(px - 5 * Math.cos(aa + 0.45), py - 5 * Math.sin(aa + 0.45)); g.closePath(); g.fill();
      }
      g.font = '600 10px JetBrains Mono, monospace';
      const tw = g.measureText(label).width, mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
      let tx = mx - tw / 2, ty = my + 3.5;
      if (side === 'above') ty = my - 5; else if (side === 'below') ty = my + 13; else if (side === 'left') { tx = mx - tw - 6; } else if (side === 'right') tx = mx + 6;
      g.fillStyle = '#0D0F12'; g.fillRect(tx - 2, ty - 9, tw + 4, 12);
      g.fillStyle = '#E0EEFD'; g.fillText(label, tx, ty);
    };
    const axleY = Y(0);
    g.strokeStyle = '#2C3139'; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(4, axleY); g.lineTo(W - 4, axleY); g.stroke(); g.setLineDash([]);
    g.font = '500 9px JetBrains Mono, monospace'; g.fillStyle = '#545B65'; g.fillText('axle', 4, axleY - 3);
    const S = []; for (let i = 0; i < c.sensorCount; i++) S.push(sim.sensorFL(i));
    const sf = S.map((p) => p[0]), sl = S.map((p) => p[1]);
    if (panelTab === 'body') {
      dim(W - 14, Y(f1), W - 14, Y(f0), `${Math.round(f1 - f0)}`, 'left');
      dim(X(l0), H - 10, X(l1), H - 10, `${Math.round(l1 - l0)} mm`, 'above');
    } else if (panelTab === 'sensors') {
      const fr = Math.max(...sf);
      dim(10, axleY, 10, Y(fr), `${Math.round(fr)}`, 'right');
      if (S.length > 1) dim(X(Math.min(...sl)), Y(fr) - 12, X(Math.max(...sl)), Y(fr) - 12, `span ${Math.round(Math.max(...sl) - Math.min(...sl))} mm`, 'above');
    } else if (panelTab === 'wheels') {
      const y = axleY + c.wheelD / 2 * s + 12;
      dim(X(-c.wheelBase / 2), y, X(c.wheelBase / 2), y, `gap ${c.wheelBase} mm`, 'below');
      dim(X(c.wheelBase / 2) + 14, Y(c.wheelD / 2), X(c.wheelBase / 2) + 14, Y(-c.wheelD / 2), `Ø${c.wheelD}`, 'right');
    } else {
      g.font = '600 9px JetBrains Mono, monospace'; g.fillStyle = '#8A919B';
      if (S.length) { g.fillText('S0', X(S[0][1]) - 16, Y(S[0][0]) - 6); const L = S[S.length - 1]; g.fillText(`S${S.length - 1}`, X(L[1]) + 4, Y(L[0]) - 6); }
    }
  }

  // ---- my default robot: the whole robot setup the simulator opens with ----
  function saveMyDefault() {
    const label = isCustom() ? (def().name || 'Custom robot') : (sim.model ? sim.model.name : 'robot');
    const cfg = clone(sim.cfg);
    const snap = { label, at: Date.now(), cfg, def: clone(def()), picCfg: clone(picCfg) };
    LS.set('myDefault', snap);
    buildSettings();
    sysLog(`Default robot saved: ${label}. The simulator now opens with it.`, 'ok');
  }
  // Built-in default robot for this site (js/site_default.js), used when the visitor has not saved their own.
  function siteDefault() {
    const S = LFR.SITE_DEFAULT; if (!S) return null;
    const tmp = new LFR.Sim(); Object.assign(tmp.cfg, { model: 'rnest16', axleFromRear: S.cfg.axleFromRear }); tmp.applyCfg();
    return { label: S.label, at: 0, cfg: clone(S.cfg), def: Object.assign(R.fromRnest(tmp), clone(S.def)), picCfg: null };
  }
  function loadMyDefault(announce, given) {
    const snap = given || LS.get('myDefault', null);
    if (!snap || !snap.cfg) return false;
    stopRun();
    sim.cfg = Object.assign(clone(LFR.DEFAULT_CFG), clone(snap.cfg));
    sim.cfg.pins = Object.assign({}, LFR.DEFAULT_CFG.pins, snap.cfg.pins || {});
    if (R.validDef(snap.def)) sim.customDef = clone(snap.def);
    if (snap.picCfg) { picCfg = Object.assign(picCfg, snap.picCfg); LS.set('picCfg', picCfg); }
    LS.set('customRobot', sim.customDef);
    saveCfg(); buildSettings(); dview.fitted = false;
    if (announce) sysLog(`Loaded your default robot: ${snap.label}`, 'ok');
    return true;
  }

  // Custom robot: pick the wiring preset that the code in the editor is written for.
  function matchWiringToCode(rebuild) {
    if (!isCustom() || lang !== 'arduino') return false;
    const code = editor.value.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    const wantsRnest = /\b(PA4|PB1[2-5]|PA6|PB0)\b/.test(code);
    const wantsArduino = !wantsRnest && /\b(ENA|IN1|analogRead\s*\(\s*A[0-7])\b/.test(code);
    const D = def(), P = sim.cfg.pins;
    const isRn = D.bus.type === 'mux' && D.bus.SIG === 'PA4' && P.IN1 === 'PA6';
    const isAr = D.bus.type === 'direct' && P.IN1 === '7' && P.ENA === '5';
    if (wantsRnest && !isRn) { applyWiringPreset('rnest'); sysLog('Custom robot wiring set to the rNest board to match your code.', 'sys'); return true; }
    if (wantsArduino && !isAr) { applyWiringPreset('arduino'); sysLog('Custom robot wiring set to Arduino + L298N to match your code.', 'sys'); return true; }
    return false;
  }

  function applyWiringPreset(id) {
    const D = def();
    if (id === 'rnest') {
      D.bus = { type: 'mux', S: ['PB12', 'PB13', 'PB14', 'PB15'], SIG: 'PA4' };
      sim.cfg.pins = { ENA: '', IN1: 'PA6', IN2: 'PA7', ENB: '', IN3: 'PB0', IN4: 'PB1' };
    } else {
      D.bus = { type: 'direct', S: ['8', '9', '10', '11'], SIG: 'A0' };
      sim.cfg.pins = { ENA: '5', IN1: '7', IN2: '8', ENB: '6', IN3: '9', IN4: '10' };
      if (D.layout.count > 8) onDefChange('layout.count', 8);
    }
    saveDef(); buildSettings();
    sysLog(id === 'rnest' ? 'Wiring: rNest board (mux PB12–PB15 / PA4, TB6612 PA6 PA7 PB0 PB1)' : 'Wiring: Arduino + L298N (sensors A0–A7, motors 5 7 8 / 6 9 10)', 'ok');
  }

  function copyRnest() {
    if (!confirm('Replace the custom robot with a copy of the rNest LFR (PCB outline, 16 sensors, mux wiring)?')) return;
    const keepShift = sim.axleShift;
    const tmp = new LFR.Sim(); Object.assign(tmp.cfg, { model: 'rnest16', axleFromRear: sim.cfg.axleFromRear }); tmp.applyCfg();
    sim.customDef = R.fromRnest(tmp);
    const M = LFR.ROBOTS.rnest16;
    Object.assign(sim.cfg, { wheelBase: M.wheel.track, wheelD: M.wheel.d, maxSpeed: M.drive.maxSpeed, tau: M.drive.tau, deadband: M.drive.deadband, chMask: 0xFFFF });
    sim.cfg.pins = Object.assign({}, M.driver.pins);
    void keepShift;
    saveDef(); buildSettings(); dview.fitted = false;
    $('#designRead').textContent = 'Drag a sensor · grid 10 mm · front ↑';
    sysLog('Custom robot = copy of rNest LFR. Change any size, shape or position; drag sensors in Edit robot.', 'ok');
  }

  // ---------- robot designer (stage view) ----------
  let designing = false, mirror = true, hoverSensor = -1;
  function setDesign(on) {
    if (on && !isCustom()) {
      if (!confirm('The rNest model is fixed by the PCB files. Copy it into a Custom robot to edit every size and position?')) return;
      sim.cfg.model = 'custom';
      const tmp = new LFR.Sim(); Object.assign(tmp.cfg, { model: 'rnest16', axleFromRear: sim.cfg.axleFromRear }); tmp.applyCfg();
      sim.customDef = R.fromRnest(tmp);
      saveDef();
    }
    designing = on; dview.fitted = false;
    if (on) { stopRun(); if (editing) exitEdit(); setMove(false); }
    wrap.classList.toggle('designing', on);
    $('#designTools').hidden = !on;
    $('#mirrorBtn').classList.toggle('on', mirror);
    updateCursor(); buildSettings(); updateUI();
    if (!on) fitView();
  }

  // ---------- custom robot picture ----------
  let robotPic = LS.get('robotPic', null);          // data URL
  let robotPicImg = null;
  let picCfg = Object.assign({ len: 175, off: 52 }, LS.get('picCfg', {}));
  function makePicImg() {
    if (!robotPic) { robotPicImg = null; return; }
    const im = new Image();
    im.onload = () => { robotPicImg = im; };
    im.src = robotPic;
  }
  function loadPicture(f) {
    if (!f) return;
    if (f.size > 15 * 1024 * 1024) { sysLog('Picture too large (max 15 MB)', 'err'); return; }
    const url = URL.createObjectURL(f);
    const im = new Image();
    im.onload = () => {
      // shrink to max 900 px so it fits in browser storage
      const k = Math.min(1, 900 / Math.max(im.width, im.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(im.width * k)); c.height = Math.max(1, Math.round(im.height * k));
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      robotPic = c.toDataURL(f.type === 'image/jpeg' ? 'image/jpeg' : 'image/png', 0.9);
      if (robotPic.length > 700000) {   // big photo: WebP keeps transparency at a fraction of the size, leaving room for code and fields
        const webp = c.toDataURL('image/webp', 0.85);
        if (webp.startsWith('data:image/webp') && webp.length < robotPic.length) robotPic = webp;
      }
      try { localStorage.setItem('rnest.lfr.robotPic', JSON.stringify(robotPic)); }
      catch (_) { sysLog('Picture is used for this session only (too big to save in the browser)', 'warn'); }
      if (sim.model && !LS.get('picCfg', null)) picCfg = { len: 175, off: 52 };
      makePicImg(); buildSettings();
      sysLog(`Robot picture loaded: ${f.name} · ${c.width}×${c.height} px. Set its length in mm under Robot > More > Picture.`, 'ok');
    };
    im.onerror = () => { URL.revokeObjectURL(url); sysLog(`${f.name}: not an image`, 'err'); };
    im.src = url;
  }
  makePicImg();

  // ---------- sensor strip ----------
  const strip = $('#strip');
  function buildStrip() {
    const n = sim.cfg.sensorCount;
    if (strip.childElementCount === n) return;
    strip.classList.toggle('many', n > 8);
    strip.innerHTML = Array.from({ length: n }, (_, i) => `<div class="s"><i></i><b>S${i}</b></div>`).join('');
  }
  function paintStrip() {
    const kids = strip.children;
    for (let i = 0; i < kids.length; i++) {
      const v = sim.sensors[i];
      kids[i].classList.toggle('on', v > LFR.THRESH);
      kids[i].classList.toggle('off', !sim.chOn(i));
      kids[i].firstChild.style.height = `${Math.round(v / 1023 * 100)}%`;
    }
  }

  // ---------- stage / view ----------
  const stage = $('#stage'), sctx = stage.getContext('2d');
  const wrap = $('#stageWrap');
  const view = { s: 0.3, x: 0, y: 0 };
  let dpr = 1;

  function sizeStage() {
    dpr = window.devicePixelRatio || 1;
    const w = wrap.clientWidth, h = wrap.clientHeight;
    stage.width = Math.max(1, Math.round(w * dpr)); stage.height = Math.max(1, Math.round(h * dpr));
  }
  function fitView() {
    const ft = $('#fieldTools');
    const W = wrap.clientWidth, H = wrap.clientHeight, pad = 20;
    const padT = editing && !ft.hidden ? ft.offsetHeight + 24 : 56;
    view.s = Math.max(0.02, Math.min((W - 2 * pad) / field.w, (H - padT - pad) / field.h));
    view.x = (W - field.w * view.s) / 2;
    view.y = padT + (H - padT - pad - field.h * view.s) / 2;
    if (follow) setFollow(false);
  }
  const toWorld = (px, py) => [(px - view.x) / view.s, (py - view.y) / view.s];
  new ResizeObserver(() => { sizeStage(); if (field && !follow) fitView(); dview.fitted = false; }).observe(wrap);

  function setFollow(on) {
    follow = on;
    $('#followBtn').classList.toggle('on', on);
    if (on) { const W = wrap.clientWidth; view.s = Math.max(view.s, Math.min(1.4, (W / 700))); }
  }
  $('#followBtn').addEventListener('click', () => setFollow(!follow));
  $('#fitBtn').addEventListener('click', fitView);
  $('#moveBtn').addEventListener('click', () => setMove(!moving));
  function setMove(on) {
    moving = on && !editing;
    $('#moveBtn').classList.toggle('on', moving);
    updateCursor();
  }
  function updateCursor() {
    stage.className = designing ? '' : (editing || moving) ? 'tool-draw' : 'tool-pan';
  }

  // ---------- drawing ----------
  function roundRect(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  }

  function poly(g, pts) {
    g.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
    g.closePath();
  }
  // PCB outlines are stored as [forward, right]; canvas local frame is x = forward, y = right.
  function drawBoard(g, b, fill, stroke) {
    g.beginPath(); poly(g, b.outline); for (const hl of b.holes || []) poly(g, hl);
    g.fillStyle = fill; g.fill('evenodd');
    g.strokeStyle = stroke; g.lineWidth = 1; g.stroke();
  }
  function moduleRect(g, m, fill, stroke) {
    if (!m) return;
    g.fillStyle = fill; g.strokeStyle = stroke; g.lineWidth = 0.8;
    roundRect(g, m.f - m.len / 2, m.l - m.wid / 2, m.len, m.wid, 1.5); g.fill(); g.stroke();
  }
  function drawSensors(g, ghost) {
    const n = sim.cfg.sensorCount;
    for (let i = 0; i < n; i++) {
      const [f, l] = sim.sensorFL(i);
      const on = !ghost && !designing && !noLit && sim.sensors[i] > LFR.THRESH;
      if (!sim.chOn(i)) { g.strokeStyle = '#5A626D'; g.lineWidth = 1; g.beginPath(); g.arc(f, l, 3.2, 0, Math.PI * 2); g.stroke(); continue; }
      g.fillStyle = on ? '#FF453A' : '#E4E6E9';
      g.beginPath(); g.arc(f, l, 3.4, 0, Math.PI * 2); g.fill();
    }
  }
  // solid colour mixed toward white (k > 0) or black (k < 0)
  function shade(hex, k) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    const n = m ? parseInt(m[1], 16) : 0x121417;
    const t = k > 0 ? 255 : 0, a = Math.abs(k);
    const ch = (v) => Math.round(v + (t - v) * a).toString(16).padStart(2, '0');
    return '#' + ch(n >> 16) + ch((n >> 8) & 255) + ch(n & 255);
  }

  // Top view of both wheels: length = diameter (along f), width = tyre thickness (along l).
  function drawWheels(g, wb, d, w) {
    const c = sim.cfg, col = c.wheelColor || '#121417', tread = c.wheelTread || 'lines';
    w = c.wheelW || w;
    const light = shade(col, 0.22), edge = shade(col, 0.35);
    for (const s of [-1, 1]) {
      const x0 = -d / 2, y0 = s * wb / 2 - w / 2;
      g.save();
      roundRect(g, x0, y0, d, w, Math.min(3, w / 3)); g.fillStyle = col; g.fill();
      g.clip();
      g.fillStyle = light; g.strokeStyle = light;
      if (tread === 'lines') {
        for (let x = x0 + d / 16; x < x0 + d; x += d / 8) g.fillRect(x - 0.6, y0, 1.2, w);
      } else if (tread === 'blocks') {
        const bw = d / 10, bh = w / 3;
        for (let i = 0; i < 10; i++) for (let j = 0; j < 3; j++) if ((i + j) % 2 === 0) g.fillRect(x0 + i * bw + 0.5, y0 + j * bh + 0.5, bw - 1, bh - 1);
      } else if (tread === 'chevron') {
        g.lineWidth = 1.2;
        for (let x = x0 - w / 2; x < x0 + d + w / 2; x += d / 7) {
          g.beginPath(); g.moveTo(x, y0); g.lineTo(x + w / 2.5, y0 + w / 2); g.lineTo(x, y0 + w); g.stroke();
        }
      } else if (tread === 'knobby') {
        const r = Math.max(0.8, Math.min(w, d) / 12);
        for (let x = x0 + d / 12; x < x0 + d; x += d / 6) for (let y = y0 + w / 4; y < y0 + w; y += w / 2) {
          const off = (Math.round((x - x0) / (d / 6)) % 2) * (w / 4);
          g.beginPath(); g.arc(x, Math.min(y + off, y0 + w - r), r, 0, Math.PI * 2); g.fill();
        }
      }
      g.restore();
      roundRect(g, x0, y0, d, w, Math.min(3, w / 3)); g.strokeStyle = edge; g.lineWidth = 1; g.stroke();
    }
  }

  // Custom robot: wheels, body outline, sensor board (strip through the sensors, or copied PCB), caster, controller.
  function drawCustomBody(g, M, c) {
    drawWheels(g, c.wheelBase, c.wheelD, M.wheel.w);
    const pcbLook = M.sensorBoard && M.board.show;
    if (pcbLook) drawBoard(g, M.sensorBoard, '#7A1512', '#B8312B');
    else if (M.board.show && M.sensors.length) {
      const S = M.sensors, mid = S[Math.floor((S.length - 1) / 2)], b = M.body;
      const frontF = Math.max(...b.map((p) => p[0]));
      const path = () => {
        g.beginPath(); g.moveTo(S[0].f, S[0].l);
        for (const p of S) g.lineTo(p.f, p.l);
        g.moveTo(mid.f, (S[Math.floor((S.length - 1) / 2)].l + S[Math.ceil((S.length - 1) / 2)].l) / 2);
        g.lineTo(Math.min(mid.f, frontF - 4), 0);
      };
      g.lineCap = 'round'; g.lineJoin = 'round';
      path(); g.strokeStyle = '#1D4F8F'; g.lineWidth = M.board.width + 2; g.stroke();
      path(); g.strokeStyle = '#0E2A4F'; g.lineWidth = M.board.width; g.stroke();
    }
    g.beginPath(); poly(g, M.body);
    g.fillStyle = pcbLook ? '#8E1A16' : '#1B1F25'; g.fill();
    g.strokeStyle = pcbLook ? '#C2392F' : '#3A414B'; g.lineWidth = 1.4; g.stroke();
    // caster
    g.fillStyle = '#2C3139'; g.strokeStyle = '#545B65'; g.lineWidth = 1;
    g.beginPath(); g.arc(M.caster.f, 0, 6, 0, Math.PI * 2); g.fill(); g.stroke();
    // controller board + heading tick at the body centre
    const fs = M.body.map((p) => p[0]), cf = (Math.max(...fs) + Math.min(...fs)) / 2;
    g.fillStyle = '#0072FC'; roundRect(g, cf - 16, -12, 32, 24, 2.5); g.fill();
    g.fillStyle = '#0B0C0E'; g.fillRect(cf - 6, -5, 10, 10);
    g.fillStyle = '#E0EEFD';
    g.beginPath(); g.moveTo(cf + 26, 0); g.lineTo(cf + 18, -5); g.lineTo(cf + 18, 5); g.closePath(); g.fill();
  }

  // Robot designer: robot drawn front-up at a large scale on a 10 mm grid.
  const dview = { s: 2, x: 0, y: 0 };
  function fitDesign() {
    const M = sim.model, W = wrap.clientWidth, H = wrap.clientHeight;
    const pts = M.body.slice();
    M.sensors.forEach((p) => pts.push([p.f, p.l]));
    const hw = sim.cfg.wheelBase / 2 + 12, hd = sim.cfg.wheelD / 2;
    pts.push([hd, hw], [-hd, -hw], [M.caster.f, 0]);
    const fs = pts.map((p) => p[0]), ls = pts.map((p) => p[1]);
    const f0 = Math.min(...fs) - 20, f1 = Math.max(...fs) + 20, l0 = Math.min(...ls) - 20, l1 = Math.max(...ls) + 20;
    // keep the robot (and its sensor labels) below the designer toolbar
    const tb = $('#designTools');
    const top = tb && !tb.hidden && tb.offsetHeight ? tb.offsetTop + tb.offsetHeight + 28 : 120, bottom = 34;
    dview.s = Math.max(0.5, Math.min((W - 40) / (l1 - l0), (H - top - bottom) / (f1 - f0)));
    dview.x = W / 2 - ((l0 + l1) / 2) * dview.s;                       // screen x = l
    dview.y = top + (H - top - bottom) / 2 + ((f0 + f1) / 2) * dview.s; // screen y = -f
  }
  const dToRobot = (px, py) => [(dview.y - py) / dview.s, (px - dview.x) / dview.s];   // -> [f, l]

  function drawDesign() {
    const W = wrap.clientWidth, H = wrap.clientHeight, g = sctx, s = dview.s;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#0D0F12'; g.fillRect(0, 0, W, H);
    // grid
    const step = s >= 1.2 ? 10 : 20;
    const [fTop] = dToRobot(0, 0), [fBot] = dToRobot(0, H), [, lL] = dToRobot(0, 0), [, lR] = dToRobot(W, 0);
    g.lineWidth = 1;
    for (let l = Math.ceil(lL / step) * step; l <= lR; l += step) {
      g.fillStyle = l === 0 ? '#2C3139' : (l % 50 === 0 ? '#1F2329' : '#15181C');
      g.fillRect(Math.round(dview.x + l * s), 0, 1, H);
    }
    for (let f = Math.ceil(fBot / step) * step; f <= fTop; f += step) {
      g.fillStyle = f === 0 ? '#2C3139' : (f % 50 === 0 ? '#1F2329' : '#15181C');
      g.fillRect(0, Math.round(dview.y - f * s), W, 1);
    }
    g.font = '500 10px JetBrains Mono, monospace'; g.fillStyle = '#545B65';
    g.fillText('axle  f = 0', 10, dview.y - 4);
    for (let f = 50; f <= fTop; f += 50) g.fillText(`${f}`, 10, dview.y - f * s - 3);
    for (let f = -50; f >= fBot; f -= 50) g.fillText(`${f}`, 10, dview.y - f * s - 3);

    // robot, front up: rotate the robot frame so +f points up
    g.save();
    g.translate(dview.x, dview.y); g.scale(s, s); g.rotate(-Math.PI / 2);
    const keepPic = robotPicImg;
    drawRobot(g, { x: 0, y: 0, a: 0 }, sim.cfg, false);
    void keepPic;
    g.restore();

    // sensor labels + hover
    const n = sim.cfg.sensorCount;
    g.textAlign = 'center';
    for (let i = 0; i < n; i++) {
      const [f, l] = sim.sensorFL(i), x = dview.x + l * s, y = dview.y - f * s;
      if (i === hoverSensor || (dragS && dragS.i === i)) { g.strokeStyle = '#0072FC'; g.lineWidth = 2; g.beginPath(); g.arc(x, y, 9, 0, Math.PI * 2); g.stroke(); }
      if (s >= 1.4 || n <= 8) { g.fillStyle = '#8A919B'; g.fillText(`S${i}`, x, y - 11); }
    }
    g.textAlign = 'left';
    // dimensions
    const M = sim.model, fs = M.body.map((p) => p[0]), ls = M.body.map((p) => p[1]);
    const sf = M.sensors.map((p) => p.f), sl = M.sensors.map((p) => p.l);
    g.fillStyle = '#545B65';
    g.fillText(`body ${Math.round(Math.max(...fs) - Math.min(...fs))} × ${Math.round(Math.max(...ls) - Math.min(...ls))} mm · sensors span ${Math.round(Math.max(...sl) - Math.min(...sl))} mm, ${Math.round(Math.min(...sf))}…${Math.round(Math.max(...sf))} mm ahead of the axle · track ${sim.cfg.wheelBase} mm`, 12, H - 12);
  }

  let dragS = null;
  function sensorAt(px, py) {
    let best = -1, bd = 12;
    for (let i = 0; i < sim.cfg.sensorCount; i++) {
      const [f, l] = sim.sensorFL(i), d = Math.hypot(dview.x + l * dview.s - px, dview.y - f * dview.s - py);
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }
  function designDown(e) {
    const i = sensorAt(e.offsetX, e.offsetY);
    if (i < 0) return false;
    const D = def();
    if (D.layout.type !== 'custom') { D.sensors = R.sensorsOf(D).map((p) => ({ ...p })); D.layout.type = 'custom'; buildSettings(); }
    dragS = { i };
    return true;
  }
  function designMove(e) {
    if (!dragS) {
      const i = sensorAt(e.offsetX, e.offsetY);
      if (i !== hoverSensor) { hoverSensor = i; stage.style.cursor = i >= 0 ? 'grab' : ''; }
      if (i >= 0) { const [f, l] = sim.sensorFL(i); $('#designRead').textContent = `S${i}   f ${f.toFixed(1)}   l ${l.toFixed(1)} mm`; }
      return;
    }
    const D = def(), n = D.sensors.length, i = dragS.i;
    let [f, l] = dToRobot(e.offsetX, e.offsetY);
    const q = e.shiftKey ? 5 : 0.5;
    f = Math.round(f / q) * q; l = Math.round(l / q) * q;
    D.sensors[i] = { f, l };
    D.sensorsAll = null;   // a hand-placed set becomes the new full array
    const j = n - 1 - i;
    if (mirror && j !== i) D.sensors[j] = { f, l: -l };
    if (mirror && j === i) D.sensors[i].l = 0;
    sim.applyCfg(); sim.readSensors(); drawMini();
    $('#designRead').textContent = `S${i}   f ${f.toFixed(1)}   l ${l.toFixed(1)} mm${mirror && j !== i ? `   (S${j} mirrored)` : ''}`;
  }
  function designUp() { if (dragS) { dragS = null; saveDef(); } }
  $('#mirrorBtn').addEventListener('click', () => { mirror = !mirror; $('#mirrorBtn').classList.toggle('on', mirror); });
  $('#designDone').addEventListener('click', () => setDesign(false));

  function drawRobot(g, r, c, ghost) {
    const M = sim.model;
    if (robotPicImg || M) {
      g.save();
      g.translate(r.x, r.y); g.rotate(r.a);
      if (ghost) g.globalAlpha = 0.45;
      if (robotPicImg) {
        // picture: front of the robot = top of the image
        const im = robotPicImg, len = picCfg.len, wid = len * im.width / im.height;
        g.save(); g.rotate(Math.PI / 2);
        g.drawImage(im, -wid / 2, -picCfg.off - len / 2, wid, len);
        g.restore();
      } else if (M.custom) {
        drawCustomBody(g, M, c);
      } else {
        drawWheels(g, c.wheelBase, c.wheelD, M.wheel.w);   // under the boards; they show behind the PCB
        g.save(); g.translate(sim.axleShift, 0);        // PCB frame -> axle frame
        drawBoard(g, M.sensorBoard, '#7A1512', '#B8312B');
        drawBoard(g, M.carrier, '#8E1A16', '#C2392F');
        const C = M.carrier;
        moduleRect(g, C.tb6612, '#123A2A', '#1F6B4A');
        moduleRect(g, C.blackpill, '#0B1C3F', '#2A4E8F');
        if (C.blackpill) { g.fillStyle = '#0B0C0E'; g.fillRect(C.blackpill.f - 3.5, C.blackpill.l - 3.5, 7, 7); }
        moduleRect(g, C.oled, '#0B0C0E', '#2C3139');
        if (C.oled) { g.fillStyle = '#0D2238'; g.fillRect(C.oled.f - 8, C.oled.l - 12, 16, 24); }
        g.fillStyle = '#E0EEFD';
        g.beginPath(); g.moveTo(40, 0); g.lineTo(31, -5); g.lineTo(31, 5); g.closePath(); g.fill();
        g.restore();
        g.strokeStyle = '#0072FC'; g.lineWidth = 1; g.setLineDash([3, 3]);
        g.beginPath(); g.moveTo(0, -c.wheelBase / 2 - 10); g.lineTo(0, c.wheelBase / 2 + 10); g.stroke(); g.setLineDash([]);
      }
      drawSensors(g, ghost);
      g.restore();
      return;
    }
    const n = c.sensorCount, span = (n - 1) * c.sensorSpacing, wb = c.wheelBase;
    const back = -62, front = Math.max(c.sensorOffset - 6, 60), halfW = wb / 2 - 13;
    g.save();
    g.translate(r.x, r.y); g.rotate(r.a);
    if (ghost) g.globalAlpha = 0.45;
    // chassis
    g.fillStyle = '#1B1F25'; g.strokeStyle = '#3A414B'; g.lineWidth = 1.6;
    roundRect(g, back, -halfW, front - back, halfW * 2, 12); g.fill(); g.stroke();
    // sensor arm + PCB
    g.fillStyle = '#0E2A4F'; g.strokeStyle = '#1D4F8F'; g.lineWidth = 1.2;
    roundRect(g, c.sensorOffset - 8, -span / 2 - 9, 16, span + 18, 3); g.fill(); g.stroke();
    if (c.sensorOffset - 8 > front) { g.fillStyle = '#1B1F25'; g.fillRect(front - 2, -6, c.sensorOffset - 8 - front + 4, 12); }
    // wheels
    g.fillStyle = '#08090B'; g.strokeStyle = '#2C3139'; g.lineWidth = 1;
    const wd = c.wheelD || 54;
    roundRect(g, -wd / 2, -wb / 2 - 10, wd, 20, 4); g.fill(); g.stroke();
    roundRect(g, -wd / 2, wb / 2 - 10, wd, 20, 4); g.fill(); g.stroke();
    // caster
    g.fillStyle = '#2C3139'; g.beginPath(); g.arc(back + 16, 0, 7, 0, Math.PI * 2); g.fill();
    // controller board
    g.fillStyle = '#0072FC'; roundRect(g, -40, -18, 46, 36, 3); g.fill();
    g.fillStyle = '#0B0C0E'; g.fillRect(-24, -7, 14, 14);
    // heading tick
    g.fillStyle = '#E0EEFD';
    g.beginPath(); g.moveTo(front - 4, 0); g.lineTo(front - 16, -7); g.lineTo(front - 16, 7); g.closePath(); g.fill();
    // sensors
    for (let i = 0; i < n; i++) {
      const l = (i - (n - 1) / 2) * c.sensorSpacing;
      const on = !ghost && sim.sensors[i] > LFR.THRESH;
      g.beginPath(); g.arc(c.sensorOffset, l, 3.6, 0, Math.PI * 2);
      if (!sim.chOn(i)) { g.strokeStyle = '#5A626D'; g.lineWidth = 1; g.stroke(); continue; }
      g.fillStyle = on ? '#FF453A' : '#5A626D'; g.fill();
    }
    g.restore();
  }

  function drawStage() {
    if (designing) { if (!dview.fitted) { fitDesign(); dview.fitted = true; } drawDesign(); return; }
    dview.fitted = false;
    const W = wrap.clientWidth, H = wrap.clientHeight, g = sctx;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#0B0C0E'; g.fillRect(0, 0, W, H);
    if (!field) return;
    if (follow) { view.x = W / 2 - sim.r.x * view.s; view.y = H / 2 - sim.r.y * view.s; }
    g.save();
    g.translate(view.x, view.y); g.scale(view.s, view.s);
    g.imageSmoothingEnabled = true;
    g.drawImage(sim.mat, 0, 0);
    g.strokeStyle = '#2C3139'; g.lineWidth = 1 / view.s; g.strokeRect(0, 0, field.w, field.h);

    const px = 1 / view.s;
    // finish gate
    const fin = field.finish;
    if (fin) {
      g.strokeStyle = '#F85149'; g.lineWidth = Math.max(5, 3 * px); g.lineCap = 'butt';
      g.beginPath(); g.moveTo(fin.x1, fin.y1); g.lineTo(fin.x2, fin.y2); g.stroke();
      g.fillStyle = '#F85149'; g.font = `600 ${11 * px}px JetBrains Mono, monospace`;
      g.fillText('FINISH', fin.x2 + 6 * px, fin.y2 + 4 * px);
    }
    // start marker
    const st = startOverride || field.start;
    if (editing || moving || sim.status === 'idle') {
      g.save(); g.translate(st.x, st.y); g.rotate(st.a);
      g.strokeStyle = '#0072FC'; g.lineWidth = 2 * px;
      g.beginPath(); g.moveTo(-40, -32); g.lineTo(-40, 32); g.stroke();
      g.beginPath(); g.moveTo(-40, 0); g.lineTo(-8, 0); g.moveTo(-18, -8); g.lineTo(-8, 0); g.lineTo(-18, 8); g.stroke();
      g.restore();
    }
    // trail
    const tr = sim.trail;
    if (tr.length > 1) {
      g.strokeStyle = '#0072FC'; g.lineWidth = 2 * px; g.lineJoin = 'round'; g.lineCap = 'round';
      g.beginPath(); g.moveTo(tr[0][0], tr[0][1]);
      for (let i = 1; i < tr.length; i++) g.lineTo(tr[i][0], tr[i][1]);
      g.lineTo(sim.r.x, sim.r.y);
      g.stroke();
    }
    if (!editing) drawRobot(g, sim.r, sim.cfg, false);
    drawEditPreview(g, px);
    g.restore();

    $('#stageMeta').textContent = `${field.name} · ${field.w} × ${field.h} mm · ${Math.round(view.s * 1000) / 10} px/m${field.desc ? ' · ' + field.desc : ''}`;
  }

  // ---------- field editor ----------
  let drag = null;
  function enterEdit() {
    stopRun(); setMove(false);
    if (field.id !== 'custom') {
      const ok = !custom.strokes.length || confirm(`Copy "${field.name}" into your Custom field and edit it?\n\nOK = copy (replaces the current Custom field)\nCancel = edit the existing Custom field`);
      if (ok) { custom = clone(field); custom.id = 'custom'; custom.name = 'Custom'; custom.desc = `Edited from ${field.name}`; saveCustom(); }
      selectField('custom');
    }
    editing = true; undo = [];
    $('#fieldTools').hidden = false; wrap.classList.add('editing');
    $('#editFieldBtn').classList.add('on');
    setTool(tool); updateCursor(); updateUI(); fitView();
    sysLog('Field editor: draw with Pen/Line, set Start and Finish. Changes save automatically.', 'sys');
  }
  function exitEdit() {
    editing = false; drag = null;
    $('#fieldTools').hidden = true; wrap.classList.remove('editing');
    $('#editFieldBtn').classList.remove('on');
    updateCursor(); updateUI(); fitView();
  }
  $('#editFieldBtn').addEventListener('click', () => (editing ? exitEdit() : enterEdit()));
  $('#doneBtn').addEventListener('click', exitEdit);
  function setTool(t) { tool = t; $$('#toolSeg button').forEach((b) => b.classList.toggle('on', b.dataset.tool === t)); }
  $$('#toolSeg button').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
  $('#widthSelect').addEventListener('change', (e) => { lineW = Number(e.target.value); });
  function pushUndo() { undo.push(JSON.stringify(custom)); if (undo.length > 60) undo.shift(); }
  function doUndo() { if (!undo.length) return; custom = JSON.parse(undo.pop()); field = custom; rebuildCustom(); }
  $('#undoBtn').addEventListener('click', doUndo);
  $('#clearBtn').addEventListener('click', () => {
    if (!custom.strokes.length || confirm('Remove every line from the Custom field?')) { pushUndo(); custom.strokes = []; custom.finish = null; rebuildCustom(); }
  });
  $('#exportBtn').addEventListener('click', () => download('rnest-field.json', JSON.stringify(custom), 'application/json'));
  $('#importBtn').addEventListener('click', () => $('#fieldInput').click());
  $('#fieldInput').addEventListener('change', (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    f.text().then((t) => {
      try {
        const d = JSON.parse(t);
        if (!Array.isArray(d.strokes) || !d.start || !(d.w > 0 && d.w <= 6000) || !(d.h > 0 && d.h <= 6000)) throw new Error('not a field file');
        pushUndo();
        custom = Object.assign(LFR.blankField(), d, { id: 'custom', name: 'Custom' });
        field = custom; rebuildCustom(); fitView();
        sysLog(`Imported field ${f.name}`, 'ok');
      } catch (err) { sysLog(`Import failed: ${err.message}`, 'err'); }
    });
  });

  function chaikin(pts, it = 2) {
    let p = pts;
    for (let k = 0; k < it; k++) {
      const o = [p[0]];
      for (let i = 0; i < p.length - 1; i++) {
        const [ax, ay] = p[i], [bx, by] = p[i + 1];
        o.push([ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25], [ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75]);
      }
      o.push(p[p.length - 1]);
      p = o;
    }
    return p.map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]);
  }
  function snapPoint(x, y) {
    const lim = 14 / view.s;
    let best = null, bd = lim;
    for (const s of custom.strokes) for (const p of [s.pts[0], s.pts[s.pts.length - 1]]) {
      const d = Math.hypot(p[0] - x, p[1] - y);
      if (d < bd) { bd = d; best = p; }
    }
    return best ? [best[0], best[1]] : [x, y];
  }
  function distSeg(px, py, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
    let t = L ? ((px - a[0]) * dx + (py - a[1]) * dy) / L : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - a[0] - t * dx, py - a[1] - t * dy);
  }
  function eraseAt(x, y) {
    const before = custom.strokes.length;
    custom.strokes = custom.strokes.filter((s) => {
      const lim = (s.w || 20) / 2 + 8 / view.s;
      for (let i = 1; i < s.pts.length; i++) if (distSeg(x, y, s.pts[i - 1], s.pts[i]) < lim) return false;
      return true;
    });
    if (custom.strokes.length !== before) rebuildCustom();
  }

  function drawEditPreview(g, px) {
    if (!drag) return;
    g.strokeStyle = '#0072FC'; g.lineCap = 'round'; g.lineJoin = 'round';
    if (drag.kind === 'pen' && drag.pts.length > 1) {
      g.lineWidth = lineW; g.beginPath(); g.moveTo(drag.pts[0][0], drag.pts[0][1]);
      for (const p of drag.pts) g.lineTo(p[0], p[1]);
      g.stroke();
    } else if (drag.kind === 'line' && drag.b) {
      g.lineWidth = lineW; g.beginPath(); g.moveTo(drag.a[0], drag.a[1]); g.lineTo(drag.b[0], drag.b[1]); g.stroke();
      g.fillStyle = '#E4E6E9'; g.font = `500 ${11 * px}px JetBrains Mono, monospace`;
      g.fillText(`${Math.round(Math.hypot(drag.b[0] - drag.a[0], drag.b[1] - drag.a[1]))} mm`, drag.b[0] + 10 * px, drag.b[1] - 10 * px);
    } else if (drag.kind === 'finish' && drag.b) {
      g.strokeStyle = '#F85149'; g.lineWidth = 3 * px;
      g.beginPath(); g.moveTo(drag.a[0], drag.a[1]); g.lineTo(drag.b[0], drag.b[1]); g.stroke();
    } else if (drag.kind === 'start' || drag.kind === 'move') {
      const r = { x: drag.a[0], y: drag.a[1], a: drag.ang };
      drawRobot(g, r, sim.cfg, true);
    }
  }

  stage.addEventListener('pointerdown', (e) => {
    stage.setPointerCapture(e.pointerId);
    if (designing) {
      if (e.button === 0 && designDown(e)) return;
      drag = { kind: 'dpan', sx: e.clientX, sy: e.clientY, vx: dview.x, vy: dview.y };
      return;
    }
    const [x, y] = toWorld(e.offsetX, e.offsetY);
    if (e.button === 0 && editing) {
      if (tool === 'pen') drag = { kind: 'pen', pts: [snapPoint(x, y)] };
      else if (tool === 'line') { const a = snapPoint(x, y); drag = { kind: 'line', a, b: null }; }
      else if (tool === 'erase') { pushUndo(); drag = { kind: 'erase' }; eraseAt(x, y); }
      else if (tool === 'start') drag = { kind: 'start', a: [x, y], ang: custom.start.a };
      else if (tool === 'finish') drag = { kind: 'finish', a: [x, y], b: null };
      return;
    }
    if (e.button === 0 && moving && (sim.status === 'idle' || sim.status === 'paused' || sim.result || sim.status === 'error')) {
      drag = { kind: 'move', a: [x, y], ang: (startOverride || field.start).a };
      return;
    }
    drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y };
    stage.classList.add('dragging');
    if (follow) setFollow(false);
  });
  stage.addEventListener('pointermove', (e) => {
    if (designing) {
      if (drag && drag.kind === 'dpan') { dview.x = drag.vx + e.clientX - drag.sx; dview.y = drag.vy + e.clientY - drag.sy; return; }
      designMove(e); return;
    }
    if (!drag) return;
    const [x, y] = toWorld(e.offsetX, e.offsetY);
    if (drag.kind === 'pan') { view.x = drag.vx + e.clientX - drag.sx; view.y = drag.vy + e.clientY - drag.sy; }
    else if (drag.kind === 'pen') { const l = drag.pts[drag.pts.length - 1]; if (Math.hypot(l[0] - x, l[1] - y) > 6) drag.pts.push([x, y]); }
    else if (drag.kind === 'line' || drag.kind === 'finish') {
      let b = drag.kind === 'line' ? snapPoint(x, y) : [x, y];
      if (e.shiftKey) {
        const ang = Math.atan2(y - drag.a[1], x - drag.a[0]), L = Math.hypot(x - drag.a[0], y - drag.a[1]);
        const q = Math.round(ang / (Math.PI / 12)) * (Math.PI / 12);
        b = [drag.a[0] + Math.cos(q) * L, drag.a[1] + Math.sin(q) * L];
      }
      drag.b = b;
    } else if (drag.kind === 'erase') eraseAt(x, y);
    else if (drag.kind === 'start' || drag.kind === 'move') {
      if (Math.hypot(x - drag.a[0], y - drag.a[1]) > 12 / view.s) drag.ang = Math.atan2(y - drag.a[1], x - drag.a[0]);
    }
  });
  const endDrag = () => {
    if (designing) { designUp(); drag = null; return; }
    if (!drag) return;
    const d = drag; drag = null;
    stage.classList.remove('dragging');
    if (d.kind === 'pen' && d.pts.length > 1) {
      pushUndo();
      const end = snapPoint(...d.pts[d.pts.length - 1]);
      d.pts[d.pts.length - 1] = end;
      custom.strokes.push({ w: lineW, pts: chaikin(d.pts) });
      rebuildCustom();
    } else if (d.kind === 'line' && d.b && Math.hypot(d.b[0] - d.a[0], d.b[1] - d.a[1]) > 10) {
      pushUndo();
      custom.strokes.push({ w: lineW, pts: [d.a.map((v) => Math.round(v)), d.b.map((v) => Math.round(v))] });
      rebuildCustom();
    } else if (d.kind === 'finish' && d.b && Math.hypot(d.b[0] - d.a[0], d.b[1] - d.a[1]) > 20) {
      pushUndo();
      custom.finish = { x1: Math.round(d.a[0]), y1: Math.round(d.a[1]), x2: Math.round(d.b[0]), y2: Math.round(d.b[1]) };
      rebuildCustom();
    } else if (d.kind === 'start') {
      pushUndo();
      custom.start = { x: Math.round(d.a[0]), y: Math.round(d.a[1]), a: d.ang };
      rebuildCustom();
    } else if (d.kind === 'move') {
      startOverride = { x: d.a[0], y: d.a[1], a: d.ang };
      resetRobot();
      sysLog(`Robot placed at ${Math.round(d.a[0])}, ${Math.round(d.a[1])} mm · heading ${Math.round(d.ang * 180 / Math.PI)}°  (Fit/field change restores the field start)`, 'sys');
    }
  };
  stage.addEventListener('pointerup', endDrag);
  stage.addEventListener('pointercancel', endDrag);
  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    const k = Math.exp(-e.deltaY * 0.0015);
    if (designing) {
      const [f, l] = dToRobot(e.offsetX, e.offsetY);
      dview.s = Math.max(0.3, Math.min(12, dview.s * k));
      dview.x = e.offsetX - l * dview.s; dview.y = e.offsetY + f * dview.s;
      return;
    }
    const s = Math.max(0.03, Math.min(4, view.s * k));
    const [wx, wy] = toWorld(e.offsetX, e.offsetY);
    view.s = s;
    if (!follow) { view.x = e.offsetX - wx * s; view.y = e.offsetY - wy * s; }
  }, { passive: false });

  // ---------- telemetry ----------
  const tele = $('#telemetry'), tctx = tele.getContext('2d');
  function sizeTelemetry() {
    const p = tele.parentElement;
    tele.width = Math.max(1, Math.round(p.clientWidth * dpr)); tele.height = Math.max(1, Math.round(p.clientHeight * dpr));
  }
  new ResizeObserver(() => { if (dockTab === 'telemetry') sizeTelemetry(); }).observe(tele.parentElement);

  function drawTelemetry() {
    if (dockTab !== 'telemetry') return;
    const g = tctx, W = tele.width / dpr, H = tele.height / dpr;
    if (W < 10) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#0D0F12'; g.fillRect(0, 0, W, H);
    g.font = '500 10px JetBrains Mono, monospace';
    const n = sim.cfg.sensorCount;
    const left = 14, top = 14, bh = H - 46;
    // sensor bars
    const bw = Math.min(26, Math.max(12, (Math.min(260, W * 0.3)) / n - 4));
    for (let i = 0; i < n; i++) {
      const v = sim.sensors[i], x = left + i * (bw + 4), h = Math.round(v / 1023 * bh);
      g.fillStyle = '#171A1E'; g.fillRect(x, top, bw, bh);
      g.fillStyle = v > LFR.THRESH ? '#F85149' : '#3A414B'; g.fillRect(x, top + bh - h, bw, h);
      g.fillStyle = '#8A919B'; g.textAlign = 'center';
      g.fillText(`S${i}`, x + bw / 2, top + bh + 12);
      g.fillStyle = '#545B65'; g.fillText(String(v | 0), x + bw / 2, top + bh + 24);
    }
    g.textAlign = 'left';
    // threshold line
    const ty = top + bh - Math.round(LFR.THRESH / 1023 * bh);
    g.fillStyle = '#545B65'; g.fillRect(left - 4, ty, n * (bw + 4) + 4, 1);

    // motors
    const mx = left + n * (bw + 4) + 18, mw = 70;
    const motor = (label, val, y) => {
      g.fillStyle = '#8A919B'; g.fillText(label, mx, y - 4);
      g.fillStyle = '#171A1E'; g.fillRect(mx, y, mw, 10);
      const half = mw / 2, w = Math.round(Math.abs(val) / 255 * half);
      g.fillStyle = val >= 0 ? '#3FB950' : '#D29922';
      g.fillRect(val >= 0 ? mx + half : mx + half - w, y, w, 10);
      g.fillStyle = '#545B65'; g.fillRect(mx + half, y - 2, 1, 14);
      g.fillStyle = '#E4E6E9'; g.fillText(String(Math.round(val)), mx + mw + 8, y + 9);
    };
    motor('LEFT PWM', sim.cmd[0], top + 14);
    motor('RIGHT PWM', sim.cmd[1], top + 50);
    g.fillStyle = '#8A919B'; g.fillText('WHEELS mm/s', mx, top + 92);
    g.fillStyle = '#E4E6E9'; g.fillText(`${Math.round(sim.r.vL)}  ${Math.round(sim.r.vR)}`, mx, top + 106);

    // chart
    const cx = mx + mw + 64, cw = W - cx - 14, ch = H - 28, cy = top;
    if (cw < 80) return;
    g.fillStyle = '#111316'; g.fillRect(cx, cy, cw, ch);
    g.fillStyle = '#1F2329'; g.fillRect(cx, cy + ch / 2, cw, 1);
    const span = 5000, t1 = sim.t, t0 = t1 - span;
    const X = (t) => cx + (t - t0) / span * cw;
    const plot = (idx, color, scale) => {
      g.strokeStyle = color; g.lineWidth = 1.4; g.beginPath();
      let pen = false;
      for (const h of sim.hist) {
        if (h[0] < t0) continue;
        const v = h[idx];
        if (v === null) { pen = false; continue; }
        const y = cy + ch / 2 - Math.max(-1, Math.min(1, v / scale)) * (ch / 2 - 4);
        if (!pen) { g.moveTo(X(h[0]), y); pen = true; } else g.lineTo(X(h[0]), y);
      }
      g.stroke();
    };
    plot(2, '#3FB950', 255);
    plot(3, '#D29922', 255);
    plot(1, '#1F84FF', 1);
    g.fillStyle = '#1F84FF'; g.fillText('line position', cx + 8, cy + 14);
    g.fillStyle = '#3FB950'; g.fillText('left PWM', cx + 110, cy + 14);
    g.fillStyle = '#D29922'; g.fillText('right PWM', cx + 190, cy + 14);
    g.fillStyle = '#545B65'; g.textAlign = 'right'; g.fillText('last 5 s', cx + cw - 8, cy + 14); g.textAlign = 'left';
  }

  // ---------- HUD / UI ----------
  function updateUI() {
    const st = sim.status;
    const pill = $('#statusPill');
    const label = { idle: 'IDLE', running: 'RUNNING', paused: 'PAUSED', finished: 'FINISHED', out: 'OFF FIELD', timeout: 'TIME UP', error: 'ERROR' }[st] || st.toUpperCase();
    pill.textContent = label; pill.className = 'pill ' + st;
    const running = st === 'running';
    $('#runLbl').textContent = running ? 'Pause' : st === 'paused' ? 'Resume' : 'Run';
    $('#runIco').innerHTML = running ? '<path d="M4 2.5h3v11H4zM9 2.5h3v11H9z"/>' : '<path d="M4 2.5v11l9-5.5z"/>';
    $('#runBtn').classList.toggle('warn', running);
    $('#runBtn').classList.toggle('primary', !running);
    const sb = $('#sbState');
    sb.textContent = st === 'error' ? `● Error${errorCount > 1 ? ` (${errorCount})` : ''}` : running ? '● Running' : st === 'paused' ? '● Paused' : '● Ready';
    sb.className = st === 'error' ? 'err-state' : '';
    markDirty();
  }
  function updateStatusbar() {
    const c = sim.cfg, p = c.pins, M = sim.model;
    let on = 0; for (let i = 0; i < c.sensorCount; i++) if (sim.chOn(i)) on++;
    $('#sbRobot').textContent = M
      ? `rNest LFR · ${on}/${c.sensorCount} ch · ${M.driver.type} · ${M.mcu}`
      : `${on}/${c.sensorCount} sensors · ${c.sensorSpacing} mm · L298N ENA ${p.ENA || '–'} ENB ${p.ENB || '–'}`;
  }
  function updateHud() {
    $('#hudTime').textContent = fmtTime(sim.t);
    const f = field;
    $('#hudLap').textContent = f && f.finish ? `${Math.min(sim.laps, Math.max(1, sim.cfg.laps | 0))}/${Math.max(1, sim.cfg.laps | 0)}` : '–';
    $('#hudLine').textContent = sim.steps ? `${sim.linePct().toFixed(1)}%` : '–';
    $('#hudSpeed').textContent = `${Math.round(Math.abs(sim.r.vL + sim.r.vR) / 2)} mm/s`;
  }

  // ---------- keyboard ----------
  document.addEventListener('keydown', (e) => {
    const inField = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement && document.activeElement.tagName);
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); if (sim.status !== 'idle') resetRobot(); run(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); LS.set('code', editor.value); sysLog('Saved in this browser', 'sys'); return; }
    if (inField) return;
    if (editing && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); doUndo(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === ' ') { e.preventDefault(); run(); }
    else if (k === 'r') resetRobot();
    else if (k === 'c') setFollow(!follow);
    else if (editing && { p: 1, l: 1, e: 1, s: 1, f: 1 }[k]) setTool({ p: 'pen', l: 'line', e: 'erase', s: 'start', f: 'finish' }[k]);
    else if (k === 'escape' && editing) exitEdit();
    else if (k === 'escape' && designing) setDesign(false);
  });

  // ---------- main loop ----------
  let lastT = performance.now(), acc = 0;
  function frame(now) {
    const dt = Math.min(100, now - lastT); lastT = now;
    if (sim.status === 'running') {
      acc += dt * speed;
      let n = Math.min(Math.floor(acc), 1200);
      acc -= Math.floor(acc);
      while (n-- > 0 && sim.status === 'running') sim.step();
    } else acc = 0;
    if (sim.status !== prevStatus) { onStatusChange(sim.status); prevStatus = sim.status; updateUI(); }
    flushLogs();
    drawStage();
    paintStrip();
    drawTelemetry();
    updateHud();
    requestAnimationFrame(frame);
  }

  // ---------- boot ----------
  buildSettings();
  buildStrip();
  setLang(lang, false);
  setFileName(fileName);
  setSpeed(speed);
  sizeStage();
  selectField(LS.get('field', 'oval'));
  updateStatusbar();
  renderLaps();
  if (LS.get('ver', 1) < 2) {            // first start with the rNest robot: load its example once
    LS.set('ver', 2);
    loadExample(LFR.EXAMPLES[0]);
  }
  if (LS.get('myDefault', null)) loadMyDefault(false);   // open with the user's own default robot
  else if (LS.get('ver', 1) < 4 && LFR.SITE_DEFAULT) loadMyDefault(false, siteDefault());   // first visit: the site's default robot
  LS.set('ver', 4);
  sysLog('rNest LFR Sim ready. Write or upload an Arduino sketch, then press Run (Ctrl+Enter).', 'sys');
  requestAnimationFrame(frame);

  window.__rnest = { sim, editor, run, resetRobot, selectField, loadPicture };
})(window.LFR);
