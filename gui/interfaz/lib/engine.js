// Estado y lazos de control de la consola (port de consola/app.js + cart.js).
// La UI de React solo lee este objeto y llama a sus métodos; los lienzos (3D, mapa) lo leen en su propio requestAnimationFrame.
import { candidates, probe, liveClient, demoClient, saveServer } from "./backend";

export const WHEELS = ["DI", "DD", "TI", "TD"];
export const SPEEDS = [0.25, 0.5, 0.75, 1];
export const TABS = ["operacion", "manejar", "trayectorias", "cinematica", "vision", "motores", "control"];
const PATTERNS = { forward: [1, 1, 1, 1], back: [-1, -1, -1, -1], right: [1, -1, -1, 1], left: [-1, 1, 1, -1], cw: [1, -1, 1, -1], ccw: [-1, 1, -1, 1], ne: [1, 0, 0, 1], nw: [0, 1, 1, 0], se: [0, -1, -1, 0], sw: [-1, 0, 0, -1] };
export const ARM_HELP = "Activar brazo deja el brazo recto (todos los servos en 90°). HOME (0°, 135°, −90°, −45°) y Transporte (recto) eligen esas poses. Elige la pose con los deslizadores, la IK o la recta y pulsa Mover a pose: todos los servos se mueven a la vez y llegan juntos. Abrir/Cerrar pinza actúa de inmediato.";
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const wait = ms => new Promise(r => setTimeout(r, ms));

function pushPoint(trace, p) {
  if (!trace.length || Math.hypot(...p.map((x, i) => x - trace.at(-1)[i])) > 0.6) trace.push(p.slice());
  if (trace.length > 900) trace.shift();
}
const standardPad = () => Array.from(navigator.getGamepads?.() || []).find(p => p?.mapping === "standard");

export class Engine {
  constructor() {
    this.listeners = new Set();
    this.version = 0;
    this.link = "probing";          // probing | live | demo
    this.client = null;
    this.config = null;
    this.tab = "operacion";
    this.toast = null;

    this.q = [0, 90, 0, 0];
    this.grip = true;               // pinza abierta al iniciar
    this.pose = [0, 0, 0];
    this.frame = null;
    this.marker = null;
    this.armMotion = null;
    this.route = null;
    this.waypoints = [];
    this.baseTrace = [];
    this.armTrace = [];
    this.showWorkspace = false;
    this.keys = new Set();
    this.halted = false;
    this.generation = 0;
    this.lastTick = 0;
    this.netFails = 0;

    this.gamepadMode = "CART";
    this.driveSpeed = 0.5;
    this.drive = { x: 0, y: 0, r: 0, enable: false };
    this.prevUp = false; this.prevDown = false; this.prevB = false;
    // Prueba por rueda: mientras se mantiene un botón, esa rueda recibe pct % (dir = +1 adelante, -1 atrás).
    this.wheelTest = { pct: 40, held: null };
    this.prevY = false; this.prevX = false; this.armLive = false; this.armGood = null; this.needLbRelease = true;
    this.pad = { connected: false, status: "Xbox sin detectar", deadman: "LB suelto", raw: null, direction: null };

    this.arm = { active: false, busy: false, lost: "", sent: null, move: null, signs: [1, 1, -1, 1], grip: [90, 165] };
    this.ports = []; this.portLabels = {}; this.port = ""; this.portHint = ""; this.serialAvailable = true;

    this.goal = [230, 0, 80, -60];
    this.ik = null; this.solutions = []; this.solution = "";

    this.cart = { state: null, held: null, token: null, busy: false, epoch: 0, xboxRelease: true, source: null, releasing: false, accepted: false, padWasConnected: false, lastData: 0, notice: "", safe: false, speed: 25, wheel: "DI" };
    // Webcam externa con ArUco (consola.py la abre con OpenCV). frameUrl va directo al <img> sin re-renderizar React.
    this.vision = { running: false, status: "Webcam cerrada.", seq: -1, data: null, fps: 0, mode: "aruco", views: 0, config: null, lens: null, info: null, frameUrl: null, busy: false };
    this.visionFrame = new Set();
    this.visionEmitAt = 0;
    this.graspSamples = [];         // últimas lecturas del punto de agarre (para fijar el objetivo con la mediana)
    // Rescate autónomo (fase 3 del PDF): aproximación, bajada, cierre de pinza y subida.
    this.rescue = { running: false, step: "", steps: [], target: null, approach: 60, lift: 50, error: "", plan: null, planAt: 0, planBusy: false };
    this.piece = null;              // última pieza vista {base, grasp, at} en el marco del brazo (vista 3D)
    this.lastMove = 0;              // última vez que el AGV se movió (comando o cámara)
    this.robotSamples = [];         // pose del AGV en la arena vista por la cámara (para saber si está quieto)
  }

  // ---------- infraestructura ----------
  subscribe = fn => { this.listeners.add(fn); return () => this.listeners.delete(fn); };
  getVersion = () => this.version;
  emit() { this.version++; for (const fn of this.listeners) fn(); }
  say(text, kind = "error") {
    if (!text) { if (this.toast) { this.toast = null; this.emit(); } return; }
    if (this.toast?.text === text) { this.toast.at = performance.now(); return; }
    this.toast = { text, kind, id: Math.random(), at: performance.now() };
    this.emit();
  }
  run = fn => async (...args) => {
    try { await fn(...args); } catch (e) { this.say(e.message); }
    this.emit();
  };
  api(action, data) { return this.client.api(action, data); }
  get live() { return this.link === "live"; }
  get connected() { return Boolean(this.frame?.connected); }

  async start() {
    if (this.started) return;
    this.started = true;
    await this.connectServer();
    this.q = this.straight().slice();   // el brazo arranca recto
    this.arm.signs = this.config.servo_sign?.slice() || this.arm.signs;
    this.arm.grip = this.config.grip_servo?.slice() || this.arm.grip;
    this.attachWindow();
    this.lastTick = performance.now();
    this.tick();
    this.cartLoop();
    this.visionRefresh();
    this.visionLoop();
    this.reprobe = setInterval(() => { if (this.link === "demo") this.connectServer(true); }, 6000);
    this.emit();
  }

