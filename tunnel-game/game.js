{
const $ = id => document.getElementById(id), { Sim, LEVELS, THREE } = window;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), V = a => new THREE.Vector3(...a);
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

/* ---------- saved progress: this browser at once, the account when it is available ---------- */
// { "<level id>": { shots, wins, best } }
let progress = store.get('bounce-progress', {});
const mergeProgress = (a, b) => {
  const out = { ...a };
  for (const id in b) {
    const p = a[id] || {}, q = b[id] || {};
    out[id] = { shots: Math.max(p.shots || 0, q.shots || 0), wins: Math.max(p.wins || 0, q.wins || 0), best: Math.min(p.best || 1e9, q.best || 1e9) };
    if (out[id].best === 1e9) delete out[id].best;
  }
  return out;
};
let cloud = null, saving = false, dirty = false;
async function pushCloud() {
  dirty = true;
  if (!cloud || saving) return;
  saving = true;
  while (dirty) {
    dirty = false;
    try {
      const snap = await cloud.get();
      if (snap.exists) progress = mergeProgress(progress, snap.data().levels || {});
      await cloud.set({ v: 1, levels: progress });
      store.set('bounce-progress', progress);
    } catch { break; }
  }
  saving = false;
}
function save() { store.set('bounce-progress', progress); pushCloud(); }
(async () => {
  try {
    const [db, user] = await Promise.all([window.claude?.use('db'), window.claude?.use('user')]);
    const id = await user?.id();
    if (!db || !id) return;
    cloud = db.doc('data/users/' + id + '/progress');
    const snap = await cloud.get();
    if (snap.exists) progress = mergeProgress(progress, snap.data().levels || {});
    store.set('bounce-progress', progress);
    if (Object.keys(progress).length) pushCloud();
    info(); if ($('levels').open) drawGrid();
  } catch {}
})();
const starsFor = n => !n ? 0 : n <= 2 ? 3 : n <= 5 ? 2 : 1;
const starRow = n => [1, 2, 3].map(i => `<svg viewBox="0 0 24 24" class="${i <= n ? 'on' : ''}" aria-hidden="true"><path d="M12 1.8l3.1 6.6 7.2.9-5.3 5 1.4 7.2L12 17.9l-6.4 3.6L7 14.3l-5.3-5 7.2-.9z"/></svg>`).join('');

/* ---------- tuning ---------- */
const KNOBS = [
  ['bounce', 'Bounciness', .4, 1, .01], ['gravity', 'Gravity', 0, 25, .5], ['power', 'Slingshot power', 15, 65, 1],
  ['guide', 'Aim line length', 0, 3, .1], ['ball', 'Ball size', .3, 1, .05], ['speed', 'Game speed', .3, 1.5, .05],
];
let tuned = store.get('bounce-tune', {});          // only what was changed, so new defaults still arrive
const cfg = { ...Sim.DEFAULTS, ...tuned };
let sound = store.get('bounce-sound', true);
$('sliders').innerHTML = KNOBS.map(([k, n, a, b, s]) => `<label for="k-${k}">${n}<output id="o-${k}"></output><input type="range" id="k-${k}" min="${a}" max="${b}" step="${s}"></label>`).join('');
const showKnobs = () => KNOBS.forEach(([k]) => { $('k-' + k).value = cfg[k]; $('o-' + k).textContent = cfg[k]; });
KNOBS.forEach(([k]) => $('k-' + k).addEventListener('input', e => {
  cfg[k] = tuned[k] = +e.target.value; $('o-' + k).textContent = cfg[k]; store.set('bounce-tune', tuned);
}));
$('resetTune').onclick = () => { tuned = {}; store.set('bounce-tune', tuned); Object.assign(cfg, Sim.DEFAULTS); showKnobs(); };
$('copyTune').onclick = async () => {
  const text = KNOBS.map(([k, n]) => `${n}: ${cfg[k]}`).join(', ');
  try { await navigator.clipboard.writeText(text); say('Settings copied. Paste them in the chat.'); } catch { say(text, 9); }
};
$('sound').checked = sound;
$('sound').onchange = e => { sound = e.target.checked; store.set('bounce-sound', sound); };
showKnobs();

