"use client";
// Dibujo del AGV visto desde arriba (medidas de ASSY AGV.step, marco del brazo) para colocar el ArUco del robot
// arrastrándolo. X al frente (arriba en el dibujo), Y a la izquierda (izquierda en el dibujo), origen en la cintura.
import { useRef, useState } from "react";
import { OBSTACLES } from "@/lib/kin";

const [, CHASSIS] = OBSTACLES.find(([n]) => n === "chasis");
const [, BLOCK] = OBSTACLES.find(([n]) => n === "bloque trasero");
const WHEELS = OBSTACLES.filter(([n]) => n.startsWith("rueda")).map(([, b]) => b);
const FACING_DEG = { frente: 0, izquierda: 90, atras: 180, derecha: -90 };
const NEXT = { frente: "izquierda", izquierda: "atras", atras: "derecha", derecha: "frente" };
const FACING_TEXT = { frente: "al frente", izquierda: "a la izquierda", atras: "hacia atrás", derecha: "a la derecha" };
const SNAP = 5;
const LIMIT = { x: [-200, 120], y: [-125, 125] };

// marco del brazo (x, y) -> dibujo (u a la derecha, v hacia abajo)
const toSvg = (x, y) => [-y, -x];
const rect = ([x0, x1, y0, y1]) => { const [u0, v0] = toSvg(x1, y1); return { x: u0, y: v0, width: y1 - y0, height: x1 - x0 }; };
const insideBlock = (x, y) => x >= BLOCK[0] && x <= BLOCK[1] && y >= BLOCK[2] && y <= BLOCK[3];
const clamp = (v, [lo, hi]) => Math.min(hi, Math.max(lo, v));
/** Altura de la superficie donde cae el centro del marcador: bloque trasero o placa superior. */
export const surfaceZ = (x, y) => (insideBlock(x, y) ? BLOCK[4] : 0);

