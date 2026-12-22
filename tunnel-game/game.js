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
  ['bounce', 'Bounciness', .4, 1, .01], ['gravity', 'Gravity', 0, 25, .5], ['power', 'Full-power speed', 15, 65, 1],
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
$('sound').onchange = e => { sound = e.target.checked; store.set('bounce-sound', sound); if (out) out.gain.setTargetAtTime(sound ? 1 : 0, ac.currentTime, .2); };
showKnobs();

/* ---------- sound: soft bells in one scale, rising toward the goal, over a quiet pad ---------- */
let ac, out, wet, pad, lastNote = 0;
function wakeAudio() {
  try {
    if (!ac) {
      ac = new (window.AudioContext || window.webkitAudioContext)();
      out = ac.createGain(); out.gain.value = sound ? 1 : 0; out.connect(ac.destination);
      const n = ac.sampleRate * 3, ir = ac.createBuffer(2, n, ac.sampleRate);
      for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 3; }
      wet = ac.createConvolver(); wet.buffer = ir; const g = ac.createGain(); g.gain.value = .35; wet.connect(g).connect(out);
      const low = ac.createBiquadFilter(), a = ac.createGain(); low.type = 'lowpass'; low.frequency.value = 420;
      a.gain.setValueAtTime(0, ac.currentTime); a.gain.linearRampToValueAtTime(.05, ac.currentTime + 6); low.connect(a).connect(out);
      pad = [1, 1.5, 2.005, 2.25].map((m, i) => { const o = ac.createOscillator(), v = ac.createGain(), l = ac.createOscillator(), lg = ac.createGain();
        o.type = 'triangle'; v.gain.value = .3; l.frequency.value = .05 + i * .023; lg.gain.value = .2; l.connect(lg).connect(v.gain); o.connect(v).connect(low); o.start(); l.start(); o.m = m; return o; });
      tunePad();
    }
    ac.resume();
  } catch {}
}
const ROOTS = [110, 123.5, 98, 130.8, 116.5], root = () => ROOTS[index % ROOTS.length];
function tunePad() { pad?.forEach(o => o.frequency.setTargetAtTime(root() * o.m, ac.currentTime, 1.2)); }
function bell(note, vol, wait = 0) {
  if (!ac || !sound) return;
  const t = ac.currentTime + wait, f = root() * 2 * 2 ** ((Math.floor(note / 5) * 12 + [0, 2, 4, 7, 9][note % 5]) / 12);
  for (const [m, v, len] of [[1, 1, 1.6], [2, .22, .7], [5.4, .06, .15]]) {
    const o = ac.createOscillator(), a = ac.createGain(); o.frequency.value = f * m;
    a.gain.setValueAtTime(0, t); a.gain.linearRampToValueAtTime(vol * v, t + .008); a.gain.exponentialRampToValueAtTime(.0001, t + len);
    o.connect(a); a.connect(out); a.connect(wet); o.start(t); o.stop(t + len + .05);
  }
}
function chime(h) {
  if (!ac || ac.currentTime - lastNote < .05) return; lastNote = ac.currentTime;
  bell(Math.round(clamp(far, 0, 1) * 9) + (h.kind === 'bumper' ? 3 : 0), clamp(h.speed / 30, .1, 1) * (h.kind === 'bumper' ? .16 : .11));
}
document.addEventListener('visibilitychange', () => { try { document.hidden ? ac?.suspend() : ac?.resume(); } catch {} });

/* ---------- scene ---------- */
let gl;
try { gl = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true }); }
catch { $('info').textContent = 'This browser has 3D graphics turned off, so the game can’t start.'; throw new Error('no WebGL'); }
gl.setPixelRatio(Math.min(devicePixelRatio, 2));
gl.autoClear = false;
const scene = new THREE.Scene();
const cam = new THREE.PerspectiveCamera(62, 1, .1, 400), mapCam = new THREE.PerspectiveCamera(30, 2, 1, 2000);
const add = (parent, geo, mat) => { const m = new THREE.Mesh(geo, mat); parent.add(m); return m; };

// Everything shares these, so the mist, the ball's light and the ripples fall on every surface.
const HITS = 6, col = () => ({ value: new THREE.Color() });
const U = { deep: col(), mid: col(), haze: col(), time: { value: 0 }, flat: { value: 0 }, ballAt: { value: new THREE.Vector3() }, lit: { value: 1 },
  shadeAt: { value: new THREE.Vector3() }, shadeR: { value: 0 }, wave: { value: -99 }, spot: { value: new THREE.Vector3() }, spotK: { value: 0 }, ballR: { value: .55 }, hits: { value: Array.from({ length: HITS }, () => new THREE.Vector4(0, 0, 0, -99)) } };
const GLSL = `
  uniform vec3 deep, mid, haze, ballAt, shadeAt; uniform float time, flat_, lit, shadeR, wave; uniform vec3 spot; uniform float spotK, ballR; uniform vec4 hits[${HITS}];
  varying vec3 vW, vN; varying float vD, vS;
  vec3 mist(vec3 c, float k) { return mix(c, haze, (1. - exp(-pow(vD / 46., 1.5))) * k * (1. - flat_)); }
  float ripple() { float a = 0.; for (int i = 0; i < ${HITS}; i++) { float age = time - hits[i].w, d = (distance(vW, hits[i].xyz) - age * 6.) / (.35 + age * .5);
    if (age < 3.) a += exp(-d * d) * exp(-age * 1.7); } return min(a, 1.); }
  float landing() { float d = distance(vW, spot), x = sqrt(max(d * d - ballR * ballR, 0.)), a = (x - .85) / .09, b = x / .5;
    return spotK * min(1., .85 * exp(-a * a) + .55 * exp(-b * b)); }
  float grain() { return (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5) / 110.; }
`.replace(/\bflat_\b/g, 'uFlat');
const VERT = `attribute float along; varying vec3 vW, vN; varying float vD, vS;
  void main() { vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); vS = along;
    vec4 e = viewMatrix * w; vD = length(e.xyz); gl_Position = projectionMatrix * e; }`;