/* ---------- sound ---------- */
let ac;
const wakeAudio = () => { try { ac ??= new (window.AudioContext || window.webkitAudioContext)(); ac.resume(); } catch {} };
function tone(f, f2, len, vol, type = 'sine', wait = 0) {
  if (!ac || !sound) return;
  const o = ac.createOscillator(), a = ac.createGain(), t = ac.currentTime + wait;
  o.type = type; o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f2, t + len);
  a.gain.setValueAtTime(vol, t); a.gain.exponentialRampToValueAtTime(.001, t + len);
  o.connect(a).connect(ac.destination); o.start(t); o.stop(t + len);
}
const boing = h => {
  const v = clamp(h.speed / 30, .08, 1);
  if (h.kind === 'bumper') tone(520, 1040, .16, .2 * v + .05, 'triangle');
  else if (h.kind === 'wall') tone(150 + 130 * v, 320 + 200 * v, .13, .25 * v);
  else tone(210, 120, .12, .25 * v, 'triangle');
};

/* ---------- scene ---------- */
let gl;
try { gl = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true }); }
catch { $('info').textContent = 'This browser has 3D graphics turned off, so the game can’t start.'; throw new Error('no WebGL'); }
gl.setPixelRatio(Math.min(devicePixelRatio, 2));
gl.autoClear = false;
const scene = new THREE.Scene(); scene.fog = new THREE.Fog('#fff', 18, 85);
const cam = new THREE.PerspectiveCamera(62, 1, .1, 400), mapCam = new THREE.PerspectiveCamera(30, 2, 1, 2000);
const hemi = new THREE.HemisphereLight('#fff', '#fff', .72), sun = new THREE.DirectionalLight('#fff', .42);
sun.position.set(.4, 1, .5); scene.add(hemi, sun);
const lam = (color, o) => new THREE.MeshLambertMaterial({ color, ...o });
const add = (parent, geo, mat) => { const m = new THREE.Mesh(geo, mat); parent.add(m); return m; };

// beach ball
const ballG = new THREE.Group(), skin = document.createElement('canvas'); skin.width = 256; skin.height = 128;
const skinTex = new THREE.CanvasTexture(skin), ball = add(ballG, new THREE.SphereGeometry(1, 28, 20), new THREE.MeshPhongMaterial({ map: skinTex, shininess: 60, specular: '#555', emissive: '#222' }));
scene.add(ballG);
function paintBall(c) {
  const x = skin.getContext('2d');
  for (let i = 0; i < 6; i++) { x.fillStyle = i % 2 ? c : '#fff'; x.fillRect(i * 256 / 6, 0, 43, 128); }
  x.fillStyle = '#fff'; x.fillRect(0, 0, 256, 12); x.fillRect(0, 116, 256, 12); skinTex.needsUpdate = true;
}
const shade = add(scene, new THREE.CircleGeometry(1, 24), new THREE.MeshBasicMaterial({ color: '#221d2b', transparent: true, opacity: .3, depthWrite: false }));

// slingshot: x right, y up, -z forward
const sling = new THREE.Group(), wood = lam('#8a5230'), rubber = lam('#b3261e'); scene.add(sling);
const limb = (pts, r) => add(sling, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(V)), 20, r, 10), wood);
const TIP = 1.25;
limb([[-TIP, .35, 0], [-1.2, -.5, 0], [-.55, -1.25, 0], [0, -1.6, 0]], .17); limb([[TIP, .35, 0], [1.2, -.5, 0], [.55, -1.25, 0], [0, -1.6, 0]], .17); limb([[0, -1.5, 0], [0, -2.5, 0], [0, -5, 0]], .23);
for (const x of [-TIP, TIP]) { add(sling, new THREE.SphereGeometry(.2, 12, 10), wood).position.set(x, .38, 0); add(sling, new THREE.CylinderGeometry(.215, .215, .2, 12), rubber).position.set(x, .12, 0); }
const bands = [-TIP, TIP].map(x => { const m = add(sling, new THREE.CylinderGeometry(.065, .065, 1, 8), rubber); m.userData.x = x; return m; });
const pouch = add(sling, new THREE.SphereGeometry(.42, 14, 10), lam('#5b3420'));
const UP = new THREE.Vector3(0, 1, 0);
function setBand(z) {        // z: how far the pouch is behind the fork
  for (const b of bands) {
    const a = new THREE.Vector3(b.userData.x, .12, 0), c = new THREE.Vector3(Math.sign(b.userData.x) * .3, 0, z + .25), d = c.clone().sub(a);
    b.position.copy(a).addScaledVector(d, .5); b.scale.set(1, d.length(), 1); b.quaternion.setFromUnitVectors(UP, d.normalize());
  }
  pouch.position.set(0, -.05, z + cfg.ball * .95); pouch.scale.set(.8, .6, .3);
}

