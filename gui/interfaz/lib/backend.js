// Cliente del servidor local (consola/consola.py) y simulador para el modo demo.
import * as k from "./kin";

export const DEFAULT_SERVER = "http://127.0.0.1:8765";
const STORE = "agv.servidor";

export function storedServer() {
  try { return localStorage.getItem(STORE) || ""; } catch { return ""; }
}
export function saveServer(url) {
  try { url ? localStorage.setItem(STORE, url) : localStorage.removeItem(STORE); } catch { /* sin almacenamiento */ }
}

/** Candidatos en orden: ?servidor=, el guardado, el mismo origen (si consola.py sirve la página) y el puerto por defecto. */
export function candidates() {
  const list = [];
  try {
    const param = new URLSearchParams(location.search).get("servidor");
    if (param) { saveServer(param); list.push(param); }
  } catch { /* nada */ }
  const saved = storedServer();
  if (saved) list.push(saved);
  if (/^(127\.0\.0\.1|localhost)$/.test(location.hostname) && location.port !== "3000" && location.protocol === "http:") list.push("");
  list.push(DEFAULT_SERVER);
  return [...new Set(list.map(u => u.replace(/\/+$/, "")))];
}

export async function probe(base) {
  const r = await fetch(base + "/config", { cache: "no-store", signal: AbortSignal.timeout(1800) });
  if (!r.ok) throw new Error("HTTP " + r.status);
  const cfg = await r.json();
  if (!cfg || !Array.isArray(cfg.limits)) throw new Error("No es la consola AGV");
  return cfg;
}

export function liveClient(base) {
  return {
    base,
    live: true,
    async api(action, data = {}) {
      const r = await fetch(base + "/api", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-AGV": "1" },
        body: JSON.stringify({ action, ...data }),
      });
      const out = await r.json();
      if (!r.ok) throw new Error(out.error);
      return out;
    },
    config: () => probe(base),
    async ports() {
      const r = await fetch(base + "/ports", { cache: "no-store", signal: AbortSignal.timeout(3000) });
      if (!r.ok) throw new Error("El servidor no respondió la lista de puertos (reinicia consola.py).");
      return r.json();
    },
    url: path => base + path,
    beacon(action) {
      fetch(base + "/api", { method: "POST", headers: { "Content-Type": "application/json", "X-AGV": "1" }, body: JSON.stringify({ action }), keepalive: true }).catch(() => {});
    },
  };
}

// ---------------- Modo demo ----------------
const NEED_SERVER = "Modo demo: ejecuta consola.py en esta computadora para usar el hardware.";
const vec = (v, n) => {
  if (!Array.isArray(v) || v.length !== n || !v.every(Number.isFinite)) throw new Error("Vector inválido.");
  return v.map(Number);
};

const demoCart = () => ({
  arm: { fresh: false }, connected: false, identified: false, ready: false, idle: false, verified: false,
  armed: false, mode: 0, fault: null, active: false, rows: { DI: null, DD: null, TI: null, TD: null },
  events: ["Modo demo · sin servidor local. La simulación funciona completa; el hardware requiere consola.py."],
  signs: [], open_test: null,
});

export function demoClient() {
  let ws = null;
  const config = () => {
    ws ||= k.workspace();
    return {
      dh: k.DH, home: k.HOME_DEG, straight: k.STRAIGHT_DEG, limits: k.LIMITS_DEG, cpr: k.CPR, matrix: k.MATRIX, inverse: k.INVERSE,
      workspace: ws, servo_sign: k.SERVO_SIGN, grip_servo: k.GRIP_SERVO,
      serial_available: false, ports: [], port_labels: {}, demo: true,
    };
  };
  function calculate(data) {
    const action = data.action;
    if (action === "stop" || action === "disconnect") return {};
    if (action === "cart_state") return demoCart();
    if (action.startsWith("cart_") || action.startsWith("arm_") || action.startsWith("vision_") || action === "connect") throw new Error(NEED_SERVER);
    const qd = vec(data.q, 4);
    if (!k.inLimits(qd)) throw new Error("Ángulo fuera de límites nominales.");
    const q = k.toRad(qd);
    if (action === "ik") {
      const goal = vec(data.goal, 4);
      if (Math.max(...goal.slice(0, 3).map(Math.abs)) > 2000 || Math.abs(goal[3]) > 360) throw new Error("Objetivo fuera del intervalo de entrada.");
      goal[3] *= Math.PI / 180;
      let seed = q;
      const c = k.diagnostics(q).condition;
      if (c === null || c > 1e4) seed = k.toRad([Math.max(-90, Math.min(90, Math.atan2(goal[1], goal[0]) * 180 / Math.PI)), 60, -60, 0]);
      const out = { branches: k.branches(goal), nr: k.solve(goal, seed, false), lm: k.solve(goal, seed, true) };
      if (data.profile === "cartesian") Object.assign(out, k.cartesian(q, goal));
      return out;
    }
    if (action === "joint") {
      const ed = vec(data.end, 4);
      if (!k.inLimits(ed)) throw new Error("Ángulo final fuera de límites nominales.");
      const path = k.quintic(q, k.toRad(ed));
      for (const p of path) { const hit = k.collision(p); if (hit) throw new Error("El movimiento articular choca con: " + hit + "."); }
      return { q: path.map(k.toDeg), duration: Math.max(1, Math.max(...ed.map((v, i) => Math.abs(v - qd[i]))) / 20) };
    }
    if (action !== "frame") throw new Error("Solicitud desconocida.");
    const v = vec(data.v, 3).map((x, i) => Math.max(i < 2 ? -200 : -1.5, Math.min(i < 2 ? 200 : 1.5, x)));
    const wheel = k.MATRIX.map(r => r.reduce((s, m, i) => s + m * v[i], 0));
    const body = k.INVERSE.map(r => r.reduce((s, m, i) => s + m * wheel[i], 0));
    return { ...k.diagnostics(q), wheel, body, servo: null, arm_note: null, arm: {}, connected: false, ready: false, telemetry: null };
  }
  return {
    base: null,
    live: false,
    async api(action, data = {}) { return calculate({ action, ...data }); },
    async config() { return config(); },
    async ports() { return { ports: [], port_labels: {}, serial_available: false, demo: true }; },
    url: () => null,
    beacon() {},
  };
}