const shared = extra => { const { flat, ...rest } = U; return { ...rest, uFlat: flat, ...extra }; };
const shader = (frag, extra, o) => new THREE.ShaderMaterial({ uniforms: shared(extra), vertexShader: VERT, fragmentShader: 'precision highp float;' + GLSL + frag, extensions: { derivatives: true }, ...o });

const wallMat = () => shader(`void main() {
    float up = normalize(vN).y * .5 + .5;
    vec3 c = mix(deep, mid, .3 + .6 * up);
    c = mix(mix(deep, c, .12 + .88 * smoothstep(3., 24., vD)), mix(mid, haze, .1 + .45 * up), uFlat);
    float w = fwidth(vS), f = abs(fract(vS / 4. - .5) - .5) * 4.;
    float line = (1. - smoothstep(.02, .02 + w * 1.6, f)) * clamp(1.2 - w * .7, 0., 1.);
    float p = (mod(vS - time * 5., 70.) - 35.) / 7.;
    c = mix(c, haze, line * (.16 + .3 * exp(-p * p)) * (1. - .4 * uFlat));
    c = mist(c, 1.);
    float b = distance(vW, ballAt); c = mix(c, haze, .3 * lit * exp(-b * b / 9.));
    float s = distance(vW, shadeAt) / max(shadeR, .01); c = mix(c, deep * .75, .5 * exp(-s * s) * step(.01, shadeR));
    float v = (vS - wave) / 5.; c = mix(c, vec3(1.), .5 * exp(-v * v));
    c = mix(c, mix(haze, vec3(1.), .5), .55 * ripple());
    c = mix(c, vec3(1.), landing()); gl_FragColor = vec4(c + grain(), 1.);
  }`);
// smooth matte object: light from above, a rim of mist, and a glow that can be turned up
const soft = (color, o = {}) => shader(`uniform vec3 color; uniform float glow;
  void main() {
    vec3 n = normalize(vN), v = normalize(cameraPosition - vW); float up = n.y * .5 + .5, rim = pow(1. - max(dot(n, v), 0.), 3.);
    vec3 c = mix(mix(color, deep, .45), mix(color, haze, .22), smoothstep(.1, 1., up));
    c = mix(c, haze, rim * .45); c = mist(c, ${(o.mist ?? .45).toFixed(2)});
    c = mix(c, mix(haze, vec3(1.), .75), clamp(glow, 0., 1.)); c = mix(c, haze, .35 * ripple());
    c = mix(c, vec3(1.), landing()); gl_FragColor = vec4(c + grain(), 1.);
  }`, { color: { value: color.isColor ? color : new THREE.Color(color) }, glow: { value: o.glow || 0 } });
// wall with a hole: "along" is 0 at the hole and 1 at the tunnel
const plateMat = color => shader(`uniform vec3 color;
  void main() {
    vec3 c = mix(mix(color, haze, .5), color, smoothstep(0., .8, vS));
    float w = fwidth(vS), f = abs(fract(vS * 4. - .5) - .5) / 4.; c = mix(c, haze, .16 * (1. - smoothstep(.004, .004 + w * 1.5, f)));
    c = mist(c, .5); float b = distance(vW, ballAt); c = mix(c, haze, .35 * lit * exp(-b * b / 7.));
    c = mix(c, haze, .6 * ripple()); c = mix(c, vec3(1.), landing()); gl_FragColor = vec4(c + grain(), 1.);
  }`, { color: { value: new THREE.Color(color) } }, { side: THREE.DoubleSide });

// soft round light
const puff = document.createElement('canvas'); puff.width = puff.height = 128;
{ const x = puff.getContext('2d'), g = x.createRadialGradient(64, 64, 0, 64, 64, 64); for (const [a, b] of [[0, 1], [.25, .55], [.5, .2], [.75, .05], [1, 0]]) g.addColorStop(a, `rgba(255,255,255,${b})`); x.fillStyle = g; x.fillRect(0, 0, 128, 128); }
const puffTex = new THREE.CanvasTexture(puff);

// the ball: a small lamp with one fine line around it, so you can see it turn
const ballG = new THREE.Group(), ballMat = soft('#ffffff', { glow: .45, mist: 0 }), ball = add(ballG, new THREE.SphereGeometry(1, 48, 32), ballMat);
const seam = add(ball, new THREE.TorusGeometry(1, .028, 8, 64), soft(U.mid.value, { mist: 0 })); seam.rotation.x = 1.1;
const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: puffTex, transparent: true, depthWrite: false, opacity: .55 })); scene.add(ballG, halo);

// slingshot: a thin dark silhouette. x right, y up, -z forward
const sling = new THREE.Group(), stem = soft(U.deep.value, { mist: .2 }), cord = soft(U.haze.value, { mist: 0, glow: .2 }); scene.add(sling);
const TIP = 1.2;
const limb = (pts, r) => add(sling, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(V)), 40, r, 14), stem);
for (const k of [-1, 1]) { limb([[k * TIP, .42, 0], [k * 1.19, -.2, 0], [k * .95, -.95, 0], [k * .4, -1.5, 0], [0, -1.95, 0], [0, -2.3, 0]], .075); add(sling, new THREE.SphereGeometry(.12, 20, 14), stem).position.set(k * TIP, .44, 0); }
limb([[0, -1.9, 0], [0, -3.2, 0], [0, -5.5, 0]], .085);
const UP = new THREE.Vector3(0, 1, 0), bands = [-1, 1].map(k => { const m = add(sling, new THREE.CylinderGeometry(.026, .026, 1, 8), cord); m.userData.k = k; return m; });
const loop = add(sling, new THREE.TorusGeometry(1, .05, 8, 40, Math.PI), cord); loop.rotation.x = Math.PI / 2;
function setBand(z) {        // z: how far the cord is pulled behind the fork
  const r = cfg.ball + .03;
  for (const b of bands) {
    const a = new THREE.Vector3(b.userData.k * TIP, .3, 0), d = new THREE.Vector3(b.userData.k * r, 0, z).sub(a);
    b.position.copy(a).addScaledVector(d, .5); b.scale.set(1, d.length(), 1); b.quaternion.setFromUnitVectors(UP, d.normalize());
  }
  loop.position.set(0, 0, z); loop.scale.setScalar(r);
}

