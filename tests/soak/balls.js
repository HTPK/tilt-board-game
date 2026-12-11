// Compare ball presets at their usual size. Usage: node tests/soak/balls.js [N]
const Sim = require('../../sim.js');
const layout = require('../../layout.js');
const N = +(process.argv[2] || 1000);
const HOLES = layout.holes.map(h => h.id).sort();
const policies = [
  { type: 'aim', skill: 'novice', target: 'A', name: 'novice>A' },
  { type: 'aim', skill: 'average', target: 'A', name: 'average>A' },
  { type: 'aim', skill: 'expert', target: 'A', name: 'expert>A' },
  { type: 'aim', skill: 'average', target: 'D', name: 'average>D' },
];
let ci = 0, bad = 0;
for (const pol of policies) {
  console.log(`\n### ${pol.name} (N=${N}, share %)\n`);
  console.log(`| ball | cm | g | ${HOLES.join(' | ')} | fall | timeout | median s |`);
  console.log(`|---|---:|---:|${HOLES.map(() => '---:').join('|')}|---:|---:|---:|`);
  for (const key of Object.keys(Sim.BALLS)) {
    const b = Sim.BALLS[key], field = Sim.buildField(layout, b.d, pol.target), c = {}, dur = [];
    ci++;
    for (let i = 0; i < N; i++) {
      const r = Sim.simulate(layout, { seed: ci * 1000003 + i + 1, ballD: b.d, ballType: key, policy: pol, field });
      c[r.outcome] = (c[r.outcome] || 0) + 1; dur.push(r.duration); if (r.nan) bad++;
    }
    dur.sort((x, y) => x - y);
    const p = k => (100 * (c[k] || 0) / N).toFixed(1);
    console.log(`| ${key} | ${b.d} | ${Sim.ballMass(key, b.d).toFixed(1)} | ${HOLES.map(p).join(' | ')} | ${p('fall')} | ${p('timeout')} | ${dur[N >> 1].toFixed(1)} |`);
  }
}
console.log(`\nnan runs: ${bad}`);
