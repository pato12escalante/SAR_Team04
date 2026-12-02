// Cinemática del brazo RRRR y base Mecanum: port de consola/modelo.py para el modo demo (sin servidor).
// Longitudes en mm. Internamente en rad; las funciones exportadas que hablan con la UI usan grados.

export const DH = [78, 130, 95, 115.35, 22.46]; // d1, a2, a3, a4, d4
export const LIMITS_DEG = [[-90, 90], [0, 180], [-90, 90], [-90, 90]];
export const STRAIGHT_DEG = [0, 90, 0, 0];   // brazo recto (servos a 90°): pose al activar y referencia de servo
export const HOME_DEG = [0, 135, -90, -45];  // pose HOME
export const SERVO_SIGN = [1, 1, -1, 1];
export const GRIP_SERVO = [90, 165];
export const CPR = { DI: 1864.69, DD: 1787.83, TI: 1903.73, TD: 1838.07 };

const R = Math.PI / 180;
const LIMITS = LIMITS_DEG.map(([a, b]) => [a * R, b * R]);
const SCALE = [1, 1, 1, 100];
const FLOOR_Z = -60;
const CLEARANCE = 10;
export const OBSTACLES = [
  ["chasis", [-165, 85, -75, 75, 0]],
  ["bloque trasero", [-165, -115, -45, 45, 45]],
  ["rueda delantera", [31, 79, -104, -78, -12]], ["rueda delantera", [31, 79, 78, 104, -12]],
  ["rueda trasera", [-159, -111, -104, -78, -12]], ["rueda trasera", [-159, -111, 78, 104, -12]],
];

const RADIUS = 24, L = 95 + 90.875;
export const MATRIX = [[1, -1, -L], [1, 1, L], [1, 1, -L], [1, -1, L]].map(r => r.map(v => v / RADIUS));

const wrap = a => ((a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
const deg = a => a.map(v => v / R);
const rad = a => a.map(v => v * R);
const norm = a => Math.hypot(...a);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function matmul(A, B) {
  return A.map(row => B[0].map((_, j) => row.reduce((s, v, k) => s + v * B[k][j], 0)));
}
const transpose = A => A[0].map((_, j) => A.map(r => r[j]));

function solveLinear(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k];
    x[r] = s / M[r][r];
  }
  return x;
}

function det(A) {
  const n = A.length, M = A.map(r => r.slice());
  let d = 1;
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-15) return 0;
    if (p !== c) { [M[c], M[p]] = [M[p], M[c]]; d = -d; }
    d *= M[c][c];
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / M[c][c];
      for (let k = c; k < n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return d;
}

function inverse3(A) {
  const [[a, b, c], [d, e, f], [g, h, i]] = A;
  const D = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  return [
    [(e * i - f * h) / D, (c * h - b * i) / D, (b * f - c * e) / D],
    [(f * g - d * i) / D, (a * i - c * g) / D, (c * d - a * f) / D],
    [(d * h - e * g) / D, (b * g - a * h) / D, (a * e - b * d) / D],
  ];
}
function pinv(A) {
  const At = transpose(A);
  return matmul(inverse3(matmul(At, A)), At);
}

// Valores propios de una matriz simétrica (Jacobi), para los valores singulares.
function symEigen(S) {
  const n = S.length, A = S.map(r => r.slice());
  for (let sweep = 0; sweep < 60; sweep++) {
    let off = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += A[i][j] ** 2;
    if (off < 1e-22) break;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
      if (Math.abs(A[p][q]) < 1e-300) continue;
      const theta = (A[q][q] - A[p][p]) / (2 * A[p][q]);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < n; k++) {
        const akp = A[k][p], akq = A[k][q];
        A[k][p] = c * akp - s * akq; A[k][q] = s * akp + c * akq;
      }
      for (let k = 0; k < n; k++) {
        const apk = A[p][k], aqk = A[q][k];
        A[p][k] = c * apk - s * aqk; A[q][k] = s * apk + c * aqk;
      }
    }
  }
  return A.map((r, i) => r[i]);
}

function dhMat(theta, d, a, alpha) {
  const c = Math.cos(theta), s = Math.sin(theta), ca = Math.cos(alpha), sa = Math.sin(alpha);
  return [[c, -s * ca, s * sa, a * c], [s, c * ca, -c * sa, a * s], [0, sa, ca, d], [0, 0, 0, 1]];
}