// a soft line that always faces the camera: used for the aim line and the ball's trail
function ribbon(max, width, frag) {
  const g = new THREE.BufferGeometry(), P = new Float32Array(max * 6), D = new Float32Array(max * 6), E = new Float32Array(max * 4), idx = [];
  for (let i = 0; i < max; i++) { E.set([i, -1, i, 1], i * 4); if (i) idx.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2, i * 2 - 1, i * 2 + 1); }
  g.setIndex(idx); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('dir', new THREE.BufferAttribute(D, 3)); g.setAttribute('edge', new THREE.BufferAttribute(E, 2));
  const u = { n: { value: 0 }, width: { value: width }, fade: { value: 1 }, deep: U.deep, haze: U.haze };
  const m = add(scene, g, new THREE.ShaderMaterial({ uniforms: u, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: `attribute vec3 dir; attribute vec2 edge; uniform float width; varying float i, side, near;
      void main() { i = edge.x; side = edge.y; vec4 e = modelViewMatrix * vec4(position, 1.); vec3 d = (modelViewMatrix * vec4(dir, 0.)).xyz, s = cross(d, e.xyz); near = smoothstep(2., 6., -e.z);
        e.xyz += s / max(length(s), 1e-4) * side * width * (1. + length(e.xyz) * .035); gl_Position = projectionMatrix * e; }`,
    fragmentShader: `precision highp float; uniform float n, fade; uniform vec3 deep, haze; varying float i, side, near;
      void main() { float x = abs(side), core = 1. - smoothstep(.3, .5, x), a; ${frag} gl_FragColor = vec4(mix(deep, vec3(1.), core), a * near * fade * (core + (1. - core) * .3 * (1. - smoothstep(.5, 1., x)))); }` }));
  m.frustumCulled = false; let n = 0;
  const put = (A, i, a) => { A.set(a, i * 6); A.set(a, i * 6 + 3); };
  return { mesh: m, u, clear() { n = u.n.value = 0; g.setDrawRange(0, 0); }, add(p) {
    if (n >= max) return; put(P, n, p);
    if (n) { const k = (n - 1) * 6, d = [p[0] - P[k], p[1] - P[k + 1], p[2] - P[k + 2]]; put(D, n, d); if (n === 1) put(D, 0, d); }
    n++; u.n.value = n; g.setDrawRange(0, Math.max(0, n - 1) * 6);
    g.attributes.position.needsUpdate = g.attributes.dir.needsUpdate = true;
  } };
}
const guide = ribbon(160, .085, 'a = .95 * pow(1. - i / max(n, 1.), .7) * smoothstep(0., 3., i);');
const trail = ribbon(700, .075, 'a = .28 + .6 * exp((i - n) / 16.); a *= smoothstep(0., 4., i);');

/* ---------- building a level ---------- */
let lv, world, movers, motes, goalGlow, index = 0;
const SEG = 72;
function place(o, s) { const f = Sim.frame(lv, s); o.position.set(...f.c); o.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(V(f.S), V(f.U), V(f.T).negate())); return o; }

function tubeMesh() {
  const pos = [], along = [], idx = [], n = Math.ceil((lv.goalS + 1) * 2);
  for (let i = 0; i <= n; i++) {
    const s = i / 2 - 1, f = Sim.frame(lv, s);
    for (let j = 0; j < SEG; j++) {
      const th = j / SEG * Math.PI * 2, r = Sim.radius(lv, s, th), x = Math.cos(th) * r, y = Math.sin(th) * r;
      for (let k = 0; k < 3; k++) pos.push(f.c[k] + f.S[k] * x + f.U[k] * y);
      along.push(s);
      if (i < n) { const a = i * SEG + j, b = i * SEG + (j + 1) % SEG, c = a + SEG, d = b + SEG; idx.push(a, b, c, b, d, c); }   // faces inward, so from outside the near side is see-through
    }
  }
  const g = new THREE.BufferGeometry(); g.setIndex(idx);
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('along', new THREE.Float32BufferAttribute(along, 1)); g.computeVertexNormals();
  return new THREE.Mesh(g, wallMat());
}