export default function MountPicker({ robot, onCommit, disabled }) {
  const svg = useRef(null);
  const [drag, setDrag] = useState(null);       // posición mientras se arrastra (aún sin guardar)
  const x = drag?.x ?? robot.x, y = drag?.y ?? robot.y;
  const side = Math.min(robot.side, 120);
  const [cu, cv] = toSvg(x, y);
  const psi = (FACING_DEG[robot.facing] ?? 0) * Math.PI / 180;
  const [du, dv] = [-Math.sin(psi), -Math.cos(psi)];   // dirección del borde superior en el dibujo

  const point = ev => {
    const p = svg.current.createSVGPoint();
    p.x = ev.clientX; p.y = ev.clientY;
    const q = p.matrixTransform(svg.current.getScreenCTM().inverse());
    const snap = v => Math.round(v / SNAP) * SNAP;
    return { x: clamp(snap(-q.y), LIMIT.x), y: clamp(snap(-q.x), LIMIT.y) };
  };
  const commit = (nx, ny) => onCommit({ x: nx, y: ny, z: surfaceZ(nx, ny) });
  const down = ev => {
    if (disabled) return;
    ev.currentTarget.setPointerCapture(ev.pointerId);
    setDrag(point(ev));
  };
  const move = ev => { if (drag) setDrag(point(ev)); };
  const up = () => { if (drag) { commit(drag.x, drag.y); setDrag(null); } };
  const key = ev => {
    const step = ev.shiftKey ? 20 : SNAP;
    const d = { ArrowUp: [step, 0], ArrowDown: [-step, 0], ArrowLeft: [0, step], ArrowRight: [0, -step] }[ev.key];
    if (!d || disabled) return;
    ev.preventDefault();
    commit(clamp(robot.x + d[0], LIMIT.x), clamp(robot.y + d[1], LIMIT.y));
  };

  const hx = 0.5 * side;
  const arrow = (x1, y1, x2, y2, label, anchor) => {
    const [u1, v1] = toSvg(x1, y1), [u2, v2] = toSvg(x2, y2);
    return (
      <g className="pointer-events-none">
        <line x1={u1} y1={v1} x2={u2} y2={v2} stroke="var(--accent)" strokeWidth="1.6" markerEnd="url(#mp-arrow)" />
        <text x={u2 + (anchor === "end" ? -4 : 0)} y={v2 - 5} textAnchor={anchor} className="fill-[var(--accent)] text-[9px]">{label}</text>
      </g>
    );
  };
  return (
    <div className="flex flex-col gap-2">
      <svg ref={svg} viewBox="-130 -125 260 330" className="w-full touch-none select-none rounded-lg border border-line bg-bg/60"
        onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDrag(null)} role="group"
        aria-label="AGV visto desde arriba. Arrastra el ArUco a donde lo pegaste.">
        <defs>
          <marker id="mp-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M0 0 8 4 0 8z" fill="var(--accent)" />
          </marker>
          <pattern id="mp-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="6" stroke="var(--line-2)" strokeWidth="2" />
          </pattern>
        </defs>
        {/* chasis, ruedas y bloque trasero */}
        {WHEELS.map((w, i) => <rect key={i} {...rect(w)} rx="3" fill="var(--line-2)" />)}
        <rect {...rect(CHASSIS)} rx="4" fill="var(--panel-2, #202226)" stroke="var(--line-2)" strokeWidth="1.2" />
        <rect {...rect(BLOCK)} rx="2" fill="url(#mp-hatch)" stroke="var(--line-2)" />
        <text x={rect(BLOCK).x + rect(BLOCK).width / 2} y={rect(BLOCK).y + rect(BLOCK).height + 10} textAnchor="middle" className="fill-[var(--dim)] text-[8px]">bloque trasero · 45 mm</text>
        <text x="0" y="-104" textAnchor="middle" className="fill-[var(--dim)] text-[9px]">FRENTE</text>
        {/* ejes desde la cintura */}
        {arrow(0, 0, 70, 0, "+X", "start")}
        {arrow(0, 0, 0, 70, "+Y", "end")}
        <circle cx="0" cy="0" r="9" fill="none" stroke="var(--accent)" strokeWidth="1.6" />
        <circle cx="0" cy="0" r="2.5" fill="var(--accent)" />
        <text x="12" y="13" className="fill-[var(--muted)] text-[8px]">cintura (0, 0)</text>
        {/* cotas del marcador */}
        <g className="pointer-events-none" stroke="var(--muted)" strokeWidth="1" strokeDasharray="3 3">
          <line x1="0" y1="0" x2="0" y2={cv} />
          <line x1="0" y1={cv} x2={cu} y2={cv} />
        </g>
        <text x="4" y={cv / 2} className="pointer-events-none fill-[var(--text)] text-[9px]">X {x}</text>
        <text x={cu / 2} y={cv + (cv < 0 ? -5 : 12)} textAnchor="middle" className="pointer-events-none fill-[var(--text)] text-[9px]">Y {y}</text>
        {/* el ArUco */}
        <g transform={`translate(${cu} ${cv})`} onPointerDown={down} onKeyDown={key} tabIndex={disabled ? -1 : 0}
          className={disabled ? "" : "cursor-grab outline-none active:cursor-grabbing [&:focus-visible>rect]:stroke-[var(--accent)]"}
          role="slider" aria-label={`ArUco del AGV: X ${x} mm, Y ${y} mm. Flechas para mover.`} aria-valuetext={`X ${x}, Y ${y}`}>
          <rect x={-hx} y={-hx} width={side} height={side} rx="1.5" fill="#f2f2f0" stroke={drag ? "var(--accent)" : "#0d0d0d"} strokeWidth={drag ? 2.5 : 1.5} />
          <rect x={-hx * 0.72} y={-hx * 0.72} width={side * 0.72} height={side * 0.72} fill="#141414" />
          <rect x={-hx * 0.36} y={-hx * 0.36} width={side * 0.36} height={side * 0.36} fill="#f2f2f0" />
          {/* borde de arriba del dibujo impreso */}
          <line x1={du * hx - dv * hx} y1={dv * hx + du * hx} x2={du * hx + dv * hx} y2={dv * hx - du * hx} stroke="var(--amber, #e5a84b)" strokeWidth="3.5" strokeLinecap="round" />
          <circle cx="0" cy="0" r="2.2" fill="var(--amber, #e5a84b)" />
        </g>
      </svg>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-muted">
        <span><span className="inline-block h-[3px] w-4 rounded bg-[var(--amber,#e5a84b)] align-middle" /> borde de arriba del dibujo: <b className="text-text">{FACING_TEXT[robot.facing]}</b></span>
        <button type="button" className="btn btn-sm" disabled={disabled} onClick={() => onCommit({ facing: NEXT[robot.facing] || "frente" })}>Girar 90°</button>
      </div>
    </div>
  );
}