  async connectServer(quiet = false, first = null) {
    const list = first ? [first, ...candidates()] : candidates();
    for (const base of list) {
      try {
        const cfg = await probe(base);
        const wasDemo = this.link === "demo";
        this.client = liveClient(base);
        this.applyConfig(cfg);
        this.link = "live";
        this.netFails = 0;
        if (wasDemo || first) this.say("Servidor local conectado · " + (base || location.host), "ok");
        this.emit();
        return;
      } catch { /* siguiente candidato */ }
    }
    if (first) this.say("No responde " + first + ". Revisa que consola.py esté corriendo.");
    if (this.link !== "demo") {
      const was = this.link;
      this.client = demoClient();
      this.applyConfig(await this.client.config());
      this.link = "demo";
      if (was === "live" && quiet) this.say("Se perdió el servidor local · modo demo. Reintentando…", "warn");
      this.emit();
    }
  }
  setServer = async url => {
    const clean = url.trim().replace(/\/+$/, "");
    saveServer(clean);
    await this.connectServer(true, clean || undefined);
    this.emit();
  };
  applyConfig(cfg) {
    const keepWs = this.config?.workspace;
    this.config = cfg;
    if (!cfg.workspace && keepWs) cfg.workspace = keepWs;
    this.ports = cfg.ports || [];
    this.portLabels = cfg.port_labels || {};
    this.serialAvailable = cfg.serial_available !== false;
    if (!this.ports.includes(this.port)) this.port = this.ports.find(p => p.startsWith("socket://")) || this.ports[0] || "";
    this.portHint = cfg.demo ? "Modo demo: sin servidor local." : !this.serialAvailable ? "PySerial no instalado en este Python." : this.ports.length ? "Detectados: " + this.ports.join(", ") : "Sin puertos. Revisa USB y el Administrador de dispositivos.";
  }
  applyPorts(p) {
    this.ports = p.ports || [];
    this.portLabels = p.port_labels || {};
    this.serialAvailable = p.serial_available !== false;
    if (!this.ports.includes(this.port)) this.port = this.ports.find(x => x.startsWith("socket://")) || this.ports[0] || "";
    const usb = this.ports.filter(x => !x.startsWith("socket://"));
    this.portHint = p.demo ? "Modo demo: sin servidor local." : !this.serialAvailable ? "PySerial no instalado en este Python." : usb.length ? "Detectados: " + usb.join(", ") : "Sin puertos USB. Revisa el cable y el Administrador de dispositivos.";
  }
  loadPorts = this.run(async () => {
    if (!this.live) throw new Error("Modo demo: inicia consola.py para buscar puertos.");
    this.portsBusy = true; this.emit();
    try {
      const before = new Set(this.ports);
      this.applyPorts(await this.client.ports());
      const usb = this.ports.filter(x => !x.startsWith("socket://"));
      const nuevo = usb.find(x => !before.has(x));
      if (nuevo) this.port = nuevo;                       // un USB recién conectado queda seleccionado
      this.say(usb.length ? `Puertos: ${usb.map(x => this.portLabels[x] || x).join(" · ")}${nuevo ? " — seleccionado " + nuevo : ""}` : "No hay puertos USB. Revisa el cable (que sea de datos) y vuelve a intentar.", usb.length ? "ok" : "warn");
    } finally { this.portsBusy = false; }
  });