// dotted lines
const M4 = new THREE.Matrix4();
function dots(max, color, opacity) {
  const m = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, depthWrite: opacity === 1, fog: false }), max);
  m.frustumCulled = false; m.count = 0; scene.add(m);
  return { mesh: m, clear() { m.count = 0; }, add(p, r) { if (m.count < max) { M4.makeScale(r, r, r).setPosition(p[0], p[1], p[2]); m.setMatrixAt(m.count++, M4); m.instanceMatrix.needsUpdate = true; } } };
}
const guide = dots(120, '#221d2b', 1), trail = dots(320, '#ffffff', .75);
const confetti = new THREE.InstancedMesh(new THREE.PlaneGeometry(.32, .2), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, fog: false }), 110);
confetti.frustumCulled = false; confetti.visible = false; scene.add(confetti);
let bits = [];

/* ---------- building a level ---------- */
let lv, world, movers, index = 0;
const SEG = 48;
function place(o, s) { const f = Sim.frame(lv, s); o.matrixAutoUpdate = true; o.position.set(...f.c); o.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(V(f.S), V(f.U), V(f.T).negate())); return o; }

function tubeMesh(L) {
  const pos = [], col = [], A = new THREE.Color(L.colors[0]), B = new THREE.Color(L.colors[1]), rings = [];
  const n = Math.ceil((lv.goalS + 1) * 2);
  for (let i = 0; i <= n; i++) {
    const s = i / 2 - 1, f = Sim.frame(lv, s), row = [];
    for (let j = 0; j <= SEG; j++) {
      const th = j / SEG * Math.PI * 2, r = Sim.radius(lv, s, th), x = Math.cos(th) * r, y = Math.sin(th) * r;
      row.push([0, 1, 2].map(k => f.c[k] + f.S[k] * x + f.U[k] * y));
    }
    rings.push(row);
  }
  for (let i = 0; i < n; i++) for (let j = 0; j < SEG; j++) {
    const a = rings[i][j], b = rings[i][j + 1], c = rings[i + 1][j], d = rings[i + 1][j + 1];
    const k = (Math.floor(i / 6) + Math.floor(j / 4)) % 2 ? A : B;
    pos.push(...a, ...b, ...c, ...b, ...d, ...c);        // wound to face inward, so from outside the near side is see-through
    for (let q = 0; q < 6; q++) col.push(k.r, k.g, k.b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true }));
}

function plate(q, color) {        // a wall across the tunnel with a round hole that can move
  const G = place(new THREE.Group(), q.s), g = new THREE.BufferGeometry(), arr = new Float32Array((SEG + 1) * 6), idx = [];
  for (let j = 0; j < SEG; j++) idx.push(j * 2, j * 2 + 1, j * 2 + 2, j * 2 + 2, j * 2 + 1, j * 2 + 3);
  g.setIndex(idx); g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(arr.length).map((_, i) => i % 3 === 2 ? 1 : 0), 3));
  add(G, g, lam(color, { side: THREE.DoubleSide })).frustumCulled = false;
  const rim = new THREE.Group(); G.add(rim);
  add(rim, new THREE.TorusGeometry(q.r + .1, .16, 10, 40), lam('#fff', { emissive: '#555', fog: !q.goal }));
  if (q.goal) {
    const ring = (a, b, c) => add(rim, new THREE.RingGeometry(q.r + a, q.r + b, 48), new THREE.MeshBasicMaterial({ color: c, fog: false })).position.setZ(.05);
    ring(.2, .55, lv.L.colors[3]); ring(.55, .8, '#fff');
    const glow = add(G, new THREE.CircleGeometry(L_R() + 2, 40), new THREE.MeshBasicMaterial({ color: '#fffbe0', fog: false })); glow.position.z = -2.2;
    glow.scale.setScalar(.8);
  }
  const draw = t => {
    const [hx, hy] = Sim.hole(q, t); rim.position.set(hx, hy, 0);
    for (let j = 0; j <= SEG; j++) {
      const th = j / SEG * Math.PI * 2, c = Math.cos(th), s = Math.sin(th), R = Sim.radius(lv, q.s, th) + .03;
      arr.set([hx + c * q.r, hy + s * q.r, 0, c * R, s * R, 0], j * 6);
    }
    g.attributes.position.needsUpdate = true;
  };
  draw(0); if (q.slideX || q.slideY) movers.push(draw);
  return G;
}
const L_R = () => lv.L.r;

