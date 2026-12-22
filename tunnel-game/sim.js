// Physics only: no drawing in here, so levels can be tested outside the browser.
(function (g) {
  const DT = 1 / 240, STEP = 0.25, START = 7, GOAL_GAP = 3;
  const DEFAULTS = { bounce: 0.88, gravity: 9, power: 40, ball: 0.55, guide: 1, speed: 0.85 };
  const hyp = Math.hypot, clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  // Level data -> sampled centre line with a side/up/forward frame at each sample.
  function build(L) {
    const pts = L.path.map(p => [p[0], p[1], -p[2]]);
    const at = i => pts[clamp(i, 0, pts.length - 1)];
    const fine = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = i ? at(i - 1) : pts[0].map((v, k) => 2 * v - pts[1][k]);
      const b = at(i), c = at(i + 1);
      const d = i + 2 < pts.length ? at(i + 2) : c.map((v, k) => 2 * v - b[k]);
      for (let n = 0; n < 200; n++) {
        const t = n / 200, t2 = t * t, t3 = t2 * t;
        fine.push([0, 1, 2].map(k => 0.5 * (2 * b[k] + (c[k] - a[k]) * t +
          (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t2 + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t3)));
      }
    }
    fine.push(at(pts.length - 1));
    const P = [fine[0]];
    let left = STEP;
    for (let i = 1; i < fine.length; i++) {
      let a = fine[i - 1]; const b = fine[i];
      let d = hyp(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      while (d >= left) {
        const f = left / d;
        a = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
        P.push(a); d -= left; left = STEP;
      }
      left -= d;
    }
    const n = P.length, T = [], S = [], U = [];
    for (let i = 0; i < n; i++) {
      const a = P[Math.max(0, i - 1)], b = P[Math.min(n - 1, i + 1)];
      const t = norm([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
      const s = norm([-t[2], 0, t[0]]);           // t x worldUp
      T.push(t); S.push(s); U.push(cross(s, t));
    }
    const len = (n - 1) * STEP;
    const lv = { L, P, T, S, U, n, len, goalS: len - GOAL_GAP };
    const abs = f => START + 4 + f * (lv.goalS - START - 4);   // 0 = just past the sling, 1 = goal
    lv.pinch = (L.pinch || []).map(p => ({ s: abs(p.at), w: p.w || 5, a: p.a }));
    lv.gates = (L.gates || []).map(q => ({ ...q, s: abs(q.at) }));
    lv.goal = { x: 0, y: 0, ...L.goal, s: lv.goalS, goal: true };
    lv.gates.push(lv.goal);
    lv.bumpers = (L.bumpers || []).map(q => ({ size: 0.9, ...q, s: abs(q.at) }));
    lv.bars = (L.bars || []).map(q => ({ size: 0.28, angle: 0, spin: 0, ...q, s: abs(q.at) }));
    return lv;
  }

  function norm(v) { const l = hyp(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }
  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }

  function frame(lv, s) {
    const f = clamp(s / STEP, 0, lv.n - 1.001), i = Math.floor(f), t = f - i;
    const mix = A => { const a = A[i], b = A[i + 1]; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; };
    const c = mix(lv.P), T = norm(mix(lv.T)), over = s - clamp(s, 0, lv.len);
    if (over) for (let k = 0; k < 3; k++) c[k] += T[k] * over;
    return { c, T, S: norm(mix(lv.S)), U: norm(mix(lv.U)) };
  }
  function toWorld(lv, s, x, y) {
    const f = frame(lv, s);
    return [0, 1, 2].map(k => f.c[k] + f.S[k] * x + f.U[k] * y);
  }

  // Wall distance from the centre line at length s and angle th.
  function radius(lv, s, th) {
    const L = lv.L;
    let r = L.r;
    for (const p of lv.pinch) { const d = (s - p.s) / p.w; r += p.a * Math.exp(-(d * d)); }
    if (L.ripple) {
      const e = clamp((s - START - 1) / 8, 0, 1) * clamp((lv.goalS - s) / 5, 0, 1);
      r += L.ripple.a * e * Math.sin(L.ripple.k * th + L.ripple.twist * s);
    }
    return r;
  }

  // Where moving things are at time t.
  const hole = (q, t) => [q.x + (q.slideX || 0) * Math.sin((q.rate || 1) * t), q.y + (q.slideY || 0) * Math.sin((q.rate || 1) * t)];
  const barAngle = (q, t) => q.angle + q.spin * t;

  function launch(lv, yaw, pitch, power, cfg, clock) {
    const f = frame(lv, START), v = cfg.power * (0.25 + 0.75 * power);
    const cp = Math.cos(pitch), a = Math.sin(yaw) * cp, b = Math.sin(pitch), c = Math.cos(yaw) * cp;
    const dir = [0, 1, 2].map(k => f.S[k] * a + f.U[k] * b + f.T[k] * c);
    return { p: [...f.c], v: dir.map(k => k * v), s: START, x: 0, y: 0, t: 0, clock: clock || 0, slow: 0, hits: 0, hit: null, done: null };
  }

  function bounce(o, nx, ny, nz, e, sx, sy, sz, kind) {     // n points out of the surface, toward the ball
    const v = o.v, vn = (v[0] - sx) * nx + (v[1] - sy) * ny + (v[2] - sz) * nz;
    if (vn >= 0) return;
    const j = -(1 + (vn > -0.5 ? 0 : e)) * vn;
    v[0] += j * nx; v[1] += j * ny; v[2] += j * nz;
    if (vn < -1.5) { o.hits++; o.hit = { kind, speed: -vn }; }
  }

  function step(lv, o, cfg) {
    const p = o.p, v = o.v, r = cfg.ball, e = cfg.bounce;
    o.hit = null; o.t += DT;
    const time = o.clock + o.t;
    v[1] -= cfg.gravity * (lv.L.gravity ?? 1) * DT;
    for (let k = 0; k < 3; k++) p[k] += v[k] * DT;

    // nearest point on the centre line, searching only near the last one
    let best = 1e9, bi = 0; const h = Math.round(o.s / STEP);
    for (let i = Math.max(0, h - 8); i <= Math.min(lv.n - 1, h + 8); i++) {
      const q = lv.P[i], d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
      if (d < best) { best = d; bi = i; }
    }
    const q = lv.P[bi], tq = lv.T[bi];
    o.s = bi * STEP + (p[0] - q[0]) * tq[0] + (p[1] - q[1]) * tq[1] + (p[2] - q[2]) * tq[2];
    const f = frame(lv, o.s), { c, T, S, U } = f;
    const dx = p[0] - c[0], dy = p[1] - c[1], dz = p[2] - c[2];
    let x = dx * S[0] + dy * S[1] + dz * S[2], y = dx * U[0] + dy * U[1] + dz * U[2];

    // tunnel wall
    const rho = hyp(x, y), th = Math.atan2(y, x), R = radius(lv, o.s, th);
    if (rho > R - r && rho > 0.01) {
      const cs = x / rho, sn = y / rho;
      const Rs = (radius(lv, o.s + 0.05, th) - radius(lv, o.s - 0.05, th)) / 0.1;
      const Rt = (radius(lv, o.s, th + 0.02) - radius(lv, o.s, th - 0.02)) / 0.04 / rho;
      const a = cs + Rt * sn, b = sn - Rt * cs;
      const n = norm([0, 1, 2].map(k => -(S[k] * a + U[k] * b - T[k] * Rs)));
      bounce(o, n[0], n[1], n[2], e, 0, 0, 0, 'wall');
      const push = rho - (R - r);
      for (let k = 0; k < 3; k++) p[k] -= (S[k] * cs + U[k] * sn) * push;
      x -= cs * push; y -= sn * push;
      const drag = 1 - 0.12 * DT; v[0] *= drag; v[1] *= drag; v[2] *= drag;
    }

    // plates with a hole (the goal is one of them)
    for (const g of lv.gates) {
      const ds = o.s - g.s;
      if (g.goal && ds > r * 0.5) { o.done = 'win'; break; }
      if (Math.abs(ds) > r + 0.2) continue;
      const H = hole(g, time), qx = x - H[0], qy = y - H[1], d = hyp(qx, qy) || 1e-6;
      const cr = Math.max(d, g.r), cs = clamp(ds, -0.12, 0.12);
      let nr = d - cr, ns = ds - cs, l = hyp(nr, ns);
      if (l >= r) continue;
      if (l < 1e-6) { nr = 0; ns = Math.sign(ds - v[0] * T[0] * DT - v[1] * T[1] * DT - v[2] * T[2] * DT) || -1; l = 1; }
      nr /= l; ns /= l;
      const a = nr * qx / d, b = nr * qy / d;
      const n = [0, 1, 2].map(k => S[k] * a + U[k] * b + T[k] * ns);
      bounce(o, n[0], n[1], n[2], e, 0, 0, 0, g.goal ? 'rim' : 'plate');
      const push = Math.max(0, r - (l === 1 && nr === 0 ? Math.abs(ds - cs) : l));
      for (let k = 0; k < 3; k++) p[k] += n[k] * push;
    }

    for (const b of lv.bumpers) {
      if (Math.abs(o.s - b.s) > b.size + r + 1) continue;
      const w = b.w || (b.w = toWorld(lv, b.s, b.x, b.y));
      const ax = p[0] - w[0], ay = p[1] - w[1], az = p[2] - w[2], d = hyp(ax, ay, az) || 1e-6;
      if (d >= b.size + r) continue;
      bounce(o, ax / d, ay / d, az / d, Math.min(1.2, e + 0.2), 0, 0, 0, 'bumper');
      o.hitBumper = o.hit && b;
      const push = (b.size + r - d) / d; p[0] += ax * push; p[1] += ay * push; p[2] += az * push;
    }

    for (const b of lv.bars) {
      if (Math.abs(o.s - b.s) > b.size + r + 1) continue;
      const F = b.f || (b.f = frame(lv, b.s)), an = barAngle(b, time), ca = Math.cos(an), sa = Math.sin(an);
      const D = [0, 1, 2].map(k => F.S[k] * ca + F.U[k] * sa);
      const rel = [p[0] - F.c[0], p[1] - F.c[1], p[2] - F.c[2]];
      const u = clamp(rel[0] * D[0] + rel[1] * D[1] + rel[2] * D[2], b.half ? 0 : -9, 9);
      const n = [0, 1, 2].map(k => rel[k] - D[k] * u), d = hyp(n[0], n[1], n[2]) || 1e-6;
      if (d >= b.size + r) continue;
      const sp = b.spin * u, V = [0, 1, 2].map(k => (F.U[k] * ca - F.S[k] * sa) * sp);
      bounce(o, n[0] / d, n[1] / d, n[2] / d, e, V[0], V[1], V[2], 'bar');
      const push = (b.size + r - d) / d; for (let k = 0; k < 3; k++) p[k] += n[k] * push;
    }

    const sp = hyp(v[0], v[1], v[2]);
    if (sp > 70) for (let k = 0; k < 3; k++) v[k] *= 70 / sp;
    o.x = x; o.y = y;
    o.slow = sp < 1.2 ? o.slow + DT : 0;
    if (!o.done && (o.s < 0.5 || o.slow > 0.8 || o.t > 16)) o.done = o.s < 0.5 ? 'back' : 'stop';
    return o;
  }

  g.Sim = { DT, START, DEFAULTS, build, frame, toWorld, radius, hole, barAngle, launch, step };
})(typeof window === 'undefined' ? globalThis : window);