/** Marcos 0..4 (base, cintura, hombro, codo, TCP); q en rad. */
export function frames(q) {
  const [d1, a2, a3, a4, d4] = DH;
  const rows = [[d1, 0, Math.PI / 2], [0, a2, 0], [0, a3, 0], [d4, a4, 0]];
  const out = [[[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]]];
  rows.forEach(([d, a, al], i) => out.push(matmul(out[i], dhMat(q[i], d, a, al))));
  return out;
}
const pos = T => [T[0][3], T[1][3], T[2][3]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function task(q) {
  return [...pos(frames(q)[4]), q[1] + q[2] + q[3]];
}
function error(goal, actual) {
  const d = goal.map((v, i) => v - actual[i]);
  d[3] = wrap(d[3]);
  return d;
}
function jacobian(q) {
  const ts = frames(q), tcp = pos(ts[4]);
  const cols = ts.slice(0, 4).map(t => cross([t[0][2], t[1][2], t[2][2]], tcp.map((v, i) => v - pos(t)[i])));
  return [0, 1, 2].map(r => cols.map(c => c[r])).concat([[0, 1, 1, 1]]);
}

function segmentsHit(points) {
  for (let s = 0; s < points.length - 1; s++) {
    const a = points[s], b = points[s + 1];
    for (let k = 0; k < 12; k++) {
      const t = k / 11, x = a[0] + t * (b[0] - a[0]), y = a[1] + t * (b[1] - a[1]), z = a[2] + t * (b[2] - a[2]);
      if (z < FLOOR_Z + CLEARANCE) return "suelo";
      for (const [name, [x0, x1, y0, y1, top]] of OBSTACLES) {
        if (x >= x0 - CLEARANCE && x <= x1 + CLEARANCE && y >= y0 - CLEARANCE && y <= y1 + CLEARANCE && z < top + CLEARANCE) return name;
      }
    }
  }
  return null;
}
/** Nombre del obstáculo que toca el brazo en la pose q (rad), o null. */
export function collision(q) {
  return segmentsHit(frames(q).slice(1).map(pos));
}

/** Diagnóstico de la pose q (rad), mismo formato que modelo.diagnostics. */
export function diagnostics(q) {
  const ts = frames(q), j = jacobian(q);
  const sj = j.map((r, i) => r.map(v => v * SCALE[i]));
  const eig = symEigen(matmul(transpose(sj), sj)).map(v => Math.sqrt(Math.max(0, v))).sort((a, b) => b - a);
  const cond = eig[3] > 1e-6 * eig[0] ? eig[0] / eig[3] : null;
  return {
    tcp: [...pos(ts[4]), (q[1] + q[2] + q[3]) / R],
    points: ts.map(pos),
    transform: ts[4],
    jacobian: j,
    condition: cond,
    manipulability: Math.abs(det(j)),
  };
}

/** Soluciones analíticas (codo ±) para goal [x,y,z,pitch(rad)]. q en grados. */
export function branches(goal) {
  const [x, y, z, pitch] = goal;
  const [d, a, b, c, offset] = DH;
  const rho = Math.hypot(x, y);
  if (rho < Math.abs(offset) - 1e-9) return [];
  const planar = Math.sqrt(Math.max(0, rho * rho - offset * offset));
  const heading = Math.atan2(y, x);
  const options = [[wrap(heading + Math.atan2(offset, planar)), planar]];
  if (planar > 1e-9) options.push([wrap(heading + Math.atan2(offset, -planar)), -planar]);
  const out = [];
  for (const [yaw, radius] of options) {
    if (yaw < LIMITS[0][0] - 1e-8 || yaw > LIMITS[0][1] + 1e-8) continue;
    const u = radius - c * Math.cos(pitch), v = z - d - c * Math.sin(pitch);
    const cosine = (u * u + v * v - a * a - b * b) / (2 * a * b);
    if (Math.abs(cosine) > 1 + 1e-10) continue;
    const bend = Math.acos(clamp(cosine, -1, 1));
    for (const [name, elbow] of [["Codo +", bend], ["Codo −", -bend]]) {
      const shoulder = Math.atan2(v, u) - Math.atan2(b * Math.sin(elbow), a + b * Math.cos(elbow));
      const wrist = wrap(pitch - shoulder - elbow);
      const q = [yaw, shoulder, elbow, wrist];
      const valid = q.every((v2, i) => v2 >= LIMITS[i][0] - 1e-8 && v2 <= LIMITS[i][1] + 1e-8);
      const hit = valid ? collision(q) : null;
      out.push({ name, q: deg(q), valid: valid && !hit, collision: hit, error: norm(error(goal, task(q)).slice(0, 3)) });
    }
  }
  return out;
}

/** Newton–Raphson (damped=false) o Levenberg–Marquardt (damped=true). seed en rad. */
export function solve(goal, seed, damped) {
  let q = seed.slice();
  const history = [];
  let damping = 4;
  for (let it = 0; it < 80; it++) {
    const residual = error(goal, task(q));
    history.push(norm(residual.slice(0, 3)));
    if (history.at(-1) < 0.15 && Math.abs(residual[3]) < 0.002) break;
    const j = jacobian(q).map((r, i) => r.map(v => v * SCALE[i]));
    const e = residual.map((v, i) => v * SCALE[i]);
    let step;
    if (damped) {
      const jt = transpose(j), A = matmul(jt, j).map((r, i) => r.map((v, k) => v + (i === k ? damping ** 2 : 0)));
      step = solveLinear(A, jt.map(r => r.reduce((s, v, k) => s + v * e[k], 0)));
    } else {
      step = solveLinear(j, e);
    }
    if (!step) break;
    const f = Math.min(1, 0.35 / Math.max(norm(step), 1e-12));
    const cand = q.map((v, i) => clamp(v + step[i] * f, ...LIMITS[i]));
    if (norm(cand.map((v, i) => v - q[i])) < 1e-9) break;
    if (damped) {
      const trial = error(goal, task(cand)).map((v, i) => v * SCALE[i]);
      if (norm(trial) >= norm(e)) { damping = Math.min(200, damping * 2); continue; }
      damping = Math.max(0.5, damping / 1.7);
    }
    q = cand;
  }
  const delta = error(goal, task(q));
  const mm = norm(delta.slice(0, 3)), pe = Math.abs(delta[3] / R), hit = collision(q);
  return { q: deg(q), history, error: mm, pitch_error: pe, collision: hit, valid: mm < 2 && pe < 0.5 && !hit };
}

/** Interpolación quíntica articular; start/end en rad, devuelve rad. */
export function quintic(start, end, steps = 80) {
  return Array.from({ length: steps }, (_, k) => {
    const t = k / (steps - 1), s = t ** 3 * (10 - 15 * t + 6 * t * t);
    return start.map((v, i) => v + s * (end[i] - v));
  });
}

/** Recta cartesiana LSPB; start en rad, goal [x,y,z,pitch(rad)]. q en grados. */
export function cartesian(start, goal, vmax = 75, amax = 120) {
  const origin = task(start), delta = error(goal, origin);
  const distance = norm(delta.map((v, i) => v * SCALE[i]));
  if (distance < 1e-8) return { duration: 0.1, q: [deg(start), deg(start)] };
  const ta = Math.min(vmax / amax, Math.sqrt(distance / amax));
  const duration = distance / (amax * ta) + ta;
  const count = Math.max(2, Math.ceil(duration * 30) + 1);
  const path = [deg(start)];
  for (let k = 1; k < count; k++) {
    const t = duration * k / (count - 1);
    const s = t < ta ? amax * t * t / 2 : t > duration - ta ? distance - amax * (duration - t) ** 2 / 2 : amax * ta * (t - ta / 2);
    const options = branches(origin.map((v, i) => v + delta[i] * s / distance));
    const choices = options.filter(b => b.valid).map(b => b.q);
    if (!choices.length) {
      const hits = [...new Set(options.map(b => b.collision).filter(Boolean))].sort();
      if (hits.length) throw new Error("La recta choca con: " + hits.join(", ") + ".");
      throw new Error("La recta pasa por puntos que el brazo no alcanza con los servos de 0 a 180° (codo y muñeca ±90°). Prueba una recta más corta o parte de una pose doblada, no de la vertical.");
    }
    const prev = path.at(-1);
    const q = choices.reduce((best, c) => norm(c.map((v, i) => v - prev[i])) < norm(best.map((v, i) => v - prev[i])) ? c : best);
    if (norm(q.map((v, i) => v - prev[i])) > 20) throw new Error("La trayectoria requiere un salto de rama o pasa por una singularidad.");
    path.push(q);
  }
  return { duration, q: path };
}

/** Nube de posiciones del TCP (marco del brazo): ok = alcanzable sin choque, hit = chocaría. */
export function workspace(samples = 24000, keepOk = 6000, keepHit = 2500) {
  let seed = 7;
  const rnd = () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const [d1, a2, a3, a4, d4] = DH;
  const ok = [], hit = [];
  for (let n = 0; n < samples; n++) {
    const [q1, q2, q3, q4] = LIMITS.map(([lo, hi]) => lo + rnd() * (hi - lo));
    const c1 = Math.cos(q1), s1 = Math.sin(q1);
    const at = (r, z) => [r * c1, r * s1, z];
    const rw = a2 * Math.cos(q2) + a3 * Math.cos(q2 + q3), zw = d1 + a2 * Math.sin(q2) + a3 * Math.sin(q2 + q3);
    const tip = at(rw + a4 * Math.cos(q2 + q3 + q4), zw + a4 * Math.sin(q2 + q3 + q4));
    tip[0] += d4 * s1; tip[1] -= d4 * c1;
    const chain = [at(0, d1), at(a2 * Math.cos(q2), d1 + a2 * Math.sin(q2)), at(rw, zw), tip];
    const p = tip.map(Math.round);
    if (segmentsHit(chain)) { if (hit.length < keepHit) hit.push(p); }
    else if (ok.length < keepOk) ok.push(p);
  }
  return { ok, hit };
}

export const INVERSE = pinv(MATRIX);

export function servoAngles(qDeg, signs, gripDeg) {
  return qDeg.map((v, i) => Math.round(clamp(90 + signs[i] * (v - STRAIGHT_DEG[i]), 0, 180) * 10) / 10).concat([gripDeg]);
}

export const toRad = rad;
export const toDeg = deg;
export const inLimits = qDeg => qDeg.every((v, i) => v >= LIMITS_DEG[i][0] - 1e-6 && v <= LIMITS_DEG[i][1] + 1e-6);
