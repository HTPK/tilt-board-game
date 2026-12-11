// Monte Carlo runner. Usage: node tests/soak/run.js --n 1000 --out tests/soak/2026-12-10 [--trial]
const fs = require('fs');
const path = require('path');
const Sim = require('../../sim.js');
const layout = require('../../layout.js');

const arg = (name, def) => { const i = process.argv.indexOf('--' + name); return i < 0 ? def : (process.argv[i + 1] ?? true); };
const trial = process.argv.includes('--trial');
const N = trial ? 3 : +arg('n', 1000);
const outDir = path.resolve(arg('out', path.join(__dirname, 'out')));
fs.mkdirSync(outDir, { recursive: true });

const BALLS = [2.5, 3.0, 3.5, 4.0, 4.5];
const policies = [{ type: 'random', name: 'random' }];
for (const target of ['A', 'B', 'C', 'D']) for (const skill of ['novice', 'average', 'expert'])
  policies.push({ type: 'aim', skill, target, name: skill + '>' + target });

const VARIANTS = {
  base: {},
  'capture0.3': { captureK: 0.3 },
  'capture1.0': { captureK: 1.0 },
  bouncy: { pegE: 0.8, wallE: 0.7, rollFactor: 0.6 },   // ping-pong-like hollow ball
  'tilt20': { maxTiltDeg: 20 },
};

const configs = [];
for (const ballD of BALLS) for (const policy of policies) configs.push({ variant: 'base', ballD, policy });
for (const v of Object.keys(VARIANTS)) if (v !== 'base')
  for (const policy of policies.filter(p => ['random', 'novice>A', 'average>A', 'expert>A'].includes(p.name)))
    configs.push({ variant: v, ballD: 4.0, policy });

const runsFile = path.join(outDir, trial ? 'trial.jsonl' : 'runs.jsonl');
const progFile = path.join(outDir, 'progress.txt');
const fd = fs.openSync(runsFile, 'w');
const total = configs.length * N, t0 = Date.now();
let done = 0;
const fields = {};
configs.forEach((c, ci) => {
  let field = null;
  if (c.policy.type === 'aim') {
    const key = c.ballD + '|' + c.policy.target;
    field = fields[key] || (fields[key] = Sim.buildField(layout, c.ballD, c.policy.target));
  }
  let buf = '';
  for (let i = 0; i < N; i++) {
    const seed = ci * 1000003 + i + 1;
    let rec;
    try {
      const r = Sim.simulate(layout, { seed, ballD: c.ballD, policy: c.policy, phys: VARIANTS[c.variant], field });
      rec = { seed, variant: c.variant, ballD: c.ballD, policy: c.policy.name, outcome: r.outcome, duration: r.duration,
        pegHits: r.pegHits, wallHits: r.wallHits, skips: r.skips, maxSpeed: r.maxSpeed, stuck: r.stuck, nan: r.nan, error: null };
    } catch (e) {
      rec = { seed, variant: c.variant, ballD: c.ballD, policy: c.policy.name, outcome: 'error', error: String(e && e.stack || e) };
    }
    buf += JSON.stringify(rec) + '\n';
    done++;
  }
  fs.writeSync(fd, buf);
  fs.writeFileSync(progFile, `${done} / ${total} runs done (${((Date.now() - t0) / 1000).toFixed(0)} s elapsed)\n`);
});
fs.closeSync(fd);
console.log(`${done} runs -> ${runsFile} in ${((Date.now() - t0) / 1000).toFixed(1)} s (${configs.length} configs x ${N})`);