function plate(q, color) {        // a wall across the tunnel with a round hole that can move
  const G = place(new THREE.Group(), q.s), g = new THREE.BufferGeometry(), RINGS = 6, W = RINGS + 1, arr = new Float32Array((SEG + 1) * W * 3), al = [], idx = [];
  for (let j = 0; j <= SEG; j++) for (let k = 0; k < W; k++) { al.push(k / RINGS); if (j < SEG && k < RINGS) { const a = j * W + k; idx.push(a, a + 1, a + W, a + W, a + 1, a + W + 1); } }
  g.setIndex(idx); g.setAttribute('position', new THREE.BufferAttribute(arr, 3)); g.setAttribute('along', new THREE.Float32BufferAttribute(al, 1));
  add(G, g, plateMat(color)).frustumCulled = false;
  const rim = new THREE.Group(); G.add(rim);
  add(rim, new THREE.TorusGeometry(q.r + .05, .06, 12, 72), soft('#ffffff', { glow: q.goal ? 1 : .55, mist: .2 }));
  if (q.goal) {
    const sky = add(G, new THREE.CircleGeometry(lv.L.r + 3, 48), new THREE.ShaderMaterial({ uniforms: { haze: U.haze }, vertexShader: 'varying vec2 p; void main() { p = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: 'precision highp float; uniform vec3 haze; varying vec2 p; void main() { gl_FragColor = vec4(mix(vec3(1.), haze, smoothstep(.5, 5., length(p)) * .8), 1.); }' })); sky.position.z = -2.5; sky.scale.setScalar(.7);
    goalGlow = add(rim, new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: puffTex, transparent: true, depthWrite: false })); goalGlow.position.z = .15; goalGlow.userData.r = q.r;
  }
  const draw = t => {
    const [hx, hy] = Sim.hole(q, t); rim.position.set(hx, hy, 0);
    for (let j = 0; j <= SEG; j++) {
      const th = j / SEG * Math.PI * 2, c = Math.cos(th), s = Math.sin(th), R = Sim.radius(lv, q.s, th) + .03;
      const ax = hx + c * q.r, ay = hy + s * q.r;
      for (let k = 0; k < W; k++) { const f = k / RINGS, o = (j * W + k) * 3; arr[o] = ax + (c * R - ax) * f; arr[o + 1] = ay + (s * R - ay) * f; }
    }
    g.attributes.position.needsUpdate = true;
  };
  draw(0); if (q.slideX || q.slideY) movers.push(draw);
  return G;
}

function moteCloud() {          // dust in the light: drifts, and is pushed aside by the ball
  const n = 260, pos = [], seed = [], g = new THREE.BufferGeometry();
  for (let i = 0; i < n; i++) { const a = Math.random() * 6.283, r = Math.sqrt(Math.random()) * (lv.L.r - .8); pos.push(...Sim.toWorld(lv, 2 + Math.random() * (lv.goalS - 3), Math.cos(a) * r, Math.sin(a) * r)); seed.push(Math.random()); }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('seed', new THREE.Float32BufferAttribute(seed, 1));
  const m = new THREE.Points(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { time: U.time, ballAt: U.ballAt, still: { value: calm ? 0 : 1 }, px: { value: gl.getPixelRatio() } },
    vertexShader: `attribute float seed; uniform float time, px, still; uniform vec3 ballAt; varying float a;
      void main() { float t = time * still * (.1 + .12 * seed) + seed * 40.; vec3 p = position + vec3(sin(t * 1.3), sin(t), cos(t * .8)) * .55;
        vec3 d = p - ballAt; p += normalize(d + 1e-4) * 1.1 * exp(-dot(d, d) / 3.);
        vec4 e = viewMatrix * vec4(p, 1.); float z = -e.z; a = (.25 + .5 * seed) * smoothstep(.8, 4., z) * (1. - smoothstep(28., 60., z)) * (.7 + .3 * sin(t * 3.));
        gl_PointSize = px * clamp((26. + 34. * seed) / z, 1.5, 11.); gl_Position = projectionMatrix * e; }`,
    fragmentShader: 'precision highp float; varying float a; void main() { float d = length(gl_PointCoord - .5) * 2.; gl_FragColor = vec4(1., 1., 1., a * pow(max(0., 1. - d), 1.4)); }' }));
  m.frustumCulled = false; return m;
}

function load(i, fly = true) {
  index = clamp(i, 0, LEVELS.length - 1);
  const L = LEVELS[index]; store.set('bounce-last', L.id);
  if (world) { scene.remove(world); world.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); }); }
  lv = Sim.build(L); world = new THREE.Group(); movers = []; scene.add(world);
  ['deep', 'mid', 'haze'].forEach((k, j) => { U[k].value.set(L.colors[j]); document.documentElement.style.setProperty('--' + k, L.colors[j]); });
  halo.material.color.set(L.colors[2]).lerp(new THREE.Color('#fff'), .5);
  world.add(tubeMesh(), motes = moteCloud());
  for (const q of lv.gates) world.add(plate(q, q.goal ? new THREE.Color(L.colors[0]).lerp(new THREE.Color(L.colors[1]), .35) : L.colors[3]));
  for (const b of lv.bumpers) {
    const g = new THREE.Group(), mat = soft(L.colors[3]); g.position.set(...Sim.toWorld(lv, b.s, b.x, b.y)); world.add(g);
    const body = add(g, new THREE.SphereGeometry(b.size, 48, 32), mat);
    const echo = place(add(world, new THREE.TorusGeometry(b.size, .025, 8, 64), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false })), b.s); echo.position.copy(g.position);
    b.kick = 0;                                          // 1 on contact, then eases away: it glows and lets a ring go
    movers.push((t, dt) => { b.kick = Math.max(0, b.kick - dt * .9); const k = b.kick; mat.uniforms.glow.value = .85 * k * k; body.scale.setScalar(1 + .1 * k * k * Math.sin(k * 9) + (calm ? 0 : .012 * Math.sin(U.time.value * .9 + b.s)));
      echo.visible = k > 0; echo.scale.setScalar(1 + 1.3 * (1 - k * k)); echo.material.opacity = .8 * k * k; });
  }
  for (const b of lv.bars) {
    const G = place(new THREE.Group(), b.s), arm = new THREE.Group(), mat = soft(L.colors[3]); G.add(arm); world.add(G);
    add(arm, new THREE.CylinderGeometry(b.size, b.size, Sim.radius(lv, b.s, 0) * 2, 28), mat).rotation.z = Math.PI / 2;
    add(arm, new THREE.SphereGeometry(b.size * 1.5, 28, 20), mat);
    movers.push(t => { arm.rotation.z = Sim.barAngle(b, t); });
  }
  U.hits.value.forEach(h => { h.w = -99; }); U.wave.value = -99;
  trail.clear(); clock = 0; tries = 0; lastAim = null; drawn = 0;
  $('win').hidden = true; document.body.classList.remove('won'); say('');
  mapView.box = new THREE.Box3().setFromPoints(lv.P.map(V)); mapView.az = 1.35; mapView.el = .45;
  toAim(); setMap(false); if (ac) tunePad();
  if (fly && !calm) { mode = 'intro'; introT = 0; }
  if (!store.get('bounce-taught-pull')) say('Pull the ball back and let go. It shoots the opposite way.', 60);
}
// change scene behind a veil of colour
let veiled = false;
function through(color, fn, ms = 450) {
  if (veiled) return; veiled = true;
  const v = $('veil'); v.style.background = `var(--${color})`; v.style.transitionDuration = ms + 'ms'; v.classList.add('on');
  setTimeout(() => { fn(); veiled = false; v.style.transitionDuration = ms * 2 + 'ms'; v.classList.remove('on'); }, ms + 30);
}
function info() {
  const L = LEVELS[index], p = progress[L.id];
  $('name').textContent = `${L.id}. ${L.name}`;
  $('info').textContent = `Shots: ${tries}` + (p?.best ? `, best: ${p.best}` : '');
}

