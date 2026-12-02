"use client";
// Manejo del carrito a control remoto (firmware agv_mecanum_ota, sin encoders) con Xbox o teclado.
import { useEffect, useRef, useState } from "react";
import { useEngine } from "@/lib/useEngine";
import { SPEEDS } from "@/lib/engine";
import { Card, Note } from "./ui";
import { IconGamepad, IconKeyboard, IconRefresh, IconStop, IconWheel } from "./icons";

// Posición de cada rueda en la vista superior (frente arriba) y su índice en la telemetría (TI, DI, TD, DD).
const WHEEL_VIEW = [
  { name: "DI", label: "Delantera izq.", idx: 1, x: 0, y: 0 },
  { name: "DD", label: "Delantera der.", idx: 3, x: 1, y: 0 },
  { name: "TI", label: "Trasera izq.", idx: 0, x: 0, y: 1 },
  { name: "TD", label: "Trasera der.", idx: 2, x: 1, y: 1 },
];

/** Misma mezcla que el firmware, para previsualizar sin telemetría (en % del rango). */
function mix({ x, y, r }) {
  const w = [x - y + r, x + y + r, x + y - r, x - y - r];
  const m = Math.max(1, ...w.map(Math.abs));
  return w.map(v => (v / m) * 100);
}

function status(e) {
  const rc = e.frame?.rc, device = e.frame?.device;
  if (!e.live) return ["Modo demo", "Inicia consola.py para manejar el carrito real. Aquí puedes practicar: el AGV simulado se mueve.", "warn"];
  if (device === "v7") return ["Firmware V7 conectado", "Este panel es para el firmware del carrito (firmware/agv_mecanum_ota). Usa Motores V6 para el banco.", "warn"];
  if (!rc) return ["Sin conexión", "Conecta la laptop a la red CartPI-AGV, elige «WiFi · CartPI-AGV» arriba y pulsa Conectar ESP32.", "idle"];
  if (!rc.fresh) return ["Sin telemetría", "Conectado, pero el ESP32 no está mandando datos. Revisa la alimentación o reconecta.", "warn"];
  if (rc.estop) return ["Paro físico presionado", "Suelta el botón de paro del AGV y pulsa Reset.", "bad"];
  if (rc.fault) return ["Fallo: " + rc.fault, "Revisa la causa y pulsa Reset.", "bad"];
  const h = e.wheelTest.held;
  if (h && e.wheelCommand()) return [h.wheel === "ALL" ? "Probando las 4 ruedas" : "Probando rueda " + h.wheel, "Suelta el botón para detener.", "ok"];
  if (e.drive.enable) return ["Manejando", "Suelta LB (o Espacio) para detener.", "ok"];
  return ["Listo", "Mantén LB (o Espacio en el teclado) y mueve el stick izquierdo.", "idle"];
}

