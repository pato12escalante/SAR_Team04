"use client";
import { useEngine } from "@/lib/useEngine";
import { Card, Note } from "./ui";
import { IconGamepad, IconKeyboard } from "./icons";

const MAP = [
  ["LB (mantener)", "Hombre muerto", "Hombre muerto: sin LB no se mueve"],
  ["Joystick izquierdo", "Cintura y hombro", "↕ adelante / atrás · ↔ girar"],
  ["Joystick derecho", "Codo y muñeca", "↔ deslizarse de lado"],
  ["Cruceta ↑ / ↓", "—", "Subir / bajar velocidad"],
  ["A / B", "Abrir / cerrar pinza", "B = paro"],
  ["X", "Mover a pose (brazo real)", "—"],
  ["RB mantenido", "En vivo: el brazo real sigue los sticks", "—"],
  ["Y", "Cambiar a Base", "Cambiar a Brazo"],
];
const KEYS = [["Esc", "PARO de emergencia (en cualquier pestaña)"], ["1 … 7", "Cambiar de pestaña"], ["Espacio", "Hombre muerto del teclado (mantener)"], ["Espacio + W/S", "Carrito: adelante / atrás"], ["Espacio + A/D", "Carrito: girar"], ["Espacio + Q/E", "Carrito: de lado"]];

function Pad({ raw }) {
  const b = i => raw?.buttons?.[i] ?? 0, ax = i => raw?.axes?.[i] ?? 0;
  const on = i => (b(i) > 0.5 ? "var(--accent)" : "var(--raise)");
  const stick = (cx, cy, i, pressed) => (
    <g>
      <circle cx={cx} cy={cy} r="26" fill="var(--bg)" stroke="var(--line-2)" strokeWidth="2" />
      <circle cx={cx + ax(i) * 15} cy={cy + ax(i + 1) * 15} r="15" fill={b(pressed) > 0.5 ? "var(--accent)" : "var(--raise)"} stroke="var(--line-2)" strokeWidth="2" />
    </g>
  );
  const face = (cx, cy, i, l, color) => (
    <g>
      <circle cx={cx} cy={cy} r="13" fill={b(i) > 0.5 ? color : "var(--raise)"} stroke={color} strokeWidth="1.8" />
      <text x={cx} y={cy + 4.5} textAnchor="middle" fontSize="13" fontWeight="700" fill={b(i) > 0.5 ? "#141518" : color}>{l}</text>
    </g>
  );
  const trig = (x, i, l) => (
    <g>
      <rect x={x} y="8" width="70" height="12" rx="6" fill="var(--bg)" stroke="var(--line-2)" />
      <rect x={x} y="8" width={70 * b(i)} height="12" rx="6" fill="var(--amber)" />
      <text x={x + 35} y="34" textAnchor="middle" fontSize="11" fill="var(--muted)">{l}</text>
    </g>
  );
  return (
    <svg viewBox="0 0 420 270" className="mx-auto w-full max-w-[460px]" role="img" aria-label="Estado del control Xbox">
      {trig(48, 6, "LT")}{trig(302, 7, "RT")}
      <rect x="40" y="42" width="110" height="18" rx="9" fill={on(4)} stroke="var(--line-2)" />
      <text x="95" y="55" textAnchor="middle" fontSize="11" fontWeight="700" fill={b(4) > 0.5 ? "#141518" : "var(--muted)"}>LB · hombre muerto</text>
      <rect x="270" y="42" width="110" height="18" rx="9" fill={on(5)} stroke="var(--line-2)" />
      <text x="325" y="55" textAnchor="middle" fontSize="11" fontWeight="700" fill={b(5) > 0.5 ? "#141518" : "var(--muted)"}>RB · en vivo</text>
      <path d="M95 70h230c40 0 60 30 68 80l12 70c5 32-30 48-52 22l-36-42H103l-36 42c-22 26-57 10-52-22l12-70c8-50 28-80 68-80z" fill="var(--panel-2)" stroke="var(--line-2)" strokeWidth="2" />
      {stick(110, 125, 0, 10)}{stick(260, 185, 2, 11)}
      {face(315, 145, 0, "A", "#a3a5a9")}{face(340, 120, 1, "B", "#a3a5a9")}{face(290, 120, 2, "X", "#a3a5a9")}{face(315, 95, 3, "Y", "#a3a5a9")}
      {[[12, 160, 168, "▲"], [13, 160, 202, "▼"], [14, 143, 185, "◀"], [15, 177, 185, "▶"]].map(([i, x, y, g]) => (
        <g key={i}><rect x={x - 10} y={y - 10} width="20" height="20" rx="4" fill={on(i)} stroke="var(--line-2)" /><text x={x} y={y + 4} textAnchor="middle" fontSize="9" fill="var(--muted)">{g}</text></g>
      ))}
      <circle cx="185" cy="110" r="7" fill={on(8)} stroke="var(--line-2)" /><circle cx="235" cy="110" r="7" fill={on(9)} stroke="var(--line-2)" />
    </svg>
  );
}

export default function ViewControl() {
  const e = useEngine();
  const p = e.pad;
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <Card title="Control Xbox" icon={<IconGamepad size={16} />} right={
        <div className="seg" role="group" aria-label="Modo del control">
          {[["ARM", "Brazo"], ["CART", "Base"]].map(([k, l]) => <button key={k} aria-pressed={e.gamepadMode === k} onClick={() => e.setGamepadMode(k)}>{l}</button>)}
        </div>}>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <span className="chip"><span className={`dot ${p.connected ? "dot-ok" : ""}`} />{p.connected ? "Conectado" : "Sin detectar"}</span>
          <span className="chip"><span className={`dot ${p.deadman === "LB activo" ? "dot-ok pulse" : p.deadman.startsWith("Suelta") ? "dot-warn" : ""}`} />{p.deadman}</span>
          {p.connected && <span className="chip">{p.status}</span>}
        </div>
        <div className="canvas-frame p-4"><Pad raw={p.raw} /></div>
        {p.raw ? <p className="num mt-2 truncate text-[11px] text-dim">{p.raw.id}</p> : <Note className="mt-3">Conecta el control (mapeo estándar) y pulsa cualquier botón con esta ventana activa. Mantén <b>LB</b> para mover.</Note>}
      </Card>
      <div className="flex flex-col gap-4">
        <Card title="Mapeo">
          <table className="tbl">
            <thead><tr><th>Entrada</th><th className={e.gamepadMode === "ARM" ? "!text-accent" : ""}>Brazo</th><th className={e.gamepadMode === "CART" ? "!text-accent" : ""}>Base</th></tr></thead>
            <tbody>{MAP.map(r => <tr key={r[0]}><td className="!font-sans font-medium text-text">{r[0]}</td><td className="!font-sans text-muted">{r[1]}</td><td className="!font-sans text-muted">{r[2]}</td></tr>)}</tbody>
          </table>
          <p className="mt-3 text-[12px] leading-relaxed text-dim">Con el firmware del carrito, Base maneja el carrito real desde la pestaña Manejar (u Operación). Con el firmware V7, Base mueve el banco de Motores V6.</p>
        </Card>
        <Card title="Teclado" icon={<IconKeyboard size={16} />}>
          <div className="flex flex-col gap-2">
            {KEYS.map(([k, d]) => <div key={k} className="flex items-center justify-between gap-3 text-[13px]"><span className="text-muted">{d}</span><span className="kbd !h-6 !px-2 !text-[11.5px]">{k}</span></div>)}
          </div>
        </Card>
      </div>
    </div>
  );
}