/* ---------- game state ---------- */
let mode = 'aim', clock = 0, tries = 0, aim = { yaw: 0, pitch: 0 }, shown = { yaw: 0, pitch: 0 }, lastAim = null, power = clamp(store.get('bounce-power', .75), .1, 1), shot = null, far = 0;
let introT = 0, endT = 0, snapCam = true, recoil = 0, drawn = 0, squash = 0, sayT = 0, trailP = null, trailLen = 0, carry = 0, sinceShot = 9, nextHit = 0, keyAim = false, showPower = 0, camSide = 0, camLean = 1;
const slide = { x: 0, y: 0 };
const mapView = { on: false, az: 1.35, el: .45, box: null };
const spin = new THREE.Quaternion(), dir = new THREE.Vector3(), camPos = new THREE.Vector3(), camLook = new THREE.Vector3(), look = new THREE.Vector3();

function say(t, secs = 2.6) { if (t) $('say').textContent = t; $('say').classList.toggle('on', !!t); sayT = secs; }
function toAim() { mode = 'aim'; shot = null; aim = { yaw: 0, pitch: 0 }; shown = { ...aim }; keyAim = false; drawn = 0; camSide = slide.x = slide.y = 0; snapCam = true; $('reset').hidden = true; info(); }
function shoot() {
  shot = Sim.launch(lv, aim.yaw, aim.pitch, power, cfg, clock);
  lastAim = { ...aim }; shown = { ...aim }; mode = 'fly'; carry = 0; far = 0; tries++; recoil = drawn; sinceShot = 0; ripple(shot.p);
  trail.clear(); trailP = null; trailLen = 0;
  const p = progress[LEVELS[index].id] ??= { shots: 0, wins: 0 }; p.shots++; save(); info();
  store.set('bounce-taught-pull', true); say(''); $('reset').hidden = false;
  bell(0, .08 + .06 * power);
}
function ripple(p) { U.hits.value[nextHit++ % HITS].set(p[0], p[1], p[2], U.time.value); }
function finish(o) {
  $('reset').hidden = true; endT = 0;
  if (o.done !== 'win') { mode = 'miss'; say(far > .97 ? 'So close. It reached the end wall.' : `Missed. It got ${Math.round(far * 100)}% of the way.`); return; }
  mode = 'win';
  const p = progress[LEVELS[index].id]; p.wins++; p.best = Math.min(p.best || 1e9, tries); save(); info();
  [0, 2, 4, 7].forEach((n, i) => bell(n + 3, .13, i * .22));
  document.body.classList.add('won');
}
function showWin() {
  const n = starsFor(tries), last = index === LEVELS.length - 1, h = shot.hits;
  $('winStars').innerHTML = starRow(n); $('winTitle').textContent = tries === 1 ? 'First try' : 'It’s in';
  $('winText').textContent = `${tries} ${tries === 1 ? 'shot' : 'shots'}, ${h} ${h === 1 ? 'bounce' : 'bounces'}.` + (last ? ' That was the last level for now.' : '');
  $('next').textContent = last ? 'All levels' : 'Next level'; $('win').hidden = false; $('next').focus({ preventScroll: true });
}
$('next').onclick = () => index === LEVELS.length - 1 ? openLevels() : through('haze', () => load(index + 1), 700);
$('again').onclick = () => through('haze', () => load(index, false));
const stopShot = () => { if (mode === 'fly') { mode = 'miss'; endT = .7; $('reset').hidden = true; } };
$('reset').onclick = () => { stopShot(); $('view').focus({ preventScroll: true }); };

/* ---------- panels ---------- */
function drawGrid() {
  $('grid').innerHTML = LEVELS.map((L, i) => {
    const p = progress[L.id], c = L.colors, state = p?.wins ? `Best: ${p.best} ${p.best === 1 ? 'shot' : 'shots'}` : p?.shots ? 'Tried' : 'Not played';
    return `<button data-i="${i}" ${i === index ? 'aria-current="true"' : ''}><i style="background:radial-gradient(circle,#fff 12%,${c[2]} 38%,${c[1]} 58%,${c[0]} 72%);color:${c[0]}">${L.id}</i><b>${L.name}</b>${p?.wins ? `<span class="stars" role="img" aria-label="${starsFor(p.best)} of 3 stars">${starRow(starsFor(p.best))}</span>` : ''}<small>${state}</small></button>`;
  }).join('');
  const done = LEVELS.filter(L => progress[L.id]?.wins).length;
  $('total').textContent = `${done} of ${LEVELS.length} beaten. 3 stars for 1 or 2 shots, 2 stars for up to 5.`;
}
function openLevels() { drawGrid(); $('levels').showModal(); }
$('openLevels').onclick = openLevels; $('closeLevels').onclick = () => $('levels').close();
$('grid').onclick = e => { const b = e.target.closest('button'); if (b) { $('levels').close(); through('deep', () => load(+b.dataset.i)); } };
$('openTune').onclick = () => { $('tune').hidden = false; $('closeTune').focus(); };
$('closeTune').onclick = () => { $('tune').hidden = true; $('openTune').focus(); };
function setMap(on) { mapView.on = on; $('map').hidden = on; $('closeMap').hidden = !on; if (on) say(''); }
$('map').onclick = () => setMap(true); $('closeMap').onclick = () => setMap(false);