export default function ViewManejar() {
  const e = useEngine();
  const [title, sub, tone] = status(e);
  const rc = e.frame?.rc;
  const toneCls = { ok: "border-accent/40", warn: "border-amber/40", bad: "border-red/50", idle: "border-line" }[tone];
  const dot = { ok: "dot-ok", warn: "dot-warn", bad: "dot-bad", idle: "" }[tone];
  return (
    <div className="flex flex-col gap-4">
      <section className={`card flex flex-wrap items-center gap-x-6 gap-y-3 p-4 ${toneCls}`}>
        <div className="flex min-w-[260px] flex-1 items-center gap-3">
          <span className={`dot ${dot} h-3 w-3`} />
          <div>
            <div className="text-[20px] font-semibold tracking-tight">{title}</div>
            <p className="text-[13px] text-muted">{sub}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {(rc?.fault || rc?.estop) && <button className="btn" onClick={e.rcReset}><IconRefresh size={14} />Reset</button>}
          <div className="flex items-center gap-2">
            <span className="text-[12.5px] text-muted">Velocidad</span>
            <div className="seg" role="group" aria-label="Velocidad máxima">
              {SPEEDS.map(s => <button key={s} aria-pressed={e.driveSpeed === s} onClick={() => e.setDriveSpeed(s)}>{s * 100}%</button>)}
            </div>
          </div>
        </div>
      </section>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex min-w-0 flex-col gap-4">
          <Card title="Ruedas" icon={<IconWheel size={16} />} right={<span className="eyebrow">{rc?.tel ? "PWM aplicado (telemetría)" : "comando (sin telemetría)"}</span>}>
            <DriveView />
          </Card>
          <WheelTest />
          <LateralTrim />
        </div>
        <div className="flex flex-col gap-4">
          <Card title="Conexión" right={rc && <button className="btn btn-sm btn-ghost" onClick={e.rcStatus}>STATUS</button>}>
            <div className="grid grid-cols-2 gap-2 text-[12.5px]">
              <Row label="Enlace" value={rc ? rc.label || "conectado" : e.live ? "desconectado" : "modo demo"} ok={Boolean(rc)} />
              <Row label="Telemetría" value={rc ? (rc.fresh ? "4 Hz" : "sin datos") : "—"} ok={rc?.fresh} warn={rc && !rc.fresh} />
              <Row label="Paro físico" value={rc?.fresh ? (rc.estop ? "presionado" : "suelto") : "—"} ok={rc?.fresh && !rc.estop} bad={rc?.estop} />
              <Row label="Xbox" value={e.pad.connected ? (e.gamepadMode === "CART" ? "modo Base" : "modo Brazo") : "no detectado"} ok={e.pad.connected && e.gamepadMode === "CART"} warn={e.pad.connected && e.gamepadMode !== "CART"} />
            </div>
            {e.pad.connected && e.gamepadMode !== "CART" && (
              <Note tone="warn" className="mt-3">El control está en modo Brazo. Pulsa <b>Y</b> o <button className="underline" onClick={() => e.setGamepadMode("CART")}>cámbialo aquí</button>.</Note>
            )}
            <button className="btn btn-danger mt-3 w-full" onClick={e.stopAll}><IconStop size={13} />Detener carrito</button>
          </Card>
          <Card title="Controles" icon={<IconGamepad size={16} />}>
            <ul className="flex flex-col gap-2 text-[13px]">
              <Key k="LB (mantener)" d="Hombre muerto: sin LB el carrito no se mueve" />
              <Key k="Stick izquierdo ↕" d="Adelante / atrás" />
              <Key k="Stick izquierdo ↔" d="Girar sobre su eje" />
              <Key k="Stick derecho ↔" d="Deslizarse de lado" />
              <Key k="Cruceta ↑ / ↓" d="Subir / bajar velocidad" />
              <Key k="B" d="Paro" />
              <Key k="Esc" d="Paro desde el teclado" />
            </ul>
            <div className="mt-3 flex items-start gap-2 rounded-lg border border-line bg-bg/50 p-3 text-[12.5px] text-muted">
              <IconKeyboard size={15} className="mt-0.5 shrink-0" />
              <span>Sin Xbox: mantén <span className="kbd">Espacio</span> y usa <span className="kbd">W</span><span className="kbd">S</span> adelante/atrás, <span className="kbd">A</span><span className="kbd">D</span> girar, <span className="kbd">Q</span><span className="kbd">E</span> de lado.</span>
            </div>
          </Card>
          <Card title="Registro"><Log lines={rc?.events || []} /></Card>
        </div>
      </div>
    </div>
  );
}

/** Botón de "mantener presionado": la rueda gira solo mientras se sostiene. */
function Hold({ wheel, dir, disabled, children, label }) {
  const e = useEngine();
  const h = e.wheelTest.held;
  const on = h?.wheel === wheel && h?.dir === dir;
  const start = () => !disabled && e.wheelHold(wheel, dir);
  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={label}
      aria-pressed={on}
      className={`btn h-11 flex-1 touch-none select-none ${on ? "btn-primary" : ""}`}
      onPointerDown={ev => { if (ev.button !== 0) return; ev.preventDefault(); ev.currentTarget.setPointerCapture(ev.pointerId); start(); }}
      onPointerUp={e.wheelRelease}
      onPointerCancel={e.wheelRelease}
      onLostPointerCapture={e.wheelRelease}
      onKeyDown={ev => { if ((ev.key === "Enter" || ev.key === " ") && !ev.repeat) { ev.preventDefault(); start(); } }}
      onKeyUp={ev => { if (ev.key === "Enter" || ev.key === " ") e.wheelRelease(); }}
      onBlur={e.wheelRelease}
    >{children}</button>
  );
}

