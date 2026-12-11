// Aggregate runs.jsonl -> markdown tables. Usage: node tests/soak/aggregate.js tests/soak/2026-12-10
const fs = require('fs');
const path = require('path');
const { wilson } = require('../../sim.js');
const layout = require('../../layout.js');

const dir = path.resolve(process.argv[2] || path.join(__dirname, 'out'));
const runs = fs.readFileSync(path.join(dir, 'runs.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
const HOLES = layout.holes.map(h => h.id).sort();
const COLS = [...HOLES, 'fall', 'timeout'];
const out = [];
const p = (s = '') => out.push(s);
const pct = (k, n) => (100 * k / n).toFixed(1);

const groups = new Map();
for (const r of runs) {
  const key = [r.variant, r.ballD, r.policy].join('|');
  if (!groups.has(key)) groups.set(key, { variant: r.variant, ballD: r.ballD, policy: r.policy, n: 0, c: {}, dur: [], stuck: 0, nan: 0, error: 0, skips: 0, seeds: {} });
  const g = groups.get(key);
  g.n++; g.c[r.outcome] = (g.c[r.outcome] || 0) + 1;
  if (r.duration != null) g.dur.push(r.duration);
  for (const f of ['stuck', 'nan']) if (r[f]) { g[f]++; g.seeds[f] = g.seeds[f] || r.seed; }
  if (r.error) { g.error++; g.seeds.error = g.seeds.error || r.seed; }
  if (r.outcome === 'timeout') g.seeds.timeout = g.seeds.timeout || r.seed;
  g.skips += r.skips || 0;
}
const G = [...groups.values()];
G.forEach(g => g.dur.sort((a, b) => a - b));
const q = (g, f) => g.dur.length ? g.dur[Math.min(g.dur.length - 1, Math.floor(g.dur.length * f))].toFixed(1) : '-';

p(`# Soak result (${runs.length} runs, ${G.length} configs, N per config = ${G[0].n})`);
p();
p('## 1. Health buckets');
p();
p('| bucket | runs | configs affected | example (variant / ball / policy / seed) |');
p('|---|---:|---:|---|');
for (const b of ['error', 'nan', 'stuck', 'timeout']) {
  const cnt = g => b === 'timeout' ? (g.c.timeout || 0) : g[b];
  const hit = G.filter(g => cnt(g) > 0);
  const ex = hit.sort((a, c) => cnt(c) - cnt(a))[0];
  p(`| ${b} | ${hit.reduce((s, g) => s + cnt(g), 0)} | ${hit.length} | ${ex ? `${ex.variant} / ${ex.ballD} / ${ex.policy} / ${ex.seeds[b]} (${cnt(ex)} in this config)` : '-'} |`);
}
p();
const n0 = G[0].n, w = wilson(n0 / 2, n0);
p(`95% CI half-width at N=${n0}: at most +-${(50 * (w[1] - w[0])).toFixed(1)} points (at 50%), about +-${(50 * (wilson(n0 * 0.05, n0)[1] - wilson(n0 * 0.05, n0)[0])).toFixed(1)} points near 5%.`);

function table(title, rows, label) {
  p(); p('## ' + title); p();
  p(`| ${label} | ${COLS.join(' | ')} | median s | p90 s | skips/run |`);
  p(`|---|${COLS.map(() => '---:').join('|')}|---:|---:|---:|`);
  for (const g of rows) p(`| ${g._label} | ${COLS.map(c => pct(g.c[c] || 0, g.n)).join(' | ')} | ${q(g, 0.5)} | ${q(g, 0.9)} | ${(g.skips / g.n).toFixed(2)} |`);
}
const POL = ['random', ...['A', 'B', 'C', 'D'].flatMap(t => ['novice', 'average', 'expert'].map(s => s + '>' + t))];
const balls = [...new Set(G.filter(g => g.variant === 'base').map(g => g.ballD))].sort((a, b) => a - b);
const get = (v, b, pol) => groups.get([v, b, pol].join('|'));

for (const pol of ['random', 'novice>A', 'average>A', 'expert>A'])
  table(`2. Ball size sweep, policy = ${pol} (share % per hole)`, balls.map(b => Object.assign(get('base', b, pol), { _label: b.toFixed(1) + ' cm' })), 'ball');

for (const b of balls)
  table(`3. All policies, ball = ${b.toFixed(1)} cm (share % per hole)`, POL.map(pol => Object.assign(get('base', b, pol), { _label: pol })), 'policy');

p(); p('## 4. Hit rate on the hole the player aimed at (%, 95% CI)'); p();
p(`| policy | ${balls.map(b => b.toFixed(1) + ' cm').join(' | ')} |`);
p(`|---|${balls.map(() => '---:').join('|')}|`);
for (const pol of POL.slice(1)) {
  const cls = pol.split('>')[1];
  p(`| ${pol} | ${balls.map(b => {
    const g = get('base', b, pol), k = HOLES.filter(h => h[0] === cls).reduce((s, h) => s + (g.c[h] || 0), 0), ci = wilson(k, g.n);
    return `${pct(k, g.n)} (${(100 * ci[0]).toFixed(1)}-${(100 * ci[1]).toFixed(1)})`;
  }).join(' | ')} |`);
}

p(); p('## 5. Twin holes: is one of the pair favoured? (share %, all aim policies pooled per ball)'); p();
p('| ball | C1 | C2 | D1 | D2 |'); p('|---|---:|---:|---:|---:|');
for (const b of balls) {
  const gs = POL.slice(1).map(pol => get('base', b, pol)), n = gs.reduce((s, g) => s + g.n, 0);
  p(`| ${b.toFixed(1)} cm | ${['C1', 'C2', 'D1', 'D2'].map(h => pct(gs.reduce((s, g) => s + (g.c[h] || 0), 0), n)).join(' | ')} |`);
}

const variants = [...new Set(G.map(g => g.variant))];
for (const pol of ['random', 'novice>A', 'average>A', 'expert>A'])
  table(`6. Sensitivity to physics assumptions, ball 4.0 cm, policy = ${pol}`, variants.filter(v => get(v, 4, pol)).map(v => Object.assign(get(v, 4, pol), { _label: v })), 'variant');

p(); p('## 7. Layout facts (computed from layout.js)'); p();
p('| hole | diameter cm | area share % | distance from START cm |'); p('|---|---:|---:|---:|');
const area = layout.holes.reduce((s, h) => s + h.d * h.d, 0);
for (const h of [...layout.holes].sort((a, b) => a.id < b.id ? -1 : 1))
  p(`| ${h.id} | ${h.d} | ${(100 * h.d * h.d / area).toFixed(1)} | ${Math.hypot(h.x - layout.start.x, h.y - layout.start.y).toFixed(0)} |`);

const text = out.join('\n') + '\n';
fs.writeFileSync(path.join(dir, 'report.md'), text);
process.stdout.write(text);