function load(i, fly = true) {
  index = clamp(i, 0, LEVELS.length - 1);
  const L = LEVELS[index]; store.set('bounce-last', L.id);
  if (world) { scene.remove(world); world.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); }); }
  lv = Sim.build(L); world = new THREE.Group(); movers = []; scene.add(world);
  world.add(tubeMesh(L));
  for (const q of lv.gates) world.add(plate(q, q.goal ? new THREE.Color(L.colors[1]).multiplyScalar(.72) : L.colors[3]));
  for (const b of lv.bumpers) {
    const g = new THREE.Group(); g.position.set(...Sim.toWorld(lv, b.s, b.x, b.y));
    add(g, new THREE.SphereGeometry(b.size, 26, 18), new THREE.MeshPhongMaterial({ color: L.colors[3], shininess: 50, specular: '#666' }));
    const belt = add(g, new THREE.TorusGeometry(b.size * .98, .11, 8, 30), lam('#fff')); belt.rotation.x = Math.PI / 2.4;
    b.mesh = g; b.kick = 0; world.add(g);
    movers.push((t, dt) => { b.kick = Math.max(0, b.kick - dt * 4); g.scale.setScalar(1 + .3 * b.kick); });
  }
  for (const b of lv.bars) {
    const G = place(new THREE.Group(), b.s), arm = new THREE.Group(); G.add(arm);
    const R = Sim.radius(lv, b.s, 0), m = add(arm, new THREE.CylinderGeometry(b.size, b.size, R * 2, 14), lam(L.colors[3])); m.rotation.z = Math.PI / 2;
    for (const x of [-.7, .7]) { const c = add(arm, new THREE.CylinderGeometry(b.size + .03, b.size + .03, .5, 14), lam('#fff')); c.rotation.z = Math.PI / 2; c.position.x = x * R; }
    add(arm, new THREE.SphereGeometry(b.size * 1.7, 16, 12), lam('#fff'));
    movers.push(t => { arm.rotation.z = Sim.barAngle(b, t); }); world.add(G);
  }
  scene.fog.color.set(L.colors[2]); hemi.groundColor.set(L.colors[2]); paintBall(L.colors[3]);
  document.documentElement.style.setProperty('--haze', L.colors[2]);
  trail.clear(); clock = 0; tries = 0; aim = { yaw: 0, pitch: 0 }; lastPower = null; power = 0;
  $('win').hidden = true; confetti.visible = false; $('mark').hidden = true;
  mapView.box = new THREE.Box3().setFromPoints(lv.P.map(V)); mapView.az = 1.35; mapView.el = .45;
  toAim(); setMap(false);
  if (fly && !calm) { mode = 'intro'; introT = 0; } else snapCam = true;
  if (!store.get('bounce-taught')) say('Drag anywhere to aim. Then pull the ball back and let go.', 60);
}
function info() {
  const L = LEVELS[index], p = progress[L.id];
  $('name').textContent = `${L.id}. ${L.name}`;
  $('info').textContent = `Shots: ${tries}` + (p?.best ? `, best: ${p.best}` : '');
}

/* ---------- game state ---------- */
let mode = 'aim', clock = 0, tries = 0, aim = { yaw: 0, pitch: 0 }, power = 0, lastPower = null, shot = null, far = 0;
let introT = 0, endT = 0, snapCam = true, recoil = 0, squash = 0, sayT = 0, trailP = null, trailLen = 0, carry = 0, sinceShot = 9;
const mapView = { on: false, az: 1.35, el: .45, box: null };
const spin = new THREE.Quaternion(), dir = new THREE.Vector3(), camPos = new THREE.Vector3(), camLook = new THREE.Vector3(), look = new THREE.Vector3();

