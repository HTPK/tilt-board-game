// Tilt-board ball game simulator. Units: cm, seconds. Origin = top-left of the board, y grows toward START.
// Works both in Node (require) and in the browser (window.KeihinSim).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.KeihinSim = factory();
})(this, function () {
  'use strict';
  var G = 981;

  // ---------- seeded RNG ----------
  function makeRng(seed) {
    var a = seed >>> 0, spare = null;
    function u() {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    function n() {
      if (spare !== null) { var s = spare; spare = null; return s; }
      var r = Math.sqrt(-2 * Math.log(1 - u())), th = 2 * Math.PI * u();
      spare = r * Math.sin(th);
      return r * Math.cos(th);
    }
    return { u: u, n: n };
  }

  // ---------- parameters ----------
  var DEFAULT_PHYS = {
    rollFactor: 5 / 7,  // solid ball rolling without slipping (hollow ball: 3/5)
    crr: 0.015,         // rolling resistance coefficient
    wallE: 0.4,         // restitution against the frame
    pegE: 0.5,          // restitution against obstacles
    captureK: 0.5,      // ball is captured once it has dropped captureK * radius while unsupported
    rimLoss: 0.8,       // speed kept after skipping over a hole
    maxTiltDeg: 12,     // how far a person tilts the board
    dt: 1 / 480,
    timeLimit: 60,
  };

  // Ball presets. d = usual diameter (cm). Mass does not change how fast a ball rolls down a slope;
  // what differs between balls is hollow vs solid (rollFactor), bounce (pegE / wallE) and rolling resistance (crr).
  // The physics values are estimates, not measurements.
  var BALLS = {
    pingpong:  { name: 'ピンポン玉',     d: 4.0, hollow: true, refMass: 2.7, refD: 4.0, phys: { rollFactor: 0.6, pegE: 0.8, wallE: 0.7, crr: 0.02 } },
    marble:    { name: 'ビー玉',         d: 2.5, density: 2.5, phys: { rollFactor: 5 / 7, pegE: 0.6, wallE: 0.5, crr: 0.01 } },
    superball: { name: 'スーパーボール', d: 2.7, density: 1.0, phys: { rollFactor: 5 / 7, pegE: 0.85, wallE: 0.8, crr: 0.03 } },
    golf:      { name: 'ゴルフボール',   d: 4.3, density: 1.1, phys: { rollFactor: 5 / 7, pegE: 0.65, wallE: 0.55, crr: 0.015 } },
    wood:      { name: '木の球',         d: 3.0, density: 0.7, phys: { rollFactor: 5 / 7, pegE: 0.5, wallE: 0.4, crr: 0.02 } },
    steel:     { name: '鉄球',           d: 2.5, density: 7.8, phys: { rollFactor: 5 / 7, pegE: 0.5, wallE: 0.4, crr: 0.008 } },
  };
  function ballMass(type, d) { // grams
    var b = BALLS[type];
    if (b.hollow) return b.refMass * (d / b.refD) * (d / b.refD);
    return b.density * 4 / 3 * Math.PI * Math.pow(d / 2, 3);
  }

  // Player models. delay = reaction time, kp = how hard they correct, noiseDeg = hand wobble (1 sigma),
  // cruise = speed they let the ball reach (cm/s), lag = board inertia time constant,
  // look = how far ahead (s) they read the route. kp * (delay + lag) must stay well under 1.5 or the player over-corrects wildly.
  var SKILLS = {
    novice:  { delay: 0.45, kp: 2.0, noiseDeg: 3.0, cruise: 60, lag: 0.20, look: 0.20 },
    average: { delay: 0.30, kp: 2.4, noiseDeg: 1.8, cruise: 45, lag: 0.15, look: 0.35 },
    expert:  { delay: 0.20, kp: 2.5, noiseDeg: 0.8, cruise: 30, lag: 0.12, look: 0.50 },
  };
  var RANDOM_PLAYER = { noiseDeg: 5.0, lag: 0.15 }; // no aiming at all: board just wobbles

  // ---------- navigation field (which way a player would steer from each spot) ----------
  function Heap() { this.k = []; this.v = []; }
  Heap.prototype.push = function (key, val) {
    var k = this.k, v = this.v, i = k.length; k.push(key); v.push(val);
    while (i > 0) { var p = (i - 1) >> 1; if (k[p] <= key) break; k[i] = k[p]; v[i] = v[p]; i = p; }
    k[i] = key; v[i] = val;
  };
  Heap.prototype.pop = function () {
    var k = this.k, v = this.v, topV = v[0], topK = k[0], lk = k.pop(), lv = v.pop(), n = k.length;
    if (n > 0) {
      var i = 0;
      for (;;) {
        var c = 2 * i + 1; if (c >= n) break;
        if (c + 1 < n && k[c + 1] < k[c]) c++;
        if (k[c] >= lk) break;
        k[i] = k[c]; v[i] = v[c]; i = c;
      }
      k[i] = lk; v[i] = lv;
    }
    return [topK, topV];
  };

  // targetCls: hole class ('A'..'D') or hole id. Returns steering directions on a 1 cm grid.
  function buildField(layout, ballD, target) {
    var W = layout.board.w, H = layout.board.h, r = ballD / 2, pr = layout.pegD / 2;
    var nx = Math.round(W), ny = Math.round(H), N = nx * ny;
    var targets = layout.holes.filter(function (h) { return h.cls === target || h.id === target; });
    var cost = new Float32Array(N), i, j, k;
    for (j = 0; j < ny; j++) for (i = 0; i < nx; i++) {
      var x = i + 0.5, y = j + 0.5, c = 1;
      var wd = Math.min(x, W - x, y, H - y);
      if (layout.frame) c += wd < r ? 50 : 3 * Math.exp(-(wd - r) / 2);
      else c += wd < 1 ? 200 : 30 * Math.exp(-wd / 3); // no frame: the edge is a drop, keep clear of it like a hole
      for (k = 0; k < layout.pegs.length; k++) {
        var p = layout.pegs[k], d = Math.hypot(x - p.x, y - p.y) - pr - r;
        c += d < 0 ? 500 : 6 * Math.exp(-d / 2);
      }
      for (k = 0; k < layout.holes.length; k++) {
        var h = layout.holes[k];
        if (targets.indexOf(h) >= 0) continue;
        var dh = Math.hypot(x - h.x, y - h.y) - h.d / 2;
        c += dh < 0.5 ? 200 : 30 * Math.exp(-dh / 3);
      }
      cost[j * nx + i] = c;
    }
    var dist = new Float64Array(N).fill(Infinity), heap = new Heap();
    targets.forEach(function (h) {
      var ci = Math.min(nx - 1, Math.max(0, Math.floor(h.x))), cj = Math.min(ny - 1, Math.max(0, Math.floor(h.y)));
      dist[cj * nx + ci] = 0; heap.push(0, cj * nx + ci);
    });
    var NB = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
    while (heap.k.length) {
      var top = heap.pop(), dk = top[0], idx = top[1];
      if (dk > dist[idx]) continue;
      var ci2 = idx % nx, cj2 = (idx - ci2) / nx;
      for (k = 0; k < 8; k++) {
        var ai = ci2 + NB[k][0], aj = cj2 + NB[k][1];
        if (ai < 0 || aj < 0 || ai >= nx || aj >= ny) continue;
        var a = aj * nx + ai, nd = dk + (k < 4 ? 1 : Math.SQRT2) * 0.5 * (cost[idx] + cost[a]);
        if (nd < dist[a]) { dist[a] = nd; heap.push(nd, a); }
      }
    }
    var dx = new Float32Array(N), dy = new Float32Array(N);
    for (j = 0; j < ny; j++) for (i = 0; i < nx; i++) {
      var best = dist[j * nx + i], bx = 0, by = 0;
      for (k = 0; k < 8; k++) {
        var qi = i + NB[k][0], qj = j + NB[k][1];
        if (qi < 0 || qj < 0 || qi >= nx || qj >= ny) continue;
        if (dist[qj * nx + qi] < best) { best = dist[qj * nx + qi]; bx = NB[k][0]; by = NB[k][1]; }
      }
      var len = Math.hypot(bx, by) || 1;
      dx[j * nx + i] = bx / len; dy[j * nx + i] = by / len;
    }
    return { nx: nx, ny: ny, dx: dx, dy: dy, targets: targets };
  }

  function fieldDir(f, x, y, out) {
    // nearest target: steer straight at it when close
    var bd = Infinity, bt = null, k;
    for (k = 0; k < f.targets.length; k++) {
      var t = f.targets[k], d = Math.hypot(t.x - x, t.y - y);
      if (d < bd) { bd = d; bt = t; }
    }
    out.dist = bd;
    if (bt && bd < bt.d * 0.75 + 1) { out.x = (bt.x - x) / (bd || 1); out.y = (bt.y - y) / (bd || 1); return out; }
    // bilinear blend of the 4 surrounding cells
    var gx = Math.min(f.nx - 1.001, Math.max(0, x - 0.5)), gy = Math.min(f.ny - 1.001, Math.max(0, y - 0.5));
    var i = Math.floor(gx), j = Math.floor(gy), fx = gx - i, fy = gy - j, nx = f.nx;
    var a = j * nx + i, b = a + 1, c = a + nx, e = c + 1;
    var vx = (f.dx[a] * (1 - fx) + f.dx[b] * fx) * (1 - fy) + (f.dx[c] * (1 - fx) + f.dx[e] * fx) * fy;
    var vy = (f.dy[a] * (1 - fx) + f.dy[b] * fx) * (1 - fy) + (f.dy[c] * (1 - fx) + f.dy[e] * fx) * fy;
    var len = Math.hypot(vx, vy);
    if (len < 1e-6) { vx = f.dx[a]; vy = f.dy[a]; len = Math.hypot(vx, vy) || 1; }
    out.x = vx / len; out.y = vy / len;
    return out;
  }

  // ---------- one play ----------
  // opts: { seed, ballD, policy: {type:'random'} | {type:'aim', skill:'average', target:'A'} | {type:'manual'},
  //         ballType (key of BALLS, optional), phys, field, record, tiltFn(t, state) -> {x, y} in radians (manual only) }
  function createRun(layout, opts) {
    var P = Object.assign({}, DEFAULT_PHYS, opts.ballType && BALLS[opts.ballType] ? BALLS[opts.ballType].phys : {}, opts.phys || {});
    var rng = makeRng(opts.seed || 1);
    var pol = opts.policy || { type: 'random' };
    var sk = pol.type === 'aim' ? Object.assign({}, SKILLS[pol.skill || 'average'], pol.override || {}) : RANDOM_PLAYER;
    var field = pol.type === 'aim' ? (opts.field || buildField(layout, opts.ballD, pol.target)) : null;
    var W = layout.board.w, H = layout.board.h, r = opts.ballD / 2, pr = layout.pegD / 2;
    var kG = P.rollFactor * G, maxTilt = P.maxTiltDeg * Math.PI / 180, dt = P.dt;
    var sub = Math.max(1, Math.round((1 / 60) / dt)), dtc = sub * dt;
    var delayTicks = pol.type === 'aim' ? Math.max(0, Math.round(sk.delay / dtc)) : 0;
    var hist = [], dirTmp = { x: 0, y: 0, dist: 0 };
    var s = {
      t: 0, x: layout.start.x + (rng.u() * 2 - 1), y: layout.start.y + (rng.u() * 2 - 1), vx: 0, vy: 0,
      tx: 0, ty: 0, cmdX: 0, cmdY: 0, nX: 0, nY: 0,
      inHole: -1, z: 0, vz: 0, done: false, outcome: null,
      pegHits: 0, wallHits: 0, skips: 0, maxSpeed: 0, stuck: false, bad: false,
      path: opts.record ? [] : null,
    };
    s.x = Math.min(W - r, Math.max(r, s.x)); s.y = Math.min(H - r, Math.max(r, s.y)); // START is always on the board
    var tick = 0, lastX = s.x, lastY = s.y, lastMoveT = 0, tauN = 0.5;

    function control() {
      var cx = 0, cy = 0;
      if (pol.type === 'aim') {
        hist.push(s.x, s.y, s.vx, s.vy);
        var o = Math.max(0, hist.length - 4 * (delayTicks + 1));
        var px = hist[o], py = hist[o + 1], pvx = hist[o + 2], pvy = hist[o + 3];
        if (hist.length > 4 * (delayTicks + 2)) hist.splice(0, 4);
        fieldDir(field, Math.min(W - r, Math.max(r, px + pvx * sk.look)), Math.min(H - r, Math.max(r, py + pvy * sk.look)), dirTmp);
        var sp = Math.min(sk.cruise, Math.max(6, dirTmp.dist * 1.5));
        var ax = sk.kp * (dirTmp.x * sp - pvx), ay = sk.kp * (dirTmp.y * sp - pvy);
        cx = Math.asin(Math.max(-1, Math.min(1, ax / kG))); cy = Math.asin(Math.max(-1, Math.min(1, ay / kG)));
      } else if (pol.type === 'manual' && opts.tiltFn) {
        var m = opts.tiltFn(s.t, s); cx = m.x; cy = m.y;
      }
      if (pol.type !== 'manual') {
        var sig = sk.noiseDeg * Math.PI / 180, q = sig * Math.sqrt(2 * dtc / tauN);
        s.nX += -s.nX / tauN * dtc + q * rng.n(); s.nY += -s.nY / tauN * dtc + q * rng.n();
        cx += s.nX; cy += s.nY;
      }
      var mag = Math.hypot(cx, cy);
      if (mag > maxTilt) { cx *= maxTilt / mag; cy *= maxTilt / mag; }
      s.cmdX = cx; s.cmdY = cy;
    }

    function physics() {
      var lag = sk.lag || 0.15, k, d, nxn, nyn, vn;
      s.tx += (s.cmdX - s.tx) * dt / lag; s.ty += (s.cmdY - s.ty) * dt / lag;
      var ax = kG * Math.sin(s.tx), ay = kG * Math.sin(s.ty);
      var sp = Math.hypot(s.vx, s.vy), fr = P.crr * G;
      if (sp > 1e-3) { ax -= fr * s.vx / sp; ay -= fr * s.vy / sp; }
      else if (Math.hypot(ax, ay) < fr) { ax = 0; ay = 0; s.vx = 0; s.vy = 0; }
      s.vx += ax * dt; s.vy += ay * dt;
      s.x += s.vx * dt; s.y += s.vy * dt;
      // edge: with a frame the ball bounces, without one it falls off once its centre passes the edge
      if (!layout.frame) {
        if (s.x < 0 || s.x > W || s.y < 0 || s.y > H) { s.done = true; s.outcome = 'fall'; s.t += dt; return; }
      } else {
      if (s.x < r) { s.x = r; if (s.vx < 0) { if (s.vx < -5) s.wallHits++; s.vx = -s.vx * P.wallE; } }
      if (s.x > W - r) { s.x = W - r; if (s.vx > 0) { if (s.vx > 5) s.wallHits++; s.vx = -s.vx * P.wallE; } }
      if (s.y < r) { s.y = r; if (s.vy < 0) { if (s.vy < -5) s.wallHits++; s.vy = -s.vy * P.wallE; } }
      if (s.y > H - r) { s.y = H - r; if (s.vy > 0) { if (s.vy > 5) s.wallHits++; s.vy = -s.vy * P.wallE; } }
      }
      // obstacles
      for (k = 0; k < layout.pegs.length; k++) {
        var p = layout.pegs[k], ddx = s.x - p.x, ddy = s.y - p.y, lim = pr + r;
        if (Math.abs(ddx) > lim || Math.abs(ddy) > lim) continue;
        d = Math.hypot(ddx, ddy);
        if (d < lim) {
          if (d < 1e-6) { ddx = 1; ddy = 0; d = 1; }
          nxn = ddx / d; nyn = ddy / d;
          s.x = p.x + nxn * lim; s.y = p.y + nyn * lim;
          vn = s.vx * nxn + s.vy * nyn;
          if (vn < 0) { if (vn < -5) s.pegHits++; s.vx -= (1 + P.pegE) * vn * nxn; s.vy -= (1 + P.pegE) * vn * nyn; }
        }
      }
      // holes: once the centre is past the rim the ball is unsupported and drops
      var over = -1;
      for (k = 0; k < layout.holes.length; k++) {
        var h = layout.holes[k], R = h.d / 2;
        if (r >= R) continue;
        if (Math.abs(s.x - h.x) < R && Math.abs(s.y - h.y) < R && Math.hypot(s.x - h.x, s.y - h.y) < R) { over = k; break; }
      }
      if (over >= 0) {
        if (s.inHole !== over) { s.inHole = over; s.z = 0; s.vz = 0; }
        s.vz += G * dt; s.z += s.vz * dt;
        if (s.z >= P.captureK * r) { s.done = true; s.outcome = layout.holes[over].id; }
      } else if (s.inHole >= 0) {
        s.inHole = -1; s.z = 0; s.vz = 0; s.skips++; s.vx *= P.rimLoss; s.vy *= P.rimLoss;
      }
      sp = Math.hypot(s.vx, s.vy); if (sp > s.maxSpeed) s.maxSpeed = sp;
      s.t += dt;
    }

    function step() { // one control tick (1/60 s)
      if (s.done) return s;
      control();
      for (var i = 0; i < sub && !s.done; i++) physics();
      tick++;
      if (s.path && tick % 2 === 0) s.path.push(s.x, s.y);
      if (!(s.x === s.x && s.y === s.y && s.vx === s.vx)) { s.bad = true; s.done = true; s.outcome = 'nan'; }
      if (Math.hypot(s.x - lastX, s.y - lastY) > 0.5) { lastX = s.x; lastY = s.y; lastMoveT = s.t; }
      else if (s.t - lastMoveT > 5) s.stuck = true;
      if (!s.done && s.t >= P.timeLimit) { s.done = true; s.outcome = 'timeout'; }
      if (s.done && s.path) s.path.push(s.x, s.y);
      return s;
    }
    return { state: s, step: step, field: field, phys: P };
  }

  function simulate(layout, opts) {
    var run = createRun(layout, opts), s = run.state;
    while (!s.done) run.step();
    return {
      outcome: s.outcome, duration: +s.t.toFixed(3), pegHits: s.pegHits, wallHits: s.wallHits, skips: s.skips,
      maxSpeed: +s.maxSpeed.toFixed(1), stuck: s.stuck, nan: s.bad, path: s.path,
    };
  }

  // Wilson 95% interval for k successes out of n
  function wilson(k, n) {
    if (!n) return [0, 0];
    var z = 1.96, p = k / n, den = 1 + z * z / n, c = p + z * z / (2 * n), w = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
    return [Math.max(0, (c - w) / den), Math.min(1, (c + w) / den)];
  }

  return { G: G, DEFAULT_PHYS: DEFAULT_PHYS, SKILLS: SKILLS, BALLS: BALLS, ballMass: ballMass, makeRng: makeRng, buildField: buildField, fieldDir: fieldDir, createRun: createRun, simulate: simulate, wilson: wilson };
});