/* ---------- input ---------- */
// One pull does the aiming. The finger's place is measured from a "straight" point a little below
// where it went down: further down shoots up, right shoots left, and back at the start cancels.
const view = $('view'); let drag = null, keys = {};
const YAW = .9, PITCH = .75, BEND = 1.25;             // widest angles, and how gentle the middle is
const straight = () => clamp(innerHeight * .1, 44, 76), reach = () => clamp(Math.min(innerHeight * .26, innerWidth * .42), 90, 200);
const curve = q => Math.sign(q) * Math.min(1, Math.abs(q)) ** BEND, uncurve = a => Math.sign(a) * Math.abs(a) ** (1 / BEND);
const ballOnScreen = () => { const p = ballG.position.clone().project(cam); return [(p.x + 1) / 2 * innerWidth, (1 - p.y) / 2 * innerHeight]; };
const turn = (y, p) => { aim.yaw = clamp(aim.yaw + y, -YAW, YAW); aim.pitch = clamp(aim.pitch + p, -PITCH, PITCH); };
const pulling = () => drag?.kind === 'pull' && drag.armed;
function pullTo(x, y) {
  const dx = x - drag.x0, dy = y - drag.y0; drag.armed = Math.hypot(dx, dy) > 14; drag.moved ||= drag.armed;
  aim = drag.armed ? { yaw: -YAW * curve(dx / reach()), pitch: PITCH * curve((dy - straight()) / reach()) } : { yaw: 0, pitch: 0 };
}
function setPower(v) { power = clamp(v, .1, 1); $('power').value = Math.round(power * 100); $('powerText').textContent = Math.round(power * 100) + '%'; $('power').style.setProperty('--p', power * 100 + '%'); store.set('bounce-power', power); }
setPower(power);
$('power').addEventListener('input', e => { setPower(e.target.value / 100); showPower = 1.4; });
$('power').addEventListener('pointerup', () => view.focus({ preventScroll: true }));
view.addEventListener('wheel', e => { e.preventDefault(); if (mode === 'aim' && !mapView.on) { setPower(power - Math.sign(e.deltaY) * .02); showPower = 1.4; } }, { passive: false });
view.addEventListener('pointerdown', e => {
  if (drag) return;
  wakeAudio(); view.setPointerCapture(e.pointerId);
  if (mapView.on) { drag = { kind: 'orbit' }; }
  else if (mode === 'intro') { mode = 'aim'; return; }
  else if (mode === 'aim') {
    drag = { kind: 'pull', x0: e.clientX, y0: e.clientY, armed: false, ball: ballOnScreen() }; keyAim = false; aim = { yaw: 0, pitch: 0 }; placeMarks();
  } else return;
  Object.assign(drag, { id: e.pointerId, x: e.clientX, y: e.clientY }); view.style.cursor = 'grabbing';
});
view.addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.id) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY;
  if (drag.kind === 'orbit') { mapView.az -= dx * .006; mapView.el = clamp(mapView.el + dy * .006, -1.4, 1.4); }
  else pullTo(e.clientX, e.clientY);
});
function placeMarks() {          // where "straight" is, and where the last pull ended
  const at = (el, a) => { el.style.transform = `translate(${drag.x0 - uncurve(a.yaw / YAW) * reach()}px,${drag.y0 + straight() + uncurve(a.pitch / PITCH) * reach()}px)`; };
  at($('markMid'), { yaw: 0, pitch: 0 }); $('markLast').hidden = !lastAim; if (lastAim) at($('markLast'), lastAim);
}
const drop = e => {
  if (!drag || e.pointerId !== drag.id) return;
  const d = drag; drag = null; view.style.cursor = '';
  if (d.kind !== 'pull' || mode !== 'aim') return;
  if (e.type === 'pointerup' && d.armed) shoot(); else aim = { yaw: 0, pitch: 0 };
};
view.addEventListener('pointerup', drop); view.addEventListener('pointercancel', drop);
addEventListener('keydown', e => {
  if ($('levels').open || e.target.closest('input') || e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key.toLowerCase(), onButton = e.target.closest('button');
  if (k === 'shift') keys.shift = 1;
  if (k.startsWith('arrow')) { keys[k] = 1; if (mode === 'aim' && !drag && !keyAim) { keyAim = true; aim = { ...(lastAim || aim) }; } e.preventDefault(); }
  else if (k === ' ' && !onButton) { e.preventDefault(); wakeAudio(); if (mode === 'intro') mode = 'aim'; else if (mode === 'aim' && !drag && !e.repeat) shoot(); }
  else if (k === '+' || k === '=' || k === '-') { setPower(power + (k === '-' ? -.02 : .02)); showPower = 1.4; }
  else if (k === 'm') setMap(!mapView.on);
  else if (k === 'r') stopShot();
  else if (k === 'escape') { if (drag?.kind === 'pull') { drag = null; view.style.cursor = ''; aim = { yaw: 0, pitch: 0 }; } else if (keyAim) { keyAim = false; aim = { yaw: 0, pitch: 0 }; } else if (mapView.on) setMap(false); else $('tune').hidden = true; }
});
addEventListener('keyup', e => { delete keys[e.key.toLowerCase()]; });
addEventListener('blur', () => { keys = {}; });

/* ---------- each frame ---------- */
function resize() {
  const w = innerWidth, h = innerHeight; gl.setSize(w, h, false);
  cam.aspect = w / h; cam.fov = clamp(62 * Math.pow(Math.max(1, h / w), .45), 62, 82); cam.updateProjectionMatrix();
}
const sizer = new ResizeObserver(resize); sizer.observe(document.body); resize();

function drawGuide(a) {
  guide.clear(); let land = null;
  let left = lv.L.guide * cfg.guide; if (left < .5) return null;
  const o = Sim.launch(lv, a.yaw, a.pitch, power, cfg, clock);
  let prev = [...o.p], gap = .5;
  for (let i = 0; i < 700 && left > 0 && !o.done; i++) {
    Sim.step(lv, o, cfg);
    const d = Math.hypot(o.p[0] - prev[0], o.p[1] - prev[1], o.p[2] - prev[2]); prev = [...o.p]; left -= d; gap -= d;
    if (o.hit && !land) land = [...o.p];
    if (gap <= 0 || o.hit) { gap = .3; guide.add(o.p); }
  }
  return land;
}

function tick(dt) {
  if (sayT > 0 && (sayT -= dt) <= 0) say('');
  const slow = dt * cfg.speed, r = cfg.ball; sinceShot += dt; U.time.value += dt;
  if (mode === 'aim' && !mapView.on) {
    const f = dt * .22 * (keys.shift ? .3 : 1); if (keyAim) turn(((keys.arrowright || 0) - (keys.arrowleft || 0)) * f, ((keys.arrowup || 0) - (keys.arrowdown || 0)) * f);
  }
  showPower = Math.max(0, showPower - dt);
  { const k = mode === 'aim' ? 1 - Math.exp(-dt * 18) : 1; shown.yaw += (aim.yaw - shown.yaw) * k; shown.pitch += (aim.pitch - shown.pitch) * k; }

  if (mode === 'fly') {
    carry += Math.min(slow, .05);
    while (carry >= Sim.DT && !shot.done) {
      carry -= Sim.DT; Sim.step(lv, shot, cfg); far = Math.max(far, (shot.s - Sim.START) / (lv.goalS - Sim.START));
      if (shot.hit) { chime(shot.hit); if (shot.hit.speed > 2.5) ripple(shot.p); squash = clamp(shot.hit.speed / 30, .1, 1); if (shot.hit.kind === 'bumper') shot.hitBumper.kick = 1; }
      if (trailP) trailLen += Math.hypot(shot.p[0] - trailP[0], shot.p[1] - trailP[1], shot.p[2] - trailP[2]);
      trailP = [...shot.p]; if (trailLen > .35 || shot.hit) { trailLen = 0; trail.add(shot.p); }
    }
    clock = shot.clock + shot.t;
    if (shot.done) finish(shot);
  } else {
    clock += slow;
    if (mode === 'win') {
      const was = endT; endT += dt; if (was < 1.5 && endT >= 1.5) showWin();
      for (let k = 0; k < 3; k++) shot.p[k] += shot.v[k] * dt * .22 * Math.exp(-endT * 2.2);
      U.wave.value = lv.goalS - endT * 26;               // light runs back down the tunnel
    } else if (mode === 'miss') {
      endT += dt; if (endT > .7) through('deep', toAim, 320);
    }
  }
  movers.forEach(f => f(clock, dt));

  // slingshot, band and ball
  const f0 = Sim.frame(lv, Sim.START); place(sling, Sim.START);
  sling.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(shown.pitch, -shown.yaw, 0, 'YXZ')));
  const ready = mode === 'aim' && (pulling() || keyAim);
  drawn += ((ready ? .35 + .65 * power : 0) - drawn) * (1 - Math.exp(-dt * 16));
  const pull = drawn * 2.4;
  setBand(mode === 'aim' ? pull : recoil * Math.exp(-sinceShot * 4.5) * Math.cos(sinceShot * 26) * 1.1);
  dir.set(0, 0, -1).applyQuaternion(sling.quaternion);
  if (shot) {
    ballG.position.set(...shot.p).addScaledVector(dir, -recoil * 2.4 * Math.exp(-sinceShot * 28));
    const v = V(shot.v), sp = v.length();
    if (mode === 'fly' && sp > .1) {
      const axis = new THREE.Vector3(-v.z, 0, v.x).multiplyScalar(-1); if (axis.lengthSq() > .01) spin.premultiply(new THREE.Quaternion().setFromAxisAngle(axis.normalize(), sp / r * slow * .35));
      ballG.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), v.normalize());
    }
    squash = Math.max(0, squash - dt * 4.5);
    const k = clamp(sp / 260, 0, .16) - squash * .24; ballG.scale.set(r * (1 - k * .5), r * (1 - k * .5), r * (1 + k));
  } else { ballG.position.set(...f0.c).addScaledVector(dir, -pull); ballG.quaternion.identity(); ballG.scale.setScalar(r); }
  if (mode === 'miss') ballG.scale.multiplyScalar(Math.max(.001, 1 - (endT / .65) ** 2));
  ball.quaternion.copy(ballG.quaternion).invert().multiply(spin);

  // light around the ball, its shadow on the tunnel floor, and the glow of the goal
  const breath = calm ? 0 : Math.sin(U.time.value * .8), size = ballG.scale.x / r;
  halo.position.copy(ballG.position); halo.scale.setScalar(r * (6.5 + .5 * breath + 2.5 * squash) * size); halo.material.opacity = .5 * size;
  U.ballAt.value.copy(ballG.position); U.ballR.value = r; U.lit.value = size;
  const s = shot ? shot.s : Sim.START, x = shot ? shot.x : 0, F = Sim.frame(lv, s), R = Sim.radius(lv, s, -Math.PI / 2), fx = clamp(x, -R * .9, R * .9), fy = -Math.sqrt(R * R - fx * fx);
  const drop = clamp(((shot ? shot.y : 0) - fy) / (2 * R), 0, 1);
  U.shadeAt.value.set(...F.c).addScaledVector(V(F.S), fx).addScaledVector(V(F.U), fy); U.shadeR.value = mode === 'aim' || mode === 'fly' ? r * (1 + drop * .9) : 0;
  const bloom = mode === 'win' ? 1 - Math.exp(-endT * 1.6) : 0;
  goalGlow.scale.setScalar(goalGlow.userData.r * (5.2 + .35 * breath + 4 * bloom)); goalGlow.material.opacity = .5 + .06 * breath + .4 * bloom;
  trail.u.fade.value += ((mode === 'aim' ? .55 : mode === 'win' ? 0 : 1) - trail.u.fade.value) * (1 - Math.exp(-dt * 3));

  // camera
  let snap = snapCam;
  if (mode === 'intro') {
    introT += dt / 4.2; const q = Math.min(1, introT), e = q * q * (3 - 2 * q), at = lv.goalS - 5 - (lv.goalS - 6.6) * e;
    const a = Sim.frame(lv, at), b = Sim.frame(lv, at + 9); camPos.set(...a.c).addScaledVector(V(a.U), 1); look.set(...b.c); snap = true;
    if (introT >= 1) { mode = 'aim'; snap = false; }
  } else if (shot) {
    const at = clamp(shot.s - 6.5, 1.6, lv.goalS - 7) + (mode === 'win' && !calm ? 2 * (1 - Math.exp(-endT * .8)) : 0), a = Sim.frame(lv, at), b = Sim.frame(lv, at + 10);
    camPos.set(...a.c).addScaledVector(V(a.U), .9); look.set(...b.c).lerp(ballG.position, shot.s > at + 3 ? .5 : 0);
  } else {
    // lean to the side while pulling, so the curve of the shot can be seen; swap sides only for a clear turn
    if (shown.yaw > .18) camLean = -1; else if (shown.yaw < -.18) camLean = 1;
    camSide += ((ready || showPower ? camLean : 0) - camSide) * (1 - Math.exp(-dt * 2.6));
    const a = Sim.frame(lv, 1.4), k = Math.abs(camSide); camPos.set(...a.c).addScaledVector(V(a.U), 2.3 + .2 * k).addScaledVector(V(a.S), camSide * 1.5 * clamp(cam.aspect, .4, 1));
    look.copy(V(f0.c)).addScaledVector(dir, 5).lerp(V(Sim.frame(lv, Sim.START + 6).c), .45);
  }
  if (snap) { cam.position.copy(camPos); camLook.copy(look); snapCam = false; }
  else { const k = 1 - Math.exp(-dt * (mode === 'fly' ? 5.5 : 3.5)); cam.position.lerp(camPos, k); camLook.lerp(look, k); }
  cam.lookAt(camLook);
  if (!calm && !pulling()) { const t = U.time.value; cam.rotateZ(Math.sin(t * .23) * .006); cam.rotateX(Math.sin(t * .31) * .003); }

  // slide the picture so the ball stays under the finger, however the camera moves
  cam.updateProjectionMatrix(); cam.updateMatrixWorld();
  const [bx, by] = ballOnScreen(), hold = pulling() && mode === 'aim', k = 1 - Math.exp(-dt * (hold ? 20 : 4));
  slide.x += ((hold ? drag.ball[0] + drag.x - drag.x0 - bx : 0) - slide.x) * k; slide.y += ((hold ? drag.ball[1] + drag.y - drag.y0 - by : 0) - slide.y) * k;
  cam.projectionMatrix.elements[8] -= slide.x / innerWidth * 2; cam.projectionMatrix.elements[9] += slide.y / innerHeight * 2;
  document.body.classList.toggle('held', hold);
  const live = ready || mode === 'aim' && showPower > 0, seen = live || mode === 'aim' && mapView.on;
  const land = seen ? drawGuide(ready ? aim : lastAim || aim) : (guide.clear(), null);
  if (land) U.spot.value.set(...land); U.spotK.value += ((land ? 1 : 0) - U.spotK.value) * (land ? 1 : 1 - Math.exp(-dt * 8));
  const held = drag?.kind === 'pull' && mode === 'aim';
  $('marks').classList.toggle('on', held); $('side').classList.toggle('off', mode !== 'aim' || mapView.on || veiled);
  $('aimText').classList.toggle('on', live || held && drag.moved);
  if (live || held) {
    const deg = (v, a, b) => { const d = Math.abs(v * 57.3).toFixed(1); return `${d}° ${v < 0 ? a : b}`; }, a = ready ? aim : lastAim || aim;
    $('aimText').textContent = held && !drag.armed ? 'Let go to cancel' : `${deg(a.yaw, 'left', 'right')}, ${deg(a.pitch, 'down', 'up')}`;
  }
}