function say(t, secs = 2.6) { $('say').textContent = t; $('say').hidden = !t; sayT = secs; }
function toAim() { mode = 'aim'; shot = null; power = 0; $('reset').hidden = true; info(); }
function shoot() {
  shot = Sim.launch(lv, aim.yaw, aim.pitch, power, cfg, clock);
  lastPower = power; mode = 'fly'; carry = 0; far = 0; tries++; recoil = power; sinceShot = 0;
  trail.clear(); trailP = null; trailLen = 0;
  const p = progress[LEVELS[index].id] ??= { shots: 0, wins: 0 }; p.shots++; save(); info();
  store.set('bounce-taught', true); say(''); $('meter').hidden = true; $('reset').hidden = false;
  $('mark').hidden = false; $('mark').style.left = power * 100 + '%';
  tone(130 + 200 * power, 60, .18, .3, 'triangle');
}
function finish(o) {
  $('reset').hidden = true; endT = 0;
  if (o.done !== 'win') { mode = 'miss'; tone(200, 90, .3, .12); say(far > .97 ? 'So close. It reached the end wall.' : `Missed. It got ${Math.round(far * 100)}% of the way.`); return; }
  mode = 'win';
  const p = progress[LEVELS[index].id]; p.wins++; p.best = Math.min(p.best || 1e9, tries); save(); info();
  [523, 659, 784, 1047].forEach((f, i) => tone(f, f, .22, .16, 'triangle', i * .09));
  if (!calm) {
    const c = [...LEVELS[index].colors.slice(0, 1), '#fff', LEVELS[index].colors[3], '#e8402a'], f = Sim.frame(lv, lv.goalS - .5);
    bits = Array.from({ length: 110 }, (_, i) => { confetti.setColorAt(i, new THREE.Color(c[i % c.length]));
      return { p: V(f.c), v: V(f.T).multiplyScalar(-3 - Math.random() * 9).add(new THREE.Vector3((Math.random() - .5) * 11, Math.random() * 8 - 1, (Math.random() - .5) * 11)), r: Math.random() * 6 }; });
    confetti.instanceColor.needsUpdate = true; confetti.visible = true;
  }
}
function showWin() {
  const n = starsFor(tries), last = index === LEVELS.length - 1, h = shot.hits;
  $('winStars').innerHTML = starRow(n); $('winTitle').textContent = n === 3 ? 'Great shot!' : 'It’s in!';
  $('winText').textContent = `${tries} ${tries === 1 ? 'shot' : 'shots'}, ${h} ${h === 1 ? 'bounce' : 'bounces'}.` + (last ? ' That was the last level for now.' : '');
  $('next').textContent = last ? 'All levels' : 'Next level'; $('win').hidden = false; $('next').focus({ preventScroll: true });
}
$('next').onclick = () => index === LEVELS.length - 1 ? openLevels() : load(index + 1);
$('again').onclick = () => load(index, false);
$('reset').onclick = () => { if (mode === 'fly') toAim(); $('view').focus({ preventScroll: true }); };

/* ---------- panels ---------- */
function drawGrid() {
  $('grid').innerHTML = LEVELS.map((L, i) => {
    const p = progress[L.id], c = L.colors, state = p?.wins ? `Best: ${p.best} ${p.best === 1 ? 'shot' : 'shots'}` : p?.shots ? 'Tried' : 'Not played';
    return `<button data-i="${i}" ${i === index ? 'aria-current="true"' : ''} style="background:${c[2]}"><i style="background:radial-gradient(circle,#fff 44%,${c[0]} 45% 57%,${c[1]} 58%)">${L.id}</i><b>${L.name}</b><small>${p?.wins ? `<span class="stars" role="img" aria-label="${starsFor(p.best)} of 3 stars">${starRow(starsFor(p.best))}</span><br>` : ''}${state}</small></button>`;
  }).join('');
  const done = LEVELS.filter(L => progress[L.id]?.wins).length;
  $('total').textContent = `${done} of ${LEVELS.length} beaten. 3 stars for 1 or 2 shots, 2 stars for up to 5.`;
}
function openLevels() { drawGrid(); $('levels').showModal(); }
$('openLevels').onclick = openLevels; $('closeLevels').onclick = () => $('levels').close();
$('grid').onclick = e => { const b = e.target.closest('button'); if (b) { $('levels').close(); load(+b.dataset.i); } };
$('openTune').onclick = () => { $('tune').hidden = false; $('closeTune').focus(); };
$('closeTune').onclick = () => { $('tune').hidden = true; $('openTune').focus(); };
function setMap(on) { mapView.on = on; $('map').hidden = on; $('closeMap').hidden = !on; if (on) $('meter').hidden = true; }
$('map').onclick = () => setMap(true); $('closeMap').onclick = () => setMap(false);