  attachWindow() {
    const typing = t => /INPUT|SELECT|TEXTAREA|BUTTON/.test(t?.tagName || "");
    this.onKeyDown = e => {
      if (e.key === "Escape") { this.stopAll(); return; }
      if (typing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      const n = Number(e.key);
      if (n >= 1 && n <= TABS.length && !this.keys.has(" ")) { this.setTab(TABS[n - 1]); return; }
      const k = e.key.toLowerCase();
      if (k === " ") e.preventDefault();
      this.keys.add(k);
    };
    this.onKeyUp = e => this.keys.delete(e.key.toLowerCase());
    this.onBlur = () => { this.keys.clear(); this.wheelTest.held = null;if (this.cart.held || this.cart.state?.armed || this.cart.state?.mode === 1) this.cartHalt(); };
    this.onVisibility = () => { if (document.hidden && (this.cart.held || this.cart.state?.armed || this.cart.state?.mode === 1)) this.cartHalt(); };
    this.onPageHide = () => this.client?.beacon("cart_stop");
    addEventListener("keydown", this.onKeyDown);
    addEventListener("keyup", this.onKeyUp);
    addEventListener("blur", this.onBlur);
    document.addEventListener("visibilitychange", this.onVisibility);
    addEventListener("pagehide", this.onPageHide);
  }

  // ---------- pestañas ----------
  setTab = name => {
    if (this.tab === name) return;
    this.tab = name;
    const c = this.cart;
    c.xboxRelease = true;
    if (!["operacion", "motores"].includes(name)) {
      if (c.held || c.state?.armed || c.state?.mode === 1 || (c.busy && c.source)) this.cartHalt();
    } else if (c.state?.mode === 1) this.cartHalt();
    else if (c.held) this.cartRelease();
    this.emit();
  };

  // ---------- parada global ----------
  stopAll = this.run(async () => {
    this.generation++;
    this.route = null; this.armMotion = null; this.marker = null; this.halted = true; this.keys.clear();
    this.arm.active = false; this.arm.move = null;   // el brazo físico queda quieto con fuerza (no se suelta)
    this.wheelTest.held = null;
    this.cartHalt();
    await this.api("stop");
    this.say("PARO · base detenida y brazo congelado", "warn");
  });

  toggleConnection = this.run(async () => {
    if (this.connected) { await this.stopAll(); await this.api("disconnect"); return; }
    if (!this.live) throw new Error("Modo demo: inicia consola.py para conectar el ESP32.");
    if (!this.port) throw new Error("Elige un puerto de la lista.");
    const out = await this.api("connect", { port: this.port });
    const label = this.portLabels[this.port] || this.port;
    if (out.device === "rc") {
      this.setGamepadMode("CART");
      this.say("Carrito conectado (" + label + "). Mantén LB y mueve el stick izquierdo.", "ok");
    } else this.say("Conectado a " + label + " · firmware V7 (banco + brazo)", "ok");
  });
  setDriveSpeed = v => { this.driveSpeed = clamp(v, 0.25, 1); this.emit(); };
  setWheelPct = v => { if (Number.isFinite(v)) { this.wheelTest.pct = clamp(Math.round(v), 5, 100); this.emit(); } };
  wheelHold = (wheel, dir) => { this.wheelTest.held = { wheel, dir }; this.emit(); };
  wheelRelease = () => { if (this.wheelTest.held) { this.wheelTest.held = null; this.emit(); } };
  /** % por rueda en el orden del firmware [TI, DI, TD, DD], o null si no se está probando ninguna. */
  wheelCommand() {
    const h = this.wheelTest.held;
    if (!h || this.tab !== "manejar" || document.hidden || !document.hasFocus()) return null;
    return ["TI", "DI", "TD", "DD"].map(n => (n === h.wheel || h.wheel === "ALL" ? h.dir * this.wheelTest.pct : 0));
  }
  rcReset = this.run(async () => { await this.api("rc_reset"); this.say("RESET enviado. Si el paro físico sigue presionado, el fallo se mantiene.", "warn"); });
  rcStatus = this.run(async () => { await this.api("rc_status"); });
  rcTrim = this.run(async (wheel, factor) => { await this.api("rc_trim", { wheel, factor }); this.say(`Lateral de ${wheel}: ${Math.round(factor * 100)} % · guardado en el ESP32`, "ok"); });


  // ---------- control manual ----------
  setGamepadMode = mode => {
    if (this.gamepadMode === mode) return;
    this.gamepadMode = mode;
    this.needLbRelease = true;
    this.cart.xboxRelease = true;
    if (this.cart.held) this.cartRelease();
    this.emit();
  };

  getControls() {
    const gamepad = standardPad();
    const focused = document.hasFocus() && !document.hidden;
    const pressed = i => Boolean(gamepad?.buttons[i]?.pressed);
    const lb = pressed(4), y = pressed(3);
    if (focused && y && !this.prevY) this.setGamepadMode(this.gamepadMode === "ARM" ? "CART" : "ARM");
    this.prevY = y;
    const rb = Boolean(gamepad && focused && pressed(5) && this.gamepadMode === "ARM" && this.arm.active && !this.arm.move);
    if (rb && !this.armLive && this.arm.sent) { this.q = this.arm.sent.slice(); this.armMotion = null; this.marker = null; this.armGood = this.arm.sent.slice(); }
    this.armLive = rb;
    if (!gamepad || !focused) this.needLbRelease = true;
    else if (!lb) this.needLbRelease = false;
    const active = Boolean(gamepad && focused && ((lb && !this.needLbRelease) || this.armLive));
    const rbBlocked = Boolean(gamepad && focused && pressed(5) && this.gamepadMode === "ARM" && !this.armLive);
    this.pad.connected = Boolean(gamepad);
    this.pad.raw = gamepad ? { axes: [...gamepad.axes], buttons: gamepad.buttons.map(b => b.value), id: gamepad.id } : null;
    this.pad.status = gamepad ? (this.armLive ? "RB en vivo" : rbBlocked ? (this.arm.active ? "RB: espera a que termine el movimiento" : "RB: activa el brazo primero") : active ? "LB activo" : "listo") : "Xbox sin detectar";
    this.pad.deadman = active ? "LB activo" : lb ? "Suelta LB para habilitar" : "LB suelto";
    const empty = { v: [0, 0, 0], dq: [0, 0, 0, 0], deadman: false, drive: null };
    if (!focused) return empty;
    // Modo Base: cruceta ↑/↓ cambia la velocidad, B es paro (con o sin LB).
    if (gamepad && this.gamepadMode === "CART") {
      const up = pressed(12), dn = pressed(13), b = pressed(1);
      if (up && !this.prevUp) this.setDriveSpeed(this.driveSpeed + 0.25);
      if (dn && !this.prevDown) this.setDriveSpeed(this.driveSpeed - 0.25);
      if (b && !this.prevB) this.stopAll();
      this.prevUp = up; this.prevDown = dn; this.prevB = b;
    }
    if (active) {
      const axis = i => { const v = clamp(gamepad.axes[i] || 0, -1, 1); return Math.sign(v) * Math.max(0, (Math.abs(v) - 0.15) / 0.85); };
      if (this.gamepadMode === "ARM") {
        if (pressed(0)) this.grip = true;
        if (pressed(1)) this.grip = false;
        const x = pressed(2);
        if (x && !this.prevX) this.armGoToPose();
        this.prevX = x;
        return { ...empty, dq: [21 * axis(0), -21 * axis(1), 21 * axis(2), -21 * axis(3)], deadman: true };
      }
      // Carrito (como RC): stick izquierdo ↑↓ avanza y ←→ gira; stick derecho ←→ se desliza de lado.
      return { ...empty, drive: { x: -axis(1), y: axis(2), r: axis(0) }, deadman: true };
    }
    const down = k => (this.keys.has(k) ? 1 : 0);
    // Teclado: Espacio es el hombre muerto; W/S avanza, A/D gira, Q/E lateral.
    if (!this.keys.has(" ")) return empty;
    return { ...empty, drive: { x: down("w") - down("s"), y: down("e") - down("q"), r: down("d") - down("a") }, deadman: true };
  }

  plannedVelocity(now) {
    const route = this.route, pose = this.pose;
    const elapsed = (now - route.time) / 1000, u = clamp(elapsed / route.duration, 0, 1);
    const derivative = 30 * u * u * (1 - u) * (1 - u) / route.duration;
    const vx = route.delta[0] * derivative, vy = route.delta[1] * derivative;
    const blend = u ** 3 * (10 - 15 * u + 6 * u * u);
    pose.splice(0, 2, ...route.origin.map((v, i) => v + blend * route.delta[i]));
    if (u === 1) {
      pose.splice(0, 2, ...route.target);
      const next = route.index + 1;
      this.route = null;
      if (next < this.waypoints.length) this.startRoute(next, now);
    }
    return [vx * Math.cos(pose[2]) + vy * Math.sin(pose[2]), -vx * Math.sin(pose[2]) + vy * Math.cos(pose[2]), 0];
  }
  startRoute(index, time = performance.now()) {
    const target = this.waypoints[index].slice();
    const delta = target.map((v, i) => v - this.pose[i]);
    this.route = { index, time, target, delta, origin: this.pose.slice(0, 2), duration: Math.max(0.5, 1.875 * Math.hypot(...delta) / 100) };
  }

  async tick() {
    const started = performance.now(), dt = clamp((started - this.lastTick) / 1000, 0, 0.1);
    this.lastTick = started;
    try {
      const input = this.getControls();
      const fb = this.cartFeedback();
      if (this.tab === "motores") { input.v = [0, 0, 0]; input.dq = [0, 0, 0, 0]; input.drive = null; }
      if (fb.armed) { this.route = null; input.v = fb.v; input.drive = null; }
      else if (fb.connected && this.gamepadMode === "CART" && this.tab === "operacion") { input.v = [0, 0, 0]; input.drive = null; }
      if (this.halted && !input.deadman && !this.keys.has(" ")) this.halted = false;
      if (this.halted) { input.v = [0, 0, 0]; input.dq = [0, 0, 0, 0]; input.deadman = false; input.drive = null; }
      // Manejo del carrito: comando normalizado × velocidad elegida. También mueve el AGV simulado.
      const d = input.drive, k = this.driveSpeed;
      this.drive = d ? { x: d.x * k, y: d.y * k, r: d.r * k, enable: input.deadman } : { x: 0, y: 0, r: 0, enable: false };
      this.noteMotion(started);
      if (d) input.v = [this.drive.x * 250, -this.drive.y * 200, -this.drive.r * 1.0];
      if (input.v.some(Boolean)) this.route = null;
      if (input.dq.some(Boolean)) this.armMotion = null;
      const lim = this.config.limits;
      if (this.armMotion) {
        const m = this.armMotion;
        const i = clamp(Math.round((started - m.start) / 1000 / m.duration * (m.q.length - 1)), 0, m.q.length - 1);
        this.q = m.q[i].slice();
        if (i === m.q.length - 1) this.armMotion = null;
      } else {
        this.q = this.q.map((v, i) => clamp(v + dt * input.dq[i], ...lim[i]));
      }
      const following = Boolean(this.route);
      const velocity = following ? this.plannedVelocity(started) : input.v;
      if (!following) {
        const [vx, vy, w] = velocity, pose = this.pose, heading = pose[2] + dt * w / 2;
        pose[0] += dt * (vx * Math.cos(heading) - vy * Math.sin(heading));
        pose[1] += dt * (vx * Math.sin(heading) + vy * Math.cos(heading));
        pose[2] += dt * w;
      }
      this.velocity = velocity;
      this.armStep(started);
      const arm = this.arm;
      if (this.armLive && arm.active && !arm.move) arm.sent = this.q.slice();
      const epoch = this.generation;
      const frame = await this.api("frame", {
        q: this.q, v: velocity, hardware: false, gripper_open: this.grip, drive: this.drive,
        ...(this.wheelCommand() ? { wheels: this.wheelCommand() } : {}),
        arm_live: arm.active && Boolean(arm.sent), arm_q: arm.sent || this.q, arm_signs: arm.signs, arm_grip: arm.grip,
      });
      this.netFails = 0;
      if (epoch === this.generation) {
        this.frame = frame;
        if (this.armLive && arm.sent) {
          if (frame.arm_note?.startsWith("Pose en choque") && this.armGood) { arm.sent = this.armGood.slice(); this.q = this.armGood.slice(); }
          else if (!frame.arm_note) this.armGood = arm.sent.slice();
        }
        pushPoint(this.baseTrace, this.pose.slice(0, 2));
        pushPoint(this.armTrace, frame.tcp.slice(0, 3));
        this.checkArm();
        this.emit();
      }
    } catch (e) {
      if (e instanceof TypeError && this.live) {
        if (++this.netFails >= 3) await this.connectServer(true);
      } else this.say(e.message);
    } finally {
      this.tickTimer = setTimeout(() => this.tick(), Math.max(5, 60 - (performance.now() - started)));
    }
  }

  // ---------- simulación del brazo ----------
  setJoint = (i, value) => {
    const [lo, hi] = this.config.limits[i];
    if (!Number.isFinite(value)) return;
    this.marker ||= this.q.slice();
    this.armMotion = null;
    this.q = this.q.map((v, k) => (k === i ? clamp(value, lo, hi) : v));
    this.emit();
  };
  /** Pose recta (servos a 90°); consola.py vieja sin "straight" -> [0, 90, 0, 0]. */
  straight() { return this.config.straight || [0, 90, 0, 0]; }
  /** Pieza para la vista 3D (marco del brazo): la fijada por "Recuperar pieza" o la última vista por la cámara.
   *  state: "locked" (fijada), "ok" (al alcance), "far" (fuera de alcance), "stale" (sin lectura reciente). */
  pieceView(now = performance.now()) {
    const r = this.rescue, depth = this.vision.config?.victim?.grasp ?? 30;
    if (r.running && r.target) return { grasp: r.target, top: [r.target[0], r.target[1], r.target[2] + depth], state: "locked", fade: 1 };
    const p = this.piece;
    if (!p) return null;
    const age = now - p.at;
    if (age > 5000) return null;
    const plan = r.plan && now - r.plan.at < 1500 ? r.plan : null;
    const state = age > 600 ? "stale" : plan?.ok ? "ok" : "far";
    return { grasp: p.grasp, top: p.base, state, fade: age > 600 ? Math.max(0.15, 0.45 * (1 - (age - 600) / 4400)) : 1 };
  }
  /** Pose de transporte: brazo recto (servos a 90°). */
  goTransport = () => { this.armMotion = null; this.marker = null; this.q = this.straight().slice(); this.emit(); };
  goHome = () => { this.armMotion = null; this.marker = null; this.q = this.config.home.slice(); this.emit(); };
  toggleGrip = () => { this.grip = !this.grip; this.emit(); };
  play(path) { this.armMotion = { ...path, start: performance.now() }; this.marker = null; }
  simulateJoint = this.run(async () => {
    if (!this.marker) throw new Error("Mueve primero un deslizador para fijar la pose final.");
    this.play(await this.api("joint", { q: this.marker.slice(), end: this.q.slice() }));
  });
  clearTraces = () => { this.baseTrace = []; this.armTrace = []; this.emit(); };
  toggleWorkspace = () => { this.showWorkspace = !this.showWorkspace; this.emit(); };

  // ---------- rutas de la base ----------
  addWaypoint = p => {
    if (this.route || this.waypoints.length >= 30) return;
    this.waypoints = [...this.waypoints, p];
    this.emit();
  };
  clearRoute = () => { this.waypoints = []; this.route = null; this.emit(); };
  runRoute = () => { if (this.waypoints.length) this.startRoute(0); this.emit(); };
  resetPose = () => { this.pose = [0, 0, 0]; this.route = null; this.baseTrace = []; this.emit(); };

  // ---------- cinemática inversa ----------
  setGoal = (i, v) => { this.goal = this.goal.map((x, k) => (k === i ? v : x)); this.emit(); };
  checkGoal() {
    if (this.goal.some(v => !Number.isFinite(v))) throw new Error("Introduce los cuatro valores de la pose.");
    return this.goal.slice();
  }
  async solveIK(profile) {
    const out = await this.api("ik", { q: this.q, goal: this.checkGoal(), profile });
    this.ik = out;
    this.solutions = [...out.branches, { ...out.nr, name: "Newton–Raphson" }, { ...out.lm, name: "Levenberg–Marquardt" }];
    const first = this.solutions.findIndex(s => s.valid);
    this.solution = first >= 0 ? String(first) : "";
    return out;
  }
  solve = this.run(() => this.solveIK());
  applySolution = this.run(async () => {
    const item = this.solutions[this.solution];
    if (!item?.valid) throw new Error("Resuelve la IK y selecciona una solución admisible.");
    this.play(await this.api("joint", { q: this.q, end: item.q }));
    this.setTab("operacion");
  });
  cartesianLine = this.run(async () => {
    this.play(await this.solveIK("cartesian"));
    this.setTab("operacion");
  });
  goalFromTcp = () => { const t = this.frame?.tcp; if (t) { this.goal = t.map(v => Math.round(v * 10) / 10); this.emit(); } };

  // ---------- brazo físico (PCA9685, firmware V7) ----------
  async armState() { return (await this.api("arm_state")).arm || {}; }
  async armActivate() {
    const arm = this.arm, cfg = this.config;
    arm.lost = "";
    await this.api("arm_on");
    let a = {};
    for (let t = 0; t < 15; t++) {
      await wait(100);
      a = await this.armState();
      if (a.on && a.fresh) break;
    }
    if (!a.ok) throw new Error("El ESP32 no detecta el PCA9685: revisa SDA (GPIO21), SCL (GPIO22), VCC y GND.");
    if (!a.on) throw new Error("El ESP32 no confirmó el encendido de los servos.");
    const pos = a.pos || [];
    const straight = this.straight();   // al activar, el brazo va a la pose recta (no a HOME)
    const from = straight.map((h, i) => (Number.isFinite(pos[i]) ? clamp(h + (pos[i] - 90) * arm.signs[i], ...cfg.limits[i]) : h));
    arm.sent = from; arm.move = null; arm.active = true;
    if (from.some((v, i) => Math.abs(v - straight[i]) > 0.5)) {
      const out = await this.api("joint", { q: from, end: straight });
      arm.move = { q: out.q, duration: out.duration, start: performance.now() };
    }
  }
  armToggle = this.run(async () => {
    const arm = this.arm;
    if (arm.busy) return;
    arm.busy = true; this.emit();
    try { if (arm.active) { arm.active = false; arm.move = null; } else await this.armActivate(); }
    finally { arm.busy = false; }
  });
  armRelease = this.run(async () => { this.arm.active = false; this.arm.move = null; this.arm.lost = ""; await this.api("arm_off"); });
  armGoToPose = this.run(async () => {
    const arm = this.arm;
    if (!arm.active || !arm.sent) throw new Error("Primero pulsa Activar brazo.");
    if (arm.move) throw new Error("Espera a que termine el movimiento en curso.");
    const target = this.q.slice();
    if (target.every((v, i) => Math.abs(v - arm.sent[i]) < 0.05)) return;
    const out = await this.api("joint", { q: arm.sent, end: target });
    arm.move = { q: out.q, duration: out.duration, start: performance.now() };
  });
  armTrim = this.run(async trim => { await this.api("arm_trim", { trim }); this.say("TRIM aplicado: " + trim + " µs", "ok"); });
  setArmSign = (i, inverted) => { this.arm.signs = this.arm.signs.map((s, k) => (k === i ? (inverted ? -1 : 1) : s)); this.emit(); };
  setArmGrip = (i, v) => { if (Number.isFinite(v)) { this.arm.grip = this.arm.grip.map((g, k) => (k === i ? clamp(v, 0, 180) : g)); this.emit(); } };
  armStep(now) {
    const m = this.arm.move;
    if (!m) return;
    const n = m.q.length, f = clamp((now - m.start) / 1000 / m.duration, 0, 1);
    this.arm.sent = m.q[Math.round(f * (n - 1))].slice();
    m.progress = f;
    if (f >= 1) this.arm.move = null;
  }
  checkArm() {
    const arm = this.arm, a = this.frame?.arm || {};
    if (arm.active && this.frame?.connected && a.fresh && !a.on) {
      arm.active = false; arm.move = null;
      arm.lost = "Los servos se apagaron solos: el ESP32 se reinició o se apagó la fuente. Revisa la alimentación y pulsa Activar brazo.";
    }
    if (arm.active && !this.frame?.connected) { arm.active = false; arm.move = null; }
  }

  // ---------- banco físico V6 ----------
  cartPermittedTab() { return this.tab === "motores" || this.tab === "operacion"; }
  cartVisible() { return this.cartPermittedTab() && !document.hidden && document.hasFocus(); }
  cartCall(action, data = {}) { return this.api("cart_" + action, data); }
  cartRender(s) {
    const c = this.cart;
    c.lastData = performance.now();
    c.state = s;
    if (s.fault) { c.held = null; c.token = null; c.source = null; c.xboxRelease = true; c.accepted = false; c.notice = s.fault; }
  }
  cartHalt = async () => {
    const c = this.cart;
    c.epoch++; c.held = null; c.token = null; c.source = null; c.xboxRelease = true; c.accepted = false;
    try { this.cartRender(await this.cartCall("stop")); }
    catch (e) { c.notice = e.message + " · desconecta potencia si es necesario."; }
    this.emit();
  };
  cartRelease = async () => {
    const c = this.cart;
    if (!c.held || c.releasing) return;
    if (!c.accepted) { await this.cartHalt(); return; }
    const old = c.token;
    c.epoch++; c.held = null; c.token = null; c.source = null; c.accepted = false; c.releasing = true; c.xboxRelease = true;
    try { this.cartRender(await this.cartCall("release", { token: old, safe: c.safe })); }
    catch { await this.cartHalt(); }
    finally { c.releasing = false; this.emit(); }
  };
  cartStart = async (direction, kind) => {
    const c = this.cart;
    if (c.busy || c.releasing || c.held || !this.cartVisible() || !c.safe || !c.state?.armed || !c.state.idle || performance.now() - c.lastData >= 450) return;
    const speed = Number(c.speed);
    if (!Number.isFinite(speed) || speed < 25 || speed > 35) { c.notice = "Selecciona 25–35 RPM."; this.emit(); return; }
    const id = ++c.epoch;
    c.token = crypto.randomUUID(); c.held = direction; c.source = kind; c.accepted = false; c.busy = true;
    this.emit();
    try {
      const s = await this.cartCall("start", { token: c.token, direction, rpm: speed, safe: true });
      if (id !== c.epoch) { await this.cartHalt(); return; }
      c.accepted = true;
      this.cartRender(s);
    } catch (e) { c.notice = e.message; await this.cartHalt(); }
    finally { c.busy = false; this.emit(); }
  };
  cartPointerUp = () => { if (this.cart.source === "pointer") this.cartRelease(); };
  cartPointerCancel = () => { if (this.cart.source === "pointer") this.cartHalt(); };
  setCartSafe = v => { this.cart.safe = v; if (!v) this.cartHalt(); this.emit(); };
  cartAction = (action, extra = {}) => this.run(async () => {
    try { this.cartRender(await this.cartCall(action, { safe: this.cart.safe, ...extra })); this.cart.notice = ""; }
    catch (e) { this.cart.notice = e.message; }
  })();
  cartReset = this.run(async () => {
    try { this.cartRender(await this.cartCall("reset", { stationary: true })); } catch (e) { this.cart.notice = e.message; }
  });

  cartXbox() {
    const c = this.cart, p = standardPad();
    const lb = !!p?.buttons[4]?.pressed, lt = p?.buttons[6]?.value || 0, rt = p?.buttons[7]?.value || 0;
    const axes = [-(p?.axes[1] || 0), p?.axes[0] || 0, p?.axes[2] || 0], base = this.gamepadMode === "CART";
    const i = axes.map(Math.abs).indexOf(Math.max(...axes.map(Math.abs))), a = axes[i];
    const direction = lt > 0.55 && rt > 0.55 ? null : rt > 0.55 ? "cw" : lt > 0.55 ? "ccw" : Math.abs(a) < 0.55 ? null : [["forward", "back"], ["cw", "ccw"], ["right", "left"]][i][a > 0 ? 0 : 1];
    this.pad.direction = p ? direction : null;
    if (!p) { if (c.padWasConnected && (c.source === "xbox" || c.state?.armed)) this.cartHalt(); c.padWasConnected = false; c.xboxRelease = true; return; }
    c.padWasConnected = true;
    if (!this.cartVisible() || !c.safe) { c.xboxRelease = true; if (c.source === "xbox") this.cartHalt(); return; }
    if (!base) { c.xboxRelease = true; if (c.source === "xbox") this.cartRelease(); return; }
    if (!lb) { if (c.source === "xbox") { this.cartRelease(); return; } if (!direction && !c.busy && !c.releasing) c.xboxRelease = false; return; }
    if (c.source === "xbox") { if (direction !== c.held) this.cartRelease(); return; }
    if (!c.xboxRelease && direction && c.state?.armed && c.state.idle && !c.busy && !c.releasing) { c.xboxRelease = true; this.cartStart(direction, "xbox"); }
    else if (direction && (!c.state?.idle || !c.state?.armed)) c.xboxRelease = true;
  }
  async cartLoop() {
    const c = this.cart;
    try {
      this.cartXbox();
      if (this.cartPermittedTab()) {
        if (!c.busy && !c.releasing) {
          c.busy = true;
          try {
            if (c.held && (!this.cartVisible() || !c.safe)) await this.cartHalt();
            else if (c.held) this.cartRender(await this.cartCall("hold", { token: c.token, safe: true }));
            else this.cartRender(await this.cartCall("state"));
          } catch (e) { c.notice = e.message; if (c.held) await this.cartHalt(); }
          finally { c.busy = false; }
        }
      } else if (c.held || c.state?.armed || c.state?.mode === 1) await this.cartHalt();
    } finally { this.cartTimer = setTimeout(() => this.cartLoop(), 65); }
  }
  /** Velocidad estimada del chasis a partir de RPM de encoders (visualización, no odometría). */
  cartFeedback() {
    const c = this.cart, s = c.state;
    const live = s?.connected && s?.ready && !s.fault && performance.now() - c.lastData < 450;
    const rows = live ? s.rows : null, p = PATTERNS[c.held];
    let v = [0, 0, 0];
    if (rows && s.armed && s.active && c.accepted && p && WHEELS.slice(0, 3).every(w => rows[w])) {
      const act = p.slice(0, 3).map((x, i) => (x ? i : -1)).filter(i => i >= 0);
      const rpm = act.length ? clamp(act.reduce((a, i) => a + p[i] * rows[WHEELS[i]].rpm, 0) / act.length, 0, 40) : 0;
      const w = p.map(x => x * rpm * 2 * Math.PI / 60);
      v = [24 * (w[0] + w[1] + w[2] + w[3]) / 4, 24 * (-w[0] + w[1] + w[2] - w[3]) / 4, 24 * (-w[0] + w[1] - w[2] + w[3]) / (4 * 167.175)];
    }
    return { connected: !!s?.connected, armed: !!s?.armed, active: !!s?.active, rows, v };
  }

  // ---------- utilidades ----------
  setPort = p => { this.port = p; this.emit(); };
  setCartWheel = w => { this.cart.wheel = w; this.emit(); };
  setCartSpeed = v => { this.cart.speed = v; this.emit(); };
  selectSolution = i => { this.solution = String(i); this.emit(); };

  // ---------- visión (webcam externa + ArUco) ----------
  applyVision(st) {
    const v = this.vision;
    v.config = st.config; v.lens = st.lens; v.scan = st.scan || null;
    v.info = { minViews: st.min_views, facing: st.facing, dictionaries: st.dictionaries, resolutions: st.resolutions };
    this.applyVisionHead(st);
  }
  applyVisionHead(h) {
    const v = this.vision;
    Object.assign(v, { running: h.running, status: h.status, fps: h.fps, mode: h.mode, views: h.views, data: h.data });
    if (!h.running && v.frameUrl) this.setVisionFrame(null);
  }
  setVisionFrame(url) {
    const old = this.vision.frameUrl;
    this.vision.frameUrl = url;
    for (const fn of this.visionFrame) fn(url);
    if (old) URL.revokeObjectURL(old);
  }
  /** La vista se suscribe aquí para poner cada cuadro en su <img> (30 fps sin re-renderizar toda la app). */
  onVisionFrame = fn => { this.visionFrame.add(fn); fn(this.vision.frameUrl); return () => this.visionFrame.delete(fn); };
  async visionRefresh() {
    if (!this.live) return;
    try { this.applyVision(await (await fetch(this.client.url("/vision"), { cache: "no-store" })).json()); this.emit(); }
    catch { /* consola.py antigua o sin respuesta */ }
  }
  /** Llama a consola.py; devuelve true si salió bien (el error se muestra como aviso). */
  visionCall = async (action, data = {}) => {
    if (!this.live) { this.say("La visión corre en Python (OpenCV): inicia consola.py."); return false; }
    this.vision.busy = true; this.emit();
    try { this.applyVision(await this.api("vision_" + action, data)); return true; }
    catch (e) { this.say(e.message); return false; }
    finally { this.vision.busy = false; this.emit(); }
  };
  visionStart = () => this.visionCall("start");
  /** Busca las webcams conectadas (en segundo plano en consola.py) y espera el resultado. */
  visionScan = async () => {
    if (!(await this.visionCall("scan"))) return;
    for (let t = 0; t < 60 && this.vision.scan?.busy; t++) { await wait(500); await this.visionRefresh(); }
    const n = this.vision.scan?.cams?.length || 0;
    if (!n) this.say("No se encontró ninguna webcam. Revisa el cable USB y que ningún otro programa la esté usando.", "warn");
  };
  /** Elige la webcam por número; si la vista está abierta, se reabre con la nueva. */
  visionPick = index => this.visionCall("config", { config: { camera: index } });
  visionStop = () => this.visionCall("stop");
  visionMode = mode => this.visionCall("mode", { mode });
  visionLensCapture = () => this.visionCall("lens_capture");
  visionLensReset = () => this.visionCall("lens_reset");
  visionLensCalibrate = async () => {
    if (!(await this.visionCall("lens_calibrate"))) return;
    const l = this.vision.lens;
    this.say(`Lente calibrada: error RMS ${l.rms} px con ${l.views} vistas.`, l.rms <= 1 ? "ok" : "warn");
  };
  visionArenaSet = async () => {
    if (!(await this.visionCall("arena_set"))) return;
    const info = this.vision.config?.arena_info;
    if (info?.markers === 2) this.say(`Arena fijada con los 2 marcadores · error ${info.rms} px. Ya puedes quitarlos.`, info.rms <= 1.5 ? "ok" : "warn");
    else this.say("Arena fijada solo con el origen (menos preciso). Ya puedes quitar el marcador.", "warn");
  };
  visionArenaClear = () => this.visionCall("arena_clear");
  /** Cambia un valor de la configuración: section = "victim" | "robot" | "arena" | "board" | null (raíz). */
  visionSet = (section, key, value) => this.visionCall("config", { config: section ? { [section]: { [key]: value } } : { [key]: value } });
  // ---------- recuperar pieza (fase 3 del PDF) ----------
  setRescue = (key, value) => { if (Number.isFinite(value)) { this.rescue[key] = clamp(value, 0, 150); this.rescue.plan = null; this.emit(); } };
  /** Mediana de las lecturas recientes del punto de agarre (la pieza queda fija antes de que el brazo la tape). */
  graspPoint(ms = 1000) {
    const now = performance.now();
    const recent = this.graspSamples.filter(s => now - s.at < ms);
    if (recent.length < 3) return null;
    const med = i => recent.map(s => s.g[i]).sort((a, b) => a - b)[recent.length >> 1];
    return { point: [med(0), med(1), med(2)], via: recent.at(-1).via };
  }
  /** ¿El AGV está quieto desde hace 1 s? Por comando (manejo / prueba de ruedas) y, si la cámara lo ve, por su pose. */
  agvStill() { return performance.now() - this.lastMove > 1000; }
  noteMotion(now) {
    const d = this.drive;
    if ((d.enable && (d.x || d.y || d.r)) || this.wheelTest.held) this.lastMove = now;
  }
  /** Revisa en vivo (cada ~300 ms) si la pieza está dentro del espacio de trabajo del brazo. */
  async refreshPlan() {
    const r = this.rescue;
    if (r.planBusy || r.running || !this.live) return;
    const now = performance.now();
    if (now - r.planAt < 300) return;
    const g = this.graspPoint(500);
    if (!g) { if (r.plan) { r.plan = null; this.emit(); } return; }
    r.planBusy = true; r.planAt = now;
    try {
      const plan = await this.api("grasp_plan", { point: g.point, approach: r.approach, lift: r.lift });
      r.plan = { ...plan, point: g.point, via: g.via, at: performance.now() };
    } catch { r.plan = null; }
    finally { r.planBusy = false; }
  }
  /** Condiciones para habilitar "Recuperar pieza". */
  rescueChecks() {
    const v = this.vision, r = this.rescue, now = performance.now();
    const seen = v.running && Boolean(this.graspPoint(500));
    const plan = r.plan && now - r.plan.at < 1500 ? r.plan : null;
    const still = this.agvStill();
    return [
      { key: "seen", ok: seen, label: seen ? "La cámara ve la pieza y el AGV" : !v.running ? "Webcam cerrada" : "No se ven a la vez la pieza y el AGV" },
      { key: "reach", ok: seen && Boolean(plan?.ok), label: !seen || !plan ? "Alcance: esperando la pieza" : plan.ok ? `Dentro del alcance · ${plan.reach.toFixed(0)} mm, pinza a ${plan.phi}°` : plan.reason },
      { key: "still", ok: still, label: still ? "AGV quieto" : "AGV en movimiento: suelta el control" },
    ];
  }
  canRescue() { return !this.rescue.running && !this.arm.move && this.rescueChecks().every(c => c.ok); }
  async rescueMove(end, gen, label) {
    this.rescueStep(label);
    const arm = this.arm, physical = this.rescue.physical;
    const from = physical ? arm.sent : this.q;
    const out = await this.api("joint", { q: from, end });
    if (physical) arm.move = { q: out.q, duration: out.duration, start: performance.now() };
    this.play(out);
    await this.rescueWait(out.duration * 1000 + 200, gen);
  }
  async rescueWait(ms, gen) {
    const end = performance.now() + ms;
    while (performance.now() < end) {
      await wait(50);
      if (gen !== this.generation) throw new Error("Recuperación detenida con PARO.");
      if (this.rescue.physical && !this.arm.active) throw new Error("Se apagaron los servos a media secuencia.");
      if (!this.agvStill()) { this.stopAll(); throw new Error("Se mandó mover el AGV durante la recuperación: se detuvo todo."); }
    }
  }
  rescueStep(label) {
    const r = this.rescue;
    r.step = label;
    r.steps = r.steps.map(s => (s.state === "run" ? { ...s, state: "ok" } : s)).concat({ label, state: "run" });
    this.emit();
  }
  /** Fija la pieza, abre la pinza, aproximación, bajada, cierre, subida y HOME.
   *  En el brazo real si está activado; si no, solo en la simulación. */
  rescueGrasp = async () => {
    const r = this.rescue;
    if (r.running) return;
    const gen = this.generation;
    if (!this.canRescue()) { this.say(this.rescueChecks().find(c => !c.ok)?.label || "Espera a que termine el movimiento del brazo."); return; }
    Object.assign(r, { running: true, steps: [], error: "", target: null, physical: this.arm.active });
    this.emit();
    try {
      const g = this.graspPoint(1000);   // a partir de aquí la secuencia usa esta posición fija: ya no necesita ver los ArUco
      const plan = await this.api("grasp_plan", { point: g.point, approach: r.approach, lift: r.lift });
      if (!plan.ok) throw new Error(plan.reason);
      r.target = g.point;
      this.rescueStep(`Pieza fijada en (${g.point.map(v => v.toFixed(0)).join(", ")}) mm${g.via === "directo" ? " · sin arena: precisión baja" : ""}`);
      this.rescueStep("Abriendo pinza");
      this.grip = true;
      await this.rescueWait(600, gen);
      await this.rescueMove(plan.approach, gen, `Aproximación: ${r.approach} mm arriba (pinza a ${plan.phi}°)`);
      await this.rescueMove(plan.grasp, gen, "Bajando al agarre");
      this.rescueStep("Cerrando pinza");
      this.grip = false;
      await this.rescueWait(900, gen);
      await this.rescueMove(plan.lift, gen, `Levantando ${r.lift} mm`);
      await this.rescueMove(this.config.home, gen, "A HOME con la pieza");
      this.rescueStep(r.physical ? "Pieza recuperada" : "Listo (solo simulación: activa el brazo para hacerlo en el real)");
      r.steps = r.steps.map(s => ({ ...s, state: "ok" }));
      this.say(r.physical ? "Pieza recuperada. Ya puedes llevarla a la zona de extracción." : "Secuencia simulada. Activa el brazo para ejecutarla en el real.", "ok");
    } catch (e) {
      r.error = e.message;
      r.steps = r.steps.map(s => (s.state === "run" ? { ...s, state: "bad" } : s));
      this.say(e.message);
    } finally {
      r.running = false; r.step = "";
      this.robotSamples = [];   // la pose vista con el brazo tapando no debe contar como movimiento al terminar
      this.emit();
    }
  };

  async visionLoop() {
    const v = this.vision;
    let delay = 250;
    try {
      if (this.live && (v.running || this.tab === "vision" || this.tab === "operacion")) {
        const r = await fetch(this.client.url("/vision.jpg?after=" + v.seq), { cache: "no-store", signal: AbortSignal.timeout(2500) });
        const head = r.headers.get("X-Vision");
        if (head) {
          const h = JSON.parse(head);
          const changed = h.running !== v.running || h.status !== v.status || h.mode !== v.mode;
          if (r.status === 200) {
            v.seq = h.seq;
            this.setVisionFrame(URL.createObjectURL(await r.blob()));
          }
          this.applyVisionHead(h);
          const g = h.data?.victim?.grasp;
          const now = performance.now();
          if (g) { this.graspSamples.push({ g, at: now, via: h.data.victim.via }); if (this.graspSamples.length > 60) this.graspSamples.shift(); }
          if (g && h.data.victim.base) this.piece = { base: h.data.victim.base, grasp: g, at: now };
          const ra = h.data?.robot?.arena;
          // Durante "Recuperar pieza" la cámara ya no cuenta: el brazo tapa el ArUco del AGV y su pose brinca.
          // Solo detiene la secuencia si de verdad se manda manejar (noteMotion).
          if (ra && !this.rescue.running) {
            // Quieto según la cámara: la pose del AGV no cambió más de 8 mm / 3° en el último ~0,7 s.
            this.robotSamples = this.robotSamples.filter(s => now - s.at < 700).concat({ p: ra, at: now });
            const first = this.robotSamples[0].p;
            if (Math.hypot(ra[0] - first[0], ra[1] - first[1]) > 8 || Math.abs(((ra[2] - first[2] + 540) % 360) - 180) > 3) this.lastMove = now;
          }
          if (this.tab === "operacion" || this.rescue.running) this.refreshPlan();
          if (changed || now - this.visionEmitAt > 120) { this.visionEmitAt = now; this.emit(); }
          delay = r.status === 200 ? 4 : h.running ? 15 : 400;
        }
      }
    } catch { delay = 1000; }
    finally { this.visionTimer = setTimeout(() => this.visionLoop(), delay); }
  }
}

let singleton = null;
export function getEngine() {
  if (typeof window === "undefined") return null;
  singleton ||= new Engine();
  return singleton;
}