function drawMap(x, y, w, h, zoom) {
  mapCam.aspect = w / h; mapCam.updateProjectionMatrix();
  const c = mapView.box.getCenter(new THREE.Vector3()), size = mapView.box.getSize(new THREE.Vector3()), t = Math.tan(mapCam.fov * Math.PI / 360);
  const d = Math.max((size.z + 8) / 2 / (t * mapCam.aspect), (Math.max(size.x, size.y) + 12) / 2 / t) * 1.08;
  mapCam.position.set(Math.sin(mapView.az) * Math.cos(mapView.el), Math.sin(mapView.el), Math.cos(mapView.az) * Math.cos(mapView.el)).multiplyScalar(d).add(c); mapCam.lookAt(c);
  U.flat.value = 1; motes.visible = false; ballG.scale.multiplyScalar(zoom); halo.scale.multiplyScalar(zoom * .7);
  gl.setViewport(x, y, w, h); gl.setScissor(x, y, w, h); gl.setScissorTest(true);
  if (mapView.on) { gl.setClearColor(lv.L.colors[0]); gl.clear(); } else gl.clearDepth();      // the small map floats over the scene
  gl.render(scene, mapCam); gl.setScissorTest(false);
  U.flat.value = 0; motes.visible = true; ballG.scale.multiplyScalar(1 / zoom); halo.scale.multiplyScalar(1 / (zoom * .7));
}
let then = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(.05, (now - then) / 1000); then = now;
  tick(dt);
  const w = innerWidth, h = innerHeight;
  if (mapView.on) { drawMap(0, 0, w, h, 1.7); return; }
  gl.setViewport(0, 0, w, h); gl.setClearColor(lv.L.colors[2]); gl.clear(); gl.render(scene, cam);
  const b = $('map').getBoundingClientRect(); if ($('tune').hidden && b.width && mode !== 'win') drawMap(b.left, h - b.bottom, b.width, b.height, 3);
}

// open on the last level played
load(Math.max(0, LEVELS.findIndex(L => L.id === store.get('bounce-last', 1))));
requestAnimationFrame(t => { then = t; frame(t); $('veil').classList.remove('on'); });
window.game = { load, get mode() { return mode; }, get shot() { return shot; }, get progress() { return progress; }, set(y, p) { aim.yaw = y; aim.pitch = p; }, fire(w) { mode = 'aim'; power = w; shoot(); }, get aim() { return aim; }, ballOnScreen };
}