/* ---------- input ---------- */
const view = $('view'); let drag = null, keys = {}, charging = false;
const ballOnScreen = () => { const p = ballG.position.clone().project(cam); return [(p.x + 1) / 2 * innerWidth, (1 - p.y) / 2 * innerHeight]; };
const pullMax = () => clamp(innerHeight * .3, 90, 240);
const turn = (y, p) => { aim.yaw = clamp(aim.yaw + y, -.9, .9); aim.pitch = clamp(aim.pitch + p, -.8, .8); };
view.addEventListener('pointerdown', e => {
  if (drag) return;
  wakeAudio(); view.setPointerCapture(e.pointerId);
  if (mapView.on) { drag = { kind: 'orbit' }; }
  else if (mode === 'intro') { mode = 'aim'; return; }
  else if (mode === 'aim') {
    const [bx, by] = ballOnScreen(), near = Math.hypot(e.clientX - bx, e.clientY - by) < (e.pointerType === 'touch' ? 85 : 65);
    drag = { kind: near ? 'pull' : 'look', x0: e.clientX, y0: e.clientY, yaw0: aim.yaw };
  } else return;
  Object.assign(drag, { id: e.pointerId, x: e.clientX, y: e.clientY }); view.style.cursor = 'grabbing';
});
view.addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.id) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY;
  if (drag.kind === 'orbit') { mapView.az -= dx * .006; mapView.el = clamp(mapView.el + dy * .006, -1.4, 1.4); }
  else if (drag.kind === 'look') turn(dx * .0022, -dy * .0022);
  else { power = clamp((e.clientY - drag.y0 - 6) / pullMax(), 0, 1); aim.yaw = clamp(drag.yaw0 - (e.clientX - drag.x0) / pullMax() * .22, -.9, .9); }
});
const drop = e => {
  if (!drag || e.pointerId !== drag.id) return;
  const d = drag; drag = null; view.style.cursor = '';
  if (d.kind !== 'pull' || mode !== 'aim') return;
  if (e.type === 'pointerup' && power > .06) shoot(); else { power = 0; aim.yaw = d.yaw0; }
};
view.addEventListener('pointerup', drop); view.addEventListener('pointercancel', drop);
addEventListener('keydown', e => {
  if ($('levels').open || e.target.closest('input') || e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key.toLowerCase(), onButton = e.target.closest('button');
  if (k.startsWith('arrow')) { keys[k] = 1; e.preventDefault(); }
  else if (k === ' ' && !onButton) { e.preventDefault(); wakeAudio(); if (mode === 'intro') mode = 'aim'; else if (mode === 'aim' && !drag && !e.repeat) { charging = true; power = 0; } }
  else if (k === 'm') setMap(!mapView.on);
  else if (k === 'r' && mode === 'fly') toAim();
  else if (k === 'escape') { if (charging) { charging = false; power = 0; } else if (mapView.on) setMap(false); else $('tune').hidden = true; }
});
addEventListener('keyup', e => { const k = e.key.toLowerCase(); delete keys[k]; if (k === ' ' && charging) { charging = false; if (mode === 'aim' && power > .06) shoot(); else power = 0; } });
addEventListener('blur', () => { keys = {}; if (charging) { charging = false; power = 0; } });

/* ---------- each frame ---------- */
function resize() {
  const w = innerWidth, h = innerHeight; gl.setSize(w, h, false);
  cam.aspect = w / h; cam.fov = clamp(62 * Math.pow(Math.max(1, h / w), .45), 62, 82); cam.updateProjectionMatrix();
}
const sizer = new ResizeObserver(resize); sizer.observe(document.body); resize();

function drawGuide() {
  guide.clear();
  let left = lv.L.guide * cfg.guide; if (left < .5) return;
  const o = Sim.launch(lv, aim.yaw, aim.pitch, power || lastPower || .7, cfg, clock);
  let prev = [...o.p], gap = .6, total = left;
  for (let i = 0; i < 700 && left > 0 && !o.done; i++) {
    Sim.step(lv, o, cfg);
    const d = Math.hypot(o.p[0] - prev[0], o.p[1] - prev[1], o.p[2] - prev[2]); prev = [...o.p]; left -= d; gap -= d;
    if (gap <= 0) { gap += .95; if (total - left > 1.2) guide.add(o.p, .06 + .08 * left / total); }
  }
}

function tick(dt) {
  if (sayT > 0 && (sayT -= dt) <= 0) say('');
  const slow = dt * cfg.speed, r = cfg.ball; sinceShot += dt;
  if (mode === 'aim' && !mapView.on) {
    const f = dt * .35; turn(((keys.arrowright || 0) - (keys.arrowleft || 0)) * f, ((keys.arrowup || 0) - (keys.arrowdown || 0)) * f);
  }
  if (charging) power = Math.min(1, power + dt * .6);

  if (mode === 'fly') {
    carry += Math.min(slow, .05);
    while (carry >= Sim.DT && !shot.done) {
      carry -= Sim.DT; Sim.step(lv, shot, cfg); far = Math.max(far, (shot.s - Sim.START) / (lv.goalS - Sim.START));
      if (shot.hit) { boing(shot.hit); squash = clamp(shot.hit.speed / 25, .15, 1); if (shot.hit.kind === 'bumper') shot.hitBumper.kick = 1; }
      if (trailP) trailLen += Math.hypot(shot.p[0] - trailP[0], shot.p[1] - trailP[1], shot.p[2] - trailP[2]);
      trailP = [...shot.p]; if (trailLen > .6) { trailLen -= .6; trail.add(shot.p, .07); }
    }
    clock = shot.clock + shot.t;
    if (shot.done) finish(shot);
  } else {
    clock += slow;
    if (mode === 'win') {
      const was = endT; endT += dt; if (was < .9 && endT >= .9) showWin();
      if (endT < 1.2) for (let k = 0; k < 3; k++) shot.p[k] += shot.v[k] * dt * .25;
      bits.forEach((b, i) => { b.v.y -= 9 * dt; b.p.addScaledVector(b.v, dt); b.r += dt * 7; M4.makeRotationFromEuler(new THREE.Euler(b.r, b.r * .7, i)).setPosition(b.p); confetti.setMatrixAt(i, M4); });
      confetti.instanceMatrix.needsUpdate = true;
    } else if (mode === 'miss' && (endT += dt) > .8) toAim();
  }
  movers.forEach(f => f(clock, dt));

  // slingshot, band and ball
  const f0 = Sim.frame(lv, Sim.START); place(sling, Sim.START);
  sling.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(aim.pitch, -aim.yaw, 0, 'YXZ')));
  const pull = mode === 'aim' ? power * 2.4 : 0;
  setBand(mode === 'aim' ? pull : recoil * Math.exp(-sinceShot * 7) * Math.cos(sinceShot * 45) * 1.6);
  dir.set(0, 0, -1).applyQuaternion(sling.quaternion);
  if (shot) {
    ballG.position.set(...shot.p).addScaledVector(dir, -recoil * 2.4 * Math.exp(-sinceShot * 28));
    const v = V(shot.v), sp = v.length();
    if (mode === 'fly' && sp > .1) {
      const axis = new THREE.Vector3(-v.z, 0, v.x).multiplyScalar(-1); if (axis.lengthSq() > .01) spin.premultiply(new THREE.Quaternion().setFromAxisAngle(axis.normalize(), sp / r * slow * .35));
      ballG.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), v.normalize());
    }
    squash = Math.max(0, squash - dt * 7);
    const k = clamp(sp / 260, 0, .16) - squash * .32; ballG.scale.set(r * (1 - k * .5), r * (1 - k * .5), r * (1 + k));
  } else { ballG.position.set(...f0.c).addScaledVector(dir, -pull); ballG.quaternion.identity(); ballG.scale.setScalar(r); }
  ball.quaternion.copy(ballG.quaternion).invert().multiply(spin);

  // shadow on the tunnel floor under the ball
  const s = shot ? shot.s : Sim.START, x = shot ? shot.x : 0, F = Sim.frame(lv, s), R = Sim.radius(lv, s, Math.atan2(-1, x * .3)), fx = clamp(x, -R * .9, R * .9), fy = -Math.sqrt(R * R - fx * fx);
  shade.visible = mode === 'aim' || mode === 'fly';
  shade.position.set(...F.c).addScaledVector(V(F.S), fx * .98).addScaledVector(V(F.U), fy * .98);
  shade.lookAt(...F.c); shade.scale.setScalar(r * 1.05);

  // camera
  let snap = snapCam;
  if (mode === 'intro') {
    introT += dt / 2.4; const e = 1 - (1 - Math.min(1, introT)) ** 3, at = lv.goalS - 5 - (lv.goalS - 6.6) * e;
    const a = Sim.frame(lv, at), b = Sim.frame(lv, at + 9); camPos.set(...a.c).addScaledVector(V(a.U), 1); look.set(...b.c); snap = true;
    if (introT >= 1) mode = 'aim';
  } else if (shot && mode !== 'miss') {
    const at = clamp(shot.s - 6.5, 1.6, lv.goalS - 7), a = Sim.frame(lv, at), b = Sim.frame(lv, at + 10);
    camPos.set(...a.c).addScaledVector(V(a.U), .9); look.set(...b.c).lerp(ballG.position, shot.s > at + 3 ? .5 : 0);
  } else {
    const a = Sim.frame(lv, 1.4); camPos.set(...a.c).addScaledVector(V(a.U), 2.3).addScaledVector(V(a.S), -Math.sin(aim.yaw) * 1.6);
    look.copy(V(f0.c)).addScaledVector(dir, 5).lerp(V(Sim.frame(lv, Sim.START + 6).c), .45);
  }
  if (snap) { cam.position.copy(camPos); camLook.copy(look); snapCam = false; }
  else { const k = 1 - Math.exp(-dt * 7); cam.position.lerp(camPos, k); camLook.lerp(look, k); }
  cam.lookAt(camLook);

  const aiming = mode === 'aim';
  if (aiming) drawGuide(); else guide.clear();
  const pulling = aiming && (drag?.kind === 'pull' || drag?.kind === 'look' || charging || Object.keys(keys).length > 0) && !mapView.on;
  $('meter').hidden = !(pulling || aiming && lastPower && !mapView.on);
  if (!$('meter').hidden) {
    const deg = (v, a, b) => { const d = Math.abs(v * 57.3).toFixed(1); return `${d}° ${v < 0 ? a : b}`; };
    $('aimText').textContent = `${deg(aim.yaw, 'left', 'right')}, ${deg(aim.pitch, 'down', 'up')}`;
    $('pullText').textContent = power ? `${Math.round(power * 100)}%` : lastPower ? `Last: ${Math.round(lastPower * 100)}%` : 'Pull 0%'; $('fill').style.width = power * 100 + '%';
  }
}