function WheelTest() {
  const e = useEngine();
  const rc = e.frame?.rc;
  const ready = Boolean(rc?.fresh && !rc.estop && !rc.fault);
  const pct = e.wheelTest.pct;
  const blocks = [["DI", "Delantera izq."], ["DD", "Delantera der."], ["TI", "Trasera izq."], ["TD", "Trasera der."]];
  return (
    <Card title="Prueba por rueda" icon={<IconWheel size={16} />} right={<span className="eyebrow">mantén presionado</span>}>
      <div className="mb-4 flex items-center gap-3">
        <span className="w-20 shrink-0 text-[12.5px] text-muted">Potencia</span>
        <input type="range" className="range" min={5} max={100} step={5} value={pct} style={{ "--p": `${((pct - 5) / 95) * 100}%` }}
          onChange={ev => e.setWheelPct(Number(ev.target.value))} aria-label="Potencia de la prueba por rueda en %" />
        <span className="num w-12 shrink-0 text-right text-[14px]">{pct}%</span>
      </div>
      <div className="grid grid-cols-2 gap-3">
        {blocks.map(([w, label]) => (
          <div key={w} className="rounded-lg border border-line bg-bg/50 p-3">
            <div className="mb-2 flex items-baseline justify-between"><span className="font-semibold">{w}</span><span className="text-[11.5px] text-dim">{label}</span></div>
            <div className="flex gap-2">
              <Hold wheel={w} dir={1} disabled={!ready} label={`${label} hacia adelante`}>▲ Adelante</Hold>
              <Hold wheel={w} dir={-1} disabled={!ready} label={`${label} hacia atrás`}>▼ Atrás</Hold>
            </div>
          </div>
        ))}
      </div>
      <div className="mt-3 flex gap-2">
        <Hold wheel="ALL" dir={1} disabled={!ready} label="Las cuatro ruedas hacia adelante">▲ Las 4 adelante</Hold>
        <Hold wheel="ALL" dir={-1} disabled={!ready} label="Las cuatro ruedas hacia atrás">▼ Las 4 atrás</Hold>
      </div>
      <p className="mt-3 text-[12px] leading-relaxed text-dim">
        {ready ? "La rueda gira solo mientras mantienes el botón (ruedas en el aire). Si una gira al revés de lo que dice el botón, invierte su MOTOR_SIGN en el firmware." :
          "Conecta el carrito (y suelta el paro físico) para habilitar la prueba."}
      </p>
    </Card>
  );
}

/** Ajuste del movimiento lateral por rueda: solo escala el término lateral de la mezcla en el ESP32. */
function TrimRow({ wheel, label, value, disabled }) {
  const e = useEngine();
  const [draft, setDraft] = useState(null);
  const v = draft ?? Math.round((value ?? 1) * 100);
  const commit = () => { if (draft !== null) { e.rcTrim(wheel, draft / 100); setDraft(null); } };
  return (
    <div className="grid grid-cols-[110px_minmax(0,1fr)_52px] items-center gap-3">
      <div className="leading-tight"><div className="font-semibold">{wheel}</div><div className="text-[11.5px] text-dim">{label}</div></div>
      <input type="range" className="range" min={20} max={150} step={5} value={v} disabled={disabled}
        style={{ "--p": `${((v - 20) / 130) * 100}%` }}
        onChange={ev => setDraft(Number(ev.target.value))} onPointerUp={commit} onKeyUp={commit} onBlur={commit}
        aria-label={`Ajuste del lateral de ${label} en %`} />
      <span className={`num text-right text-[13.5px] ${v !== 100 ? "text-amber" : ""}`}>{v}%</span>
    </div>
  );
}

function LateralTrim() {
  const e = useEngine();
  const rc = e.frame?.rc, t = rc?.trim;
  const ready = Boolean(rc?.fresh && t);
  const rows = [["DI", "Delantera izq.", 1], ["DD", "Delantera der.", 3], ["TI", "Trasera izq.", 0], ["TD", "Trasera der.", 2]];
  return (
    <Card title="Ajuste del lateral" icon={<IconWheel size={16} />} right={<span className="eyebrow">se guarda en el ESP32</span>}>
      <div className="flex flex-col gap-3">
        {rows.map(([w, label, idx]) => <TrimRow key={w} wheel={w} label={label} value={t?.[idx]} disabled={!ready} />)}
      </div>
      <p className="mt-3 text-[12px] leading-relaxed text-dim">
        {ready ? "Solo afecta al movimiento de lado (stick derecho), no al avance ni al giro. Si una rueda gira más rápido que las demás al ir de lado, bájala (p. ej. 70 %) y prueba de nuevo." :
          rc ? "El firmware cargado no reporta el ajuste: carga la versión nueva de agv_mecanum_ota." : "Conecta el carrito para ajustar."}
      </p>
    </Card>
  );
}

function Row({ label, value, ok, warn, bad }) {
  const d = bad ? "dot-bad" : warn ? "dot-warn" : ok ? "dot-ok" : "";
  return (
    <div className="rounded-lg border border-line bg-bg/50 px-3 py-2">
      <div className="text-[11.5px] text-dim">{label}</div>
      <div className="mt-0.5 flex items-center gap-2 font-medium"><span className={`dot ${d}`} />{value}</div>
    </div>
  );
}

function Key({ k, d }) {
  return <li className="flex items-center justify-between gap-3"><span className="text-muted">{d}</span><span className="kbd !h-6 shrink-0 !px-2 !text-[11.5px]">{k}</span></li>;
}

function Log({ lines }) {
  const ref = useRef(null);
  const text = lines.slice(-60).join("\n");
  useEffect(() => { const el = ref.current; if (el) el.scrollTop = el.scrollHeight; }, [text]);
  return <pre ref={ref} className="matrix h-40 text-[11.5px] text-muted [overflow-anchor:none]">{text || "—"}</pre>;
}

