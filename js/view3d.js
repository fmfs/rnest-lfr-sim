(function () {
'use strict';
function boot3D() {
if (!window.THREE || !window.__rnest || !window.__rnest.sim) {
setTimeout(boot3D, 80);
return;
}
const sim = window.__rnest.sim;
const wrap = document.getElementById('stageWrap');
const stage2d = document.getElementById('stage');
const fitBtn = document.getElementById('fitBtn');
const followBtn = document.getElementById('followBtn');
if (!wrap || !stage2d || !fitBtn) return;
// 1. Add 3D toggle button next to Fit & keep HUD controls above 3D canvas
const btn3d = document.createElement('button');
btn3d.id = 'view3dBtn';
btn3d.className = 'btn sm';
btn3d.textContent = '3D';
btn3d.title = 'Toggle 3D Arena View';
fitBtn.parentNode.insertBefore(btn3d, fitBtn.nextSibling);
fitBtn.parentNode.style.zIndex = '5';
const strip = document.getElementById('strip');
if (strip) strip.style.zIndex = '5';
const meta = document.getElementById('stageMeta');
if (meta) meta.style.zIndex = '5';
// 2. Create 3D overlay canvas
const cv3d = document.createElement('canvas');
cv3d.id = 'stage3d';
Object.assign(cv3d.style, {
position: 'absolute',
inset: '0',
width: '100%',
height: '100%',
display: 'none',
zIndex: '2',
cursor: 'grab'
});
wrap.appendChild(cv3d);
let active3D = false;
let chaseMode = true;
// 3. Setup Three.js Scene, Camera, Renderer & Lights
const renderer = new THREE.WebGLRenderer({ canvas: cv3d, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b0c0e);
scene.fog = new THREE.Fog(0x0b0c0e, 1800, 5500);
const camera = new THREE.PerspectiveCamera(48, 1, 5, 10000);
const hemiLight = new THREE.HemisphereLight(0xffffff, 0x22262e, 0.85);
scene.add(hemiLight);
const dirLight = new THREE.DirectionalLight(0xffffff, 0.75);
dirLight.position.set(600, 1200, 800);
dirLight.castShadow = true;
dirLight.shadow.mapSize.width = 2048;
dirLight.shadow.mapSize.height = 2048;
dirLight.shadow.camera.near = 100;
dirLight.shadow.camera.far = 4000;
const dCam = 1500;
dirLight.shadow.camera.left = -dCam;
dirLight.shadow.camera.right = dCam;
dirLight.shadow.camera.top = dCam;
dirLight.shadow.camera.bottom = -dCam;
scene.add(dirLight);
// 4. Arena Floor & Finish Gate
let floorMesh = null;
let floorTex = null;
let finishMesh = null;
let lastFieldRef = null;
let lastMatW = 0, lastMatH = 0;
function rebuildFloor() {
if (!sim.mat || !sim.field) return;
if (floorMesh) {
scene.remove(floorMesh);
floorMesh.geometry.dispose();
if (floorTex) floorTex.dispose();
}
if (finishMesh) {
scene.remove(finishMesh);
finishMesh.geometry.dispose();
finishMesh = null;
}
const w = sim.field.w;
const h = sim.field.h;
floorTex = new THREE.CanvasTexture(sim.mat);
floorTex.anisotropy = 4;
const geo = new THREE.PlaneGeometry(w, h);
geo.rotateX(-Math.PI / 2);
const mat = new THREE.MeshStandardMaterial({
map: floorTex,
roughness: 0.85,
metalness: 0.05
});
floorMesh = new THREE.Mesh(geo, mat);
floorMesh.position.set(w / 2, 0, h / 2);
floorMesh.receiveShadow = true;
scene.add(floorMesh);
const fin = sim.field.finish;
if (fin) {
const dx = fin.x2 - fin.x1;
const dz = fin.y2 - fin.y1;
const len = Math.hypot(dx, dz);
if (len > 1) {
const fGeo = new THREE.BoxGeometry(len, 1.2, 6);
const fMat = new THREE.MeshStandardMaterial({ color: 0xf85149, roughness: 0.4 });
finishMesh = new THREE.Mesh(fGeo, fMat);
finishMesh.position.set((fin.x1 + fin.x2) / 2, 0.6, (fin.y1 + fin.y2) / 2);
finishMesh.rotation.y = -Math.atan2(dz, dx);
scene.add(finishMesh);
}
}
lastFieldRef = sim.field;
lastMatW = w;
lastMatH = h;
}
// Helper: Generate procedural 3D tire tread texture + bump map matching 2D tread styles
function shadeHex(hex, k) {
const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
const n = m ? parseInt(m[1], 16) : 0x121417;
const t = k > 0 ? 255 : 0;
const a = Math.abs(k);
const ch = (v) => Math.round(v + (t - v) * a).toString(16).padStart(2, '0');
return '#' + ch(n >> 16) + ch((n >> 8) & 255) + ch(n & 255);
}
let cachedTreadTex = null;
let cachedBumpTex = null;
function makeTireTextures(baseColor, tread) {
if (cachedTreadTex) { cachedTreadTex.dispose(); cachedTreadTex = null; }
if (cachedBumpTex) { cachedBumpTex.dispose(); cachedBumpTex = null; }
const W = 256, H = 64;
const colCv = document.createElement('canvas');
colCv.width = W; colCv.height = H;
const cg = colCv.getContext('2d');
const bmpCv = document.createElement('canvas');
bmpCv.width = W; bmpCv.height = H;
const bg = bmpCv.getContext('2d');
const hiColor = shadeHex(baseColor, 0.24);
cg.fillStyle = baseColor;
cg.fillRect(0, 0, W, H);
bg.fillStyle = '#505050';
bg.fillRect(0, 0, W, H);
cg.fillStyle = hiColor;
cg.strokeStyle = hiColor;
bg.fillStyle = '#ffffff';
bg.strokeStyle = '#ffffff';
if (tread === 'lines') {
const step = W / 16;
for (let x = 0; x < W; x += step) {
cg.fillRect(x, 0, 4, H);
bg.fillRect(x, 0, 4, H);
}
} else if (tread === 'blocks') {
const cols = 16, rows = 3;
const bw = W / cols, bh = H / rows;
for (let i = 0; i < cols; i++) {
for (let j = 0; j < rows; j++) {
if ((i + j) % 2 === 0) {
cg.fillRect(i * bw + 2, j * bh + 2, bw - 4, bh - 4);
bg.fillRect(i * bw + 2, j * bh + 2, bw - 4, bh - 4);
}
}
}
} else if (tread === 'chevron') {
const step = W / 12;
cg.lineWidth = 4.5;
bg.lineWidth = 4.5;
for (let x = -step; x < W + step; x += step) {
for (const g of [cg, bg]) {
g.beginPath();
g.moveTo(x, 0);
g.lineTo(x + step * 0.55, H / 2);
g.lineTo(x, H);
g.stroke();
}
}
} else if (tread === 'knobby') {
const cols = 14, rows = 3;
const dx = W / cols, dy = H / rows;
const r = 4.2;
for (let i = 0; i < cols; i++) {
for (let j = 0; j < rows; j++) {
const cx = (i + (j % 2 ? 0.5 : 0)) * dx;
const cy = (j + 0.5) * dy;
for (const g of [cg, bg]) {
g.beginPath();
g.arc(cx, cy, r, 0, Math.PI * 2);
g.fill();
}
}
}
}
cachedTreadTex = new THREE.CanvasTexture(colCv);
cachedTreadTex.wrapS = THREE.RepeatWrapping;
cachedTreadTex.wrapT = THREE.ClampToEdgeWrapping;
cachedTreadTex.anisotropy = 4;
cachedBumpTex = new THREE.CanvasTexture(bmpCv);
cachedBumpTex.wrapS = THREE.RepeatWrapping;
cachedBumpTex.wrapT = THREE.ClampToEdgeWrapping;
return { map: cachedTreadTex, bumpMap: cachedBumpTex };
}
// 5. Dynamic 3D Robot Assembly
const robotGroup = new THREE.Group();
scene.add(robotGroup);
let wheelL = null, wheelR = null;
let sensorLeds = [];
let lastRobotSig = '';
function computeRobotSignature() {
const c = sim.cfg;
const M = sim.model;
const parts = [
c.model, c.wheelBase, c.wheelD, c.wheelW, c.wheelColor, c.wheelTread,
c.sensorCount, c.chMask, c.axleFromRear
];
if (M) {
if (M.custom && M.body) {
parts.push(M.body.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(';'));
if (M.board) parts.push(M.board.show, M.board.width);
if (M.caster) parts.push(M.caster.f);
parts.push(Boolean(M.sensorBoard));
} else if (M.carrier) {
parts.push('rnest_pcb', sim.axleShift);
}
}
for (let i = 0; i < (c.sensorCount || 0); i++) {
const [f, l] = sim.sensorFL(i);
parts.push(f.toFixed(1) + ':' + l.toFixed(1));
}
return parts.join('|');
}
function extrudeOutline(pts, thickness, yBottom, colorHex, shiftF) {
if (!pts || pts.length < 3) return null;
const shape = new THREE.Shape();
shape.moveTo(pts[0][0] + shiftF, -pts[0][1]);
for (let i = 1; i < pts.length; i++) {
shape.lineTo(pts[i][0] + shiftF, -pts[i][1]);
}
shape.closePath();
const geo = new THREE.ExtrudeGeometry(shape, {
depth: thickness,
bevelEnabled: true,
bevelThickness: 0.6,
bevelSize: 0.6,
bevelSegments: 2
});
geo.rotateX(-Math.PI / 2);
const mat = new THREE.MeshStandardMaterial({
color: colorHex,
roughness: 0.45,
metalness: 0.25
});
const mesh = new THREE.Mesh(geo, mat);
mesh.position.y = yBottom;
mesh.castShadow = true;
mesh.receiveShadow = true;
return mesh;
}
function addPost(f, l, yBottom, yTop, radius, colorHex) {
const h = yTop - yBottom;
if (h <= 0.5) return;
const geo = new THREE.CylinderGeometry(radius, radius, h, 8);
const mat = new THREE.MeshStandardMaterial({ color: colorHex, metalness: 0.65, roughness: 0.3 });
const post = new THREE.Mesh(geo, mat);
post.position.set(f, yBottom + h / 2, l);
post.castShadow = true;
robotGroup.add(post);
}
function buildRobotMesh() {
while (robotGroup.children.length) {
const ch = robotGroup.children[0];
robotGroup.remove(ch);
}
sensorLeds = [];
const c = sim.cfg;
const M = sim.model;
const wb = c.wheelBase || 120;
const wd = c.wheelD || 43;
const ww = c.wheelW || 15;
const n = c.sensorCount || 8;
const deckY = Math.max(10, wd / 2 - 2);
const sensorBoardY = 5.0;
// A. Chassis & Sensor PCB
let bodyCenterF = 20;
let maxF = 85;
let hasLowSensorBoard = false;
if (M && M.custom && Array.isArray(M.body) && M.body.length >= 3) {
const pcbLook = Boolean(M.sensorBoard && M.board && M.board.show);
const bodyMesh = extrudeOutline(M.body, 5, deckY, pcbLook ? 0x8e1a16 : 0x1b222c, 0);
if (bodyMesh) robotGroup.add(bodyMesh);
if (pcbLook && M.sensorBoard.outline) {
const sbMesh = extrudeOutline(M.sensorBoard.outline, 2.5, sensorBoardY, 0x7a1512, 0);
if (sbMesh) {
robotGroup.add(sbMesh);
hasLowSensorBoard = true;
}
}
const fs = M.body.map((p) => p[0]);
maxF = Math.max(...fs);
bodyCenterF = (maxF + Math.min(...fs)) / 2;
} else if (M && M.carrier) {
const shift = sim.axleShift || 0;
const carrierMesh = extrudeOutline(M.carrier.outline, 4, deckY, 0x8e1a16, shift);
if (carrierMesh) robotGroup.add(carrierMesh);
if (M.sensorBoard && M.sensorBoard.outline) {
const sbMesh = extrudeOutline(M.sensorBoard.outline, 2.5, sensorBoardY, 0x7a1512, shift);
if (sbMesh) {
robotGroup.add(sbMesh);
hasLowSensorBoard = true;
}
}
maxF = shift + 85;
bodyCenterF = shift + 10;
} else {
const fallbackGeo = new THREE.BoxGeometry(110, 6, Math.max(60, wb - ww - 6));
const fallbackMesh = new THREE.Mesh(fallbackGeo, new THREE.MeshStandardMaterial({ color: 0x1b222c, roughness: 0.5 }));
fallbackMesh.position.set(20, deckY + 3, 0);
fallbackMesh.castShadow = true;
robotGroup.add(fallbackMesh);
}
// Microcontroller & Driver blocks on top of chassis
const mcu = new THREE.Mesh(
new THREE.BoxGeometry(42, 5, 19),
new THREE.MeshStandardMaterial({ color: 0x0072fc, roughness: 0.4 })
);
mcu.position.set(bodyCenterF - 4, deckY + 7.5, 0);
mcu.castShadow = true;
robotGroup.add(mcu);
const drv = new THREE.Mesh(
new THREE.BoxGeometry(22, 4.5, 20),
new THREE.MeshStandardMaterial({ color: 0xb8312b, roughness: 0.4 })
);
drv.position.set(10, deckY + 7.2, 0);
robotGroup.add(drv);
// B. Left & Right Wheels with live Tread Pattern + N20 Motor Gearboxes
const wGeo = new THREE.CylinderGeometry(wd / 2, wd / 2, ww, 32);
wGeo.rotateX(Math.PI / 2);
const wheelCol = c.wheelColor || '#121417';
const treadStyle = c.wheelTread || 'lines';
const tex = makeTireTextures(wheelCol, treadStyle);
// CylinderGeometry material array: [0: barrel (tread), 1: top cap, 2: bottom cap]
const barrelMat = new THREE.MeshStandardMaterial({
map: tex.map,
bumpMap: tex.bumpMap,
bumpScale: treadStyle === 'smooth' ? 0 : 1.1,
roughness: 0.72,
metalness: 0.05
});
const sideMat = new THREE.MeshStandardMaterial({
color: new THREE.Color(wheelCol),
roughness: 0.78
});
const wheelMats = [barrelMat, sideMat, sideMat];
const rimGeo = new THREE.CylinderGeometry(wd / 3.1, wd / 3.1, ww + 0.8, 16);
rimGeo.rotateX(Math.PI / 2);
const rimMat = new THREE.MeshStandardMaterial({ color: 0x8a919b, metalness: 0.5, roughness: 0.4 });
wheelL = new THREE.Group();
const tireL = new THREE.Mesh(wGeo, wheelMats);
tireL.castShadow = true;
wheelL.add(tireL, new THREE.Mesh(rimGeo, rimMat));
wheelL.position.set(0, wd / 2, -wb / 2);
robotGroup.add(wheelL);
wheelR = new THREE.Group();
const tireR = new THREE.Mesh(wGeo, wheelMats);
tireR.castShadow = true;
wheelR.add(tireR, new THREE.Mesh(rimGeo, rimMat));
wheelR.position.set(0, wd / 2, wb / 2);
robotGroup.add(wheelR);
const motorLen = Math.max(16, wb / 2 - ww / 2 - 12);
const motorGeo = new THREE.BoxGeometry(12, 10, motorLen);
const motorMat = new THREE.MeshStandardMaterial({ color: 0xc5a049, metalness: 0.7, roughness: 0.35 });
const axleGeo = new THREE.CylinderGeometry(2.2, 2.2, wb, 10);
axleGeo.rotateX(Math.PI / 2);
const axleMat = new THREE.MeshStandardMaterial({ color: 0x9aa1ab, metalness: 0.8, roughness: 0.25 });
const axleShaft = new THREE.Mesh(axleGeo, axleMat);
axleShaft.position.set(0, wd / 2, 0);
robotGroup.add(axleShaft);
for (const side of [-1, 1]) {
const mBox = new THREE.Mesh(motorGeo, motorMat);
mBox.position.set(0, wd / 2, side * (wb / 2 - ww / 2 - motorLen / 2));
mBox.castShadow = true;
robotGroup.add(mBox);
addPost(0, side * Math.max(18, wb / 2 - ww / 2 - 14), wd / 2 + 4, deckY + 1, 2.4, 0x3a414b);
}
// C. Caster Ball + Solid Mounting Housing
const casterR = 5.5;
const casterF = (M && M.custom && M.caster) ? M.caster.f : (maxF - 12);
const casterSupportTop = hasLowSensorBoard && casterF > maxF - 35 ? sensorBoardY + 1 : deckY + 1;
const housingH = Math.max(4, casterSupportTop - casterR);
const housingGeo = new THREE.CylinderGeometry(7.5, 6.8, housingH, 16);
const housingMat = new THREE.MeshStandardMaterial({ color: 0x2c3139, metalness: 0.5, roughness: 0.4 });
const housing = new THREE.Mesh(housingGeo, housingMat);
housing.position.set(casterF, casterR + housingH / 2, 0);
housing.castShadow = true;
robotGroup.add(housing);
const caster = new THREE.Mesh(
new THREE.SphereGeometry(casterR, 14, 14),
new THREE.MeshStandardMaterial({ color: 0xcfd5de, metalness: 0.85, roughness: 0.15 })
);
caster.position.set(casterF, casterR, 0);
caster.castShadow = true;
robotGroup.add(caster);
// D. Dynamic Sensor Bar & Individual LEDs
const showBoard = !(M && M.custom && M.board && !M.board.show) && !(M && M.sensorBoard && (!M.custom || M.board.show));
const boardW = (M && M.custom && M.board && M.board.width) ? M.board.width : 14;
const ledGeo = new THREE.SphereGeometry(2.6, 10, 10);
const pts3 = [];
for (let i = 0; i < n; i++) {
const [f, l] = sim.sensorFL(i);
pts3.push(new THREE.Vector3(f, sensorBoardY + 0.5, l));
const activeCh = sim.chOn(i);
const ledMat = new THREE.MeshStandardMaterial({
color: activeCh ? 0xe4e6e9 : 0x3a414b,
emissive: 0x000000,
roughness: 0.3
});
const led = new THREE.Mesh(ledGeo, ledMat);
led.position.set(f, sensorBoardY + 2.6, l);
led.userData.activeCh = activeCh;
robotGroup.add(led);
sensorLeds.push(led);
}
if (showBoard && pts3.length >= 1) {
const barMat = new THREE.MeshStandardMaterial({ color: 0x0e2a4f, roughness: 0.5 });
if (pts3.length === 1) {
const singleBar = new THREE.Mesh(new THREE.BoxGeometry(boardW, 2.6, boardW + 6), barMat);
singleBar.position.copy(pts3[0]);
robotGroup.add(singleBar);
} else {
for (let i = 0; i < pts3.length - 1; i++) {
const a = pts3[i], b = pts3[i + 1];
const segLen = a.distanceTo(b) + boardW * 0.6;
const seg = new THREE.Mesh(new THREE.BoxGeometry(boardW, 2.6, segLen), barMat);
seg.position.set((a.x + b.x) / 2, sensorBoardY + 0.5, (a.z + b.z) / 2);
seg.rotation.y = Math.atan2(b.x - a.x, b.z - a.z);
seg.castShadow = true;
robotGroup.add(seg);
}
}
}
lastRobotSig = computeRobotSignature();
}
// 6. Trail Line in 3D
const MAX_TRAIL = 2000;
const trailPos = new Float32Array(MAX_TRAIL * 3);
const trailGeo = new THREE.BufferGeometry();
trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3));
const trailMat = new THREE.LineBasicMaterial({ color: 0x0072fc });
const trailLine = new THREE.Line(trailGeo, trailMat);
trailLine.frustumCulled = false;
scene.add(trailLine);
// 7. Orbit / Zoom Camera Controls
let camYaw = 0.6;
let camPitch = 0.65;
let camDist = 360;
let panTarget = new THREE.Vector3(500, 0, 500);
let dragCam = null;
cv3d.addEventListener('pointerdown', (e) => {
cv3d.setPointerCapture(e.pointerId);
cv3d.style.cursor = 'grabbing';
dragCam = {
btn: e.button,
sx: e.clientX,
sy: e.clientY,
yaw: camYaw,
pitch: camPitch,
tx: panTarget.x,
tz: panTarget.z
};
});
cv3d.addEventListener('pointermove', (e) => {
if (!dragCam) return;
const dx = e.clientX - dragCam.sx;
const dy = e.clientY - dragCam.sy;
if (dragCam.btn === 2 || e.shiftKey) {
chaseMode = false;
if (followBtn) followBtn.classList.remove('on');
const scale = camDist * 0.0015;
panTarget.x = dragCam.tx - (dx * Math.cos(camYaw) + dy * Math.sin(camYaw)) * scale;
panTarget.z = dragCam.tz - (-dx * Math.sin(camYaw) + dy * Math.cos(camYaw)) * scale;
} else {
camYaw = dragCam.yaw - dx * 0.007;
camPitch = Math.max(0.12, Math.min(1.48, dragCam.pitch + dy * 0.007));
}
});
const stopCamDrag = () => {
dragCam = null;
cv3d.style.cursor = 'grab';
};
cv3d.addEventListener('pointerup', stopCamDrag);
cv3d.addEventListener('pointercancel', stopCamDrag);
cv3d.addEventListener('contextmenu', (e) => e.preventDefault());
cv3d.addEventListener('wheel', (e) => {
e.preventDefault();
camDist = Math.max(90, Math.min(3500, camDist * Math.exp(e.deltaY * 0.0012)));
}, { passive: false });
if (followBtn) {
followBtn.addEventListener('click', () => {
if (active3D) {
chaseMode = !chaseMode;
followBtn.classList.toggle('on', chaseMode);
}
});
}
fitBtn.addEventListener('click', () => {
if (active3D && sim.field) {
chaseMode = false;
if (followBtn) followBtn.classList.remove('on');
panTarget.set(sim.field.w / 2, 0, sim.field.h / 2);
camDist = Math.max(sim.field.w, sim.field.h) * 0.85;
camPitch = 1.05;
camYaw = 0;
}
});
function set3D(on) {
active3D = on;
btn3d.classList.toggle('on', on);
cv3d.style.display = on ? 'block' : 'none';
if (on) {
chaseMode = true;
if (followBtn) followBtn.classList.add('on');
size3D();
rebuildFloor();
buildRobotMesh();
}
}
btn3d.addEventListener('click', () => set3D(!active3D));
const editFieldBtn = document.getElementById('editFieldBtn');
if (editFieldBtn) editFieldBtn.addEventListener('click', () => { if (active3D) set3D(false); });
document.addEventListener('click', (e) => {
if (active3D && e.target && e.target.id === 'designBtn') set3D(false);
});
function size3D() {
const w = Math.max(1, wrap.clientWidth);
const h = Math.max(1, wrap.clientHeight);
renderer.setSize(w, h, false);
camera.aspect = w / h;
camera.updateProjectionMatrix();
}
new ResizeObserver(size3D).observe(wrap);
// 8. Render Loop synced to rNest Sim
let lastWheelSpinT = 0;
function render3D(now) {
requestAnimationFrame(render3D);
if (!active3D || !sim.field) return;
const dt = Math.min(0.05, (now - lastWheelSpinT) / 1000);
lastWheelSpinT = now;
if (sim.field !== lastFieldRef || sim.mat.width !== lastMatW || sim.mat.height !== lastMatH) {
rebuildFloor();
} else if (floorTex && sim.field.id === 'custom') {
floorTex.needsUpdate = true;
}
const sig = computeRobotSignature();
if (sig !== lastRobotSig) buildRobotMesh();
robotGroup.position.set(sim.r.x, 0, sim.r.y);
robotGroup.rotation.y = -sim.r.a;
const radius = (sim.cfg.wheelD || 43) / 2;
if (wheelL && wheelR && sim.status === 'running') {
wheelL.rotation.z -= (sim.r.vL / radius) * dt;
wheelR.rotation.z -= (sim.r.vR / radius) * dt;
}
const thresh = (window.LFR && window.LFR.THRESH) || 512;
for (let i = 0; i < sensorLeds.length; i++) {
const led = sensorLeds[i];
if (!led.userData.activeCh) continue;
const on = sim.sensors[i] > thresh;
led.material.color.setHex(on ? 0xff453a : 0xe4e6e9);
led.material.emissive.setHex(on ? 0xd9261c : 0x000000);
}
// Update blue 3D trail
const tr = sim.trail || [];
const count = Math.min(MAX_TRAIL, tr.length + 1);
const startIdx = Math.max(0, tr.length - (MAX_TRAIL - 1));
let ptr = 0;
for (let i = startIdx; i < tr.length; i++) {
const pt = tr[i];
trailPos[ptr++] = pt[0];
trailPos[ptr++] = 1.5;
trailPos[ptr++] = pt[1];
}
trailPos[ptr++] = sim.r.x;
trailPos[ptr++] = 1.5;
trailPos[ptr++] = sim.r.y;
trailGeo.setDrawRange(0, count);
trailGeo.attributes.position.needsUpdate = true;
if (chaseMode) {
panTarget.lerp(new THREE.Vector3(sim.r.x, 12, sim.r.y), 0.18);
const behindAngle = sim.r.a + Math.PI + camYaw * 0.5;
const horiz = camDist * Math.cos(camPitch);
const vert = camDist * Math.sin(camPitch);
camera.position.set(
panTarget.x + Math.cos(behindAngle) * horiz,
Math.max(15, vert),
panTarget.z + Math.sin(behindAngle) * horiz
);
} else {
const horiz = camDist * Math.cos(camPitch);
const vert = camDist * Math.sin(camPitch);
camera.position.set(
panTarget.x + Math.sin(camYaw) * horiz,
Math.max(15, vert),
panTarget.z + Math.cos(camYaw) * horiz
);
}
camera.lookAt(panTarget);
renderer.render(scene, camera);
}
requestAnimationFrame(render3D);
}
boot3D();
})();