function drawMap(x, y, w, h, zoom) {
  mapCam.aspect = w / h; mapCam.updateProjectionMatrix();
  const c = mapView.box.getCenter(new THREE.Vector3()), size = mapView.box.getSize(new THREE.Vector3()), t = Math.tan(mapCam.fov * Math.PI / 360);
  const d = Math.max((size.z + 8) / 2 / (t * mapCam.aspect), (Math.max(size.x, size.y) + 12) / 2 / t) * 1.08;
  mapCam.position.set(Math.sin(mapView.az) * Math.cos(mapView.el), Math.sin(mapView.el), Math.cos(mapView.az) * Math.cos(mapView.el)).multiplyScalar(d).add(c); mapCam.lookAt(c);
  scene.fog.near = 1e5; scene.fog.far = 1e6; ballG.scale.multiplyScalar(zoom);
  gl.setViewport(x, y, w, h); gl.setScissor(x, y, w, h); gl.setScissorTest(true);
  gl.setClearColor(lv.L.colors[2]); gl.clear(); gl.render(scene, mapCam); gl.setScissorTest(false);
  scene.fog.near = 18; scene.fog.far = 85; ballG.scale.multiplyScalar(1 / zoom);
}
let then = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(.05, (now - then) / 1000); then = now;
  tick(dt);
  const w = innerWidth, h = innerHeight;
  if (mapView.on) { drawMap(0, 0, w, h, 1.7); return; }
  gl.setViewport(0, 0, w, h); gl.setClearColor(lv.L.colors[2]); gl.clear(); gl.render(scene, cam);
  const b = $('map').getBoundingClientRect(); if ($('tune').hidden && b.width) drawMap(b.left + 3, h - b.bottom + 3, b.width - 6, b.height - 6, 4);
}

// open on the last level played
load(Math.max(0, LEVELS.findIndex(L => L.id === store.get('bounce-last', 1))));
requestAnimationFrame(t => { then = t; frame(t); });
window.game = { load, get mode() { return mode; }, get shot() { return shot; }, get progress() { return progress; }, set(y, p) { aim.yaw = y; aim.pitch = p; }, fire(w) { mode = 'aim'; power = w; shoot(); }, ballOnScreen };
}
