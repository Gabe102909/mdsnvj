// Fires many shots at each level. All levels at once: seq 10 | xargs -P4 -n1 node check-levels.js
require('./sim.js'); require('./levels.js');
const cfg = Sim.DEFAULTS, N = 5000;
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const only = process.argv.slice(2).map(Number);
for (const L of LEVELS.filter(l => !only.length || only.includes(l.id))) {
  const lv = Sim.build(L); let win = 0, bad = 0, time = 0, hits = 0, firm = 0, back = 0; const wins = [];
  const fire = (y, p, w, c) => { const o = Sim.launch(lv, y, p, w, cfg, c); while (!o.done) Sim.step(lv, o, cfg);
    if (!o.p.every(Number.isFinite) || Math.hypot(o.x, o.y) > L.r + 3) bad++; return o; };
  for (let i = 0; i < N; i++) {
    const a = [(rnd() - .5) * 1.0, (rnd() - .5) * 1.0, .3 + .7 * rnd(), rnd() * 6], o = fire(...a);
    if (o.done === 'win') { win++; time += o.t; hits += o.hits; wins.push(a); } if (o.done === 'back') back++;
  }
  // of the winning shots, how many still win if the aim is off by about half a degree
  let n = 0; for (const a of wins.slice(0, 150)) for (const d of [-.008, .008]) { n++; if (fire(a[0] + d, a[1] + d, a[2], a[3]).done === 'win') firm++; }
  console.log(`${String(L.id).padStart(2)} ${L.name.padEnd(14)} win ${(100 * win / N).toFixed(1)}%  forgiving ${(100 * firm / n).toFixed(0)}%  back ${(100*back/N).toFixed(0)}%  time ${(time / win).toFixed(1)}s  bounces ${(hits / win).toFixed(1)}  length ${lv.len.toFixed(0)}  broken ${bad}`);
}