function DriveView() {
  const e = useEngine();
  const rc = e.frame?.rc, tel = rc?.tel;
  const d = e.drive;
  const test = e.wheelCommand();
  const values = tel ? WHEEL_VIEW.map(w => tel.pwm[w.idx])
    : test ? WHEEL_VIEW.map(w => test[w.idx])
    : (() => { const m = mix(d); return WHEEL_VIEW.map(w => (d.enable ? m[w.idx] : 0)); })();
  // Vector de traslación: x adelante (arriba), y derecha.
  const mag = Math.min(1, Math.hypot(d.x, d.y));
  const ang = Math.atan2(d.y, d.x);
  const L = 70 * mag;
  const ax = 150 + L * Math.sin(ang), ay = 150 - L * Math.cos(ang);
  return (
    <div className="grid items-center gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="canvas-frame mx-auto aspect-square w-full max-w-[420px]">
        <svg viewBox="0 0 300 300" className="absolute inset-0 h-full w-full" role="img" aria-label="Vista superior del carrito con el comando actual">
          <text x="150" y="20" textAnchor="middle" fontSize="11" fill="var(--dim)">FRENTE</text>
          <rect x="95" y="60" width="110" height="180" rx="10" fill="var(--raise)" stroke="var(--line-2)" />
          {WHEEL_VIEW.map((w, i) => {
            const v = values[i] || 0, cx = w.x ? 222 : 78, cy = w.y ? 200 : 100, h = Math.min(1, Math.abs(v) / 100) * 34;
            return (
              <g key={w.name}>
                <rect x={cx - 13} y={cy - 36} width="26" height="72" rx="6" fill="var(--bg)" stroke="var(--line-2)" />
                <rect x={cx - 13} y={v >= 0 ? cy - h : cy} width="26" height={h} rx="3" fill={v >= 0 ? "var(--accent)" : "var(--amber)"} opacity=".85" />
                <line x1={cx - 13} x2={cx + 13} y1={cy} y2={cy} stroke="var(--line-2)" />
                <text x={w.x ? cx + 20 : cx - 20} y={cy - 4} textAnchor={w.x ? "start" : "end"} fontSize="12" fontWeight="600" fill="var(--text)">{w.name}</text>
                <text x={w.x ? cx + 20 : cx - 20} y={cy + 12} textAnchor={w.x ? "start" : "end"} fontSize="11" fill="var(--muted)" className="num">{Math.round(v)}%</text>
              </g>
            );
          })}
          {Math.abs(d.r) > 0.02 && (
            <path d={d.r > 0 ? "M 150 104 A 46 46 0 0 1 196 150" : "M 150 104 A 46 46 0 0 0 104 150"} fill="none" stroke="var(--amber)" strokeWidth="3" strokeLinecap="round" opacity={0.4 + 0.6 * Math.min(1, Math.abs(d.r))} />
          )}
          <circle cx="150" cy="150" r="4" fill="var(--muted)" />
          {mag > 0.02 && (
            <g stroke="var(--accent)" strokeWidth="4" strokeLinecap="round" fill="none">
              <line x1="150" y1="150" x2={ax} y2={ay} />
              <path d={`M ${ax} ${ay} l ${-9 * Math.sin(ang - 0.5)} ${9 * Math.cos(ang - 0.5)} M ${ax} ${ay} l ${-9 * Math.sin(ang + 0.5)} ${9 * Math.cos(ang + 0.5)}`} />
            </g>
          )}
        </svg>
      </div>
      <div className="flex flex-col gap-3">
        {[["Adelante / atrás", d.x], ["Lateral (derecha +)", d.y], ["Giro (horario +)", d.r]].map(([l, v]) => (
          <div key={l}>
            <div className="mb-1 flex justify-between text-[12.5px]"><span className="text-muted">{l}</span><span className="num">{Math.round(v * 100)}%</span></div>
            <div className="relative h-2 rounded-full bg-line">
              <div className="absolute top-0 h-2 rounded-full bg-accent" style={{ left: v >= 0 ? "50%" : `${50 + v * 50}%`, width: `${Math.abs(v) * 50}%` }} />
              <div className="absolute left-1/2 top-[-3px] h-[14px] w-px bg-line-2" />
            </div>
          </div>
        ))}
        <p className="mt-1 text-[12px] leading-relaxed text-dim">
          Los porcentajes ya incluyen la velocidad elegida ({e.driveSpeed * 100}%). Barras de las ruedas: azul hacia adelante, ámbar hacia atrás. Sin encoders, el carrito no mide su velocidad real: el AGV de la vista 3D es una estimación.
        </p>
      </div>
    </div>
  );
}
