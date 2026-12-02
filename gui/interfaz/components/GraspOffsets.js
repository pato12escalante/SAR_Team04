"use client";
// Offsets del agarre con dibujo de la pinza: vista superior (más lejos / más cerca, izquierda / derecha, sobre la
// línea cintura -> pieza) y vista lateral (qué tanto baja bajo el ArUco). Los valores viven en vision_config.json
// (victim.reach, victim.lateral, victim.grasp) y consola.py los aplica al punto de agarre.
import { useEngine } from "@/lib/useEngine";
import { NumField } from "./ui";

const S = 1.6;            // px por mm en los dibujos
const R = 20;             // radio de la pieza (40 mm, la del PDF)
const MAX = 40;           // el dibujo recorta offsets más grandes (el valor sí se aplica completo)
const clampDraw = v => Math.max(-MAX, Math.min(MAX, v));
const sign = v => (v > 0 ? "+" : "");

function Step({ onClick, label, children, disabled, className = "" }) {
  return <button type="button" className={`btn btn-sm btn-icon ${className}`} onClick={onClick} disabled={disabled} aria-label={label} title={label}>{children}</button>;
}

export default function GraspOffsets({ disabled }) {
  const e = useEngine();
  const v = e.vision.config?.victim;
  if (!v) return null;
  const set = (key, value, lo, hi) => e.visionSet("victim", key, Math.round(Math.max(lo, Math.min(hi, value))));
  const reach = v.reach ?? 0, lateral = v.lateral ?? 0, depth = v.grasp ?? 30, height = v.height ?? 60;
  const moveR = d => set("reach", reach + d, -100, 100);
  const moveL = d => set("lateral", lateral + d, -100, 100);
  const moveZ = d => set("grasp", depth + d, -150, 200);
  const off = disabled || e.vision.busy;

  // Vista superior: la cintura queda abajo; "más lejos" es hacia arriba y la izquierda del brazo, a la izquierda.
  const tx = -clampDraw(lateral) * S, ty = -clampDraw(reach) * S;
  // Vista lateral: la cintura a la izquierda; el piso abajo. La pinza baja vertical hasta (reach, altura de agarre).
  const floorY = 70, topY = floorY - height * S * 0.55, gz = height - depth;
  const gy = floorY - Math.max(-10, Math.min(height + 40, gz)) * S * 0.55, gx = clampDraw(reach) * S;

  return (
    <div className="rounded-lg border border-line bg-bg/40 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-[12.5px] font-medium">Offsets de agarre</span>
        <button type="button" className="btn btn-ghost btn-sm" disabled={off || (!reach && !lateral)} onClick={() => e.visionCall("config", { config: { victim: { reach: 0, lateral: 0 } } })}>Centrar</button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {/* Vista superior */}
        <div className="flex flex-col items-center gap-1">
          <span className="text-[11.5px] text-dim">Vista de arriba</span>
          <div className="grid grid-cols-[34px_128px_34px] place-items-center gap-1">
            <span />
            <Step onClick={() => moveR(5)} label="Más lejos de la cintura (+5 mm)" disabled={off}>↑</Step>
            <span />
            <Step onClick={() => moveL(5)} label="A la izquierda (+5 mm)" disabled={off}>←</Step>
            <svg viewBox="-75 -75 150 150" className="h-[128px] w-[128px]" role="img" aria-label={`Agarre ${reach} mm más lejos y ${lateral} mm a la izquierda del centro de la pieza`}>
              <line x1="0" y1="72" x2="0" y2="-72" stroke="var(--line-2)" strokeDasharray="3 3" />
              <line x1="-72" y1="0" x2="72" y2="0" stroke="var(--line-2)" strokeDasharray="3 3" />
              <circle r={R * S} fill="#ff8a3d" fillOpacity="0.28" stroke="#ff8a3d" strokeWidth="1.5" />
              <rect x={-8} y={-8} width="16" height="16" fill="#141414" stroke="#f2f2f0" strokeWidth="1.5" />
              {/* pinza: palma y dos dedos que cierran de lado a lado */}
              <g transform={`translate(${tx} ${ty})`}>
                <rect x={-26} y={-5} width="52" height="10" rx="2" fill="var(--accent)" fillOpacity="0.25" stroke="var(--accent)" />
                <rect x={-34} y={-9} width="8" height="18" rx="2" fill="var(--accent)" />
                <rect x={26} y={-9} width="8" height="18" rx="2" fill="var(--accent)" />
                <circle r="3" fill="var(--text)" />
              </g>
              {(reach || lateral) ? <line x1="0" y1="0" x2={tx} y2={ty} stroke="var(--text)" strokeWidth="1.4" markerEnd="url(#go-arrow)" /> : null}
              <defs><marker id="go-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0 8 4 0 8z" fill="var(--text)" /></marker></defs>
              <text x="0" y="70" textAnchor="middle" className="fill-[var(--dim)] text-[9px]">↓ hacia la cintura</text>
            </svg>
            <Step onClick={() => moveL(-5)} label="A la derecha (−5 mm)" disabled={off}>→</Step>
            <span />
            <Step onClick={() => moveR(-5)} label="Más cerca de la cintura (−5 mm)" disabled={off}>↓</Step>
            <span />
          </div>
          <div className="mt-1 grid w-full grid-cols-2 gap-2">
            <label className="text-[11.5px] text-muted">Lejos (+) / cerca (−)<NumField value={reach} digits={0} onCommit={x => set("reach", x, -100, 100)} className="mt-1 h-8 w-full text-center" disabled={off} /></label>
            <label className="text-[11.5px] text-muted">Izq. (+) / der. (−)<NumField value={lateral} digits={0} onCommit={x => set("lateral", x, -100, 100)} className="mt-1 h-8 w-full text-center" disabled={off} /></label>
          </div>
        </div>

        {/* Vista lateral */}
        <div className="flex flex-col items-center gap-1">
          <span className="text-[11.5px] text-dim">Vista de lado</span>
          <div className="grid grid-cols-[34px_128px_34px] place-items-center gap-1">
            <span />
            <svg viewBox="-75 -75 150 150" className="h-[128px] w-[128px]" role="img" aria-label={`La pinza baja hasta ${gz} mm del piso`}>
              <line x1="-75" y1={floorY} x2="75" y2={floorY} stroke="var(--line-2)" strokeWidth="2" />
              <rect x={-R * S} y={topY} width={2 * R * S} height={floorY - topY} fill="#ff8a3d" fillOpacity="0.28" stroke="#ff8a3d" strokeWidth="1.5" />
              <rect x={-12} y={topY - 3} width="24" height="4" fill="#141414" stroke="#f2f2f0" strokeWidth="1" />
              <line x1="-75" y1={gy} x2="75" y2={gy} stroke="var(--accent)" strokeDasharray="3 3" opacity="0.7" />
              {/* pinza bajando vertical: muñeca, palma y dedos con las puntas en el punto de agarre */}
              <g transform={`translate(${gx} ${gy})`}>
                <rect x={-4} y={-150} width="8" height="112" fill="var(--accent)" fillOpacity="0.25" stroke="var(--accent)" />
                <rect x={-24} y={-40} width="48" height="8" rx="2" fill="var(--accent)" fillOpacity="0.25" stroke="var(--accent)" />
                <rect x={-24} y={-34} width="7" height="34" rx="2" fill="var(--accent)" />
                <rect x={17} y={-34} width="7" height="34" rx="2" fill="var(--accent)" />
                <circle r="3" fill="var(--text)" />
              </g>
              <text x="-72" y={floorY - 4} className="fill-[var(--dim)] text-[9px]">← cintura</text>
              <text x="72" y={floorY + 4} textAnchor="end" dominantBaseline="hanging" className="fill-[var(--dim)] text-[9px]">piso</text>
            </svg>
            <div className="flex flex-col gap-1">
              <Step onClick={() => moveZ(-5)} label="Que baje 5 mm menos" disabled={off}>↑</Step>
              <Step onClick={() => moveZ(5)} label="Que baje 5 mm más" disabled={off}>↓</Step>
            </div>
          </div>
          <label className="mt-1 w-full text-[11.5px] text-muted">Bajar bajo el ArUco (mm, acepta −)
            <NumField value={depth} digits={0} onCommit={x => set("grasp", x, -150, 200)} className="mt-1 h-8 w-full text-center" disabled={off} />
          </label>
        </div>
      </div>
      <p className="mt-2 text-[11.5px] leading-relaxed text-dim">
        Punta de la pinza: <span className="num text-text">{sign(reach)}{reach}</span> mm {reach >= 0 ? "más lejos" : "más cerca"}, <span className="num text-text">{sign(lateral)}{lateral}</span> mm {lateral >= 0 ? "a la izquierda" : "a la derecha"} y a <span className="num text-text">{gz}</span> mm del piso. Las flechas mueven 5 mm. Si la pinza llega corta, sube &quot;lejos&quot;; si llega cargada a un lado, corrige izquierda / derecha. La cruz blanca de la vista 3D se mueve con estos valores.
      </p>
    </div>
  );
}
