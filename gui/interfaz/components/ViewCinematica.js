"use client";
import { useRef, useState } from "react";
import { getEngine } from "@/lib/engine";
import { useEngine } from "@/lib/useEngine";
import { Card, NumField, Note, Stat, fmt, useCanvas } from "./ui";
import { IconCrosshair, IconPlay, IconRoute, IconSigma, IconTarget } from "./icons";

const GOAL = [["X", "mm"], ["Y", "mm"], ["Z", "mm"], ["φ", "°"]];

export default function ViewCinematica() {
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <IkCard />
      <DhCard />
    </div>
  );
}

function IkCard() {
  const e = useEngine();
  const sols = e.solutions;
  const pick = e.solutions[e.solution];
  return (
    <Card title="Cinemática inversa" icon={<IconCrosshair size={16} />} right={<button className="btn btn-sm btn-ghost" onClick={e.goalFromTcp} title="Copiar el TCP actual como objetivo"><IconTarget size={13} />Usar TCP actual</button>}>
      <p className="mb-2 text-[12.5px] text-muted">Objetivo cartesiano en el marco del brazo</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {GOAL.map(([l, u], i) => (
          <label key={l} className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[12px] font-semibold text-accent">{l}</span>
            <NumField value={e.goal[i]} onCommit={v => e.setGoal(i, v)} className="h-10 w-full pl-8 pr-10 text-right text-[14px]" aria-label={`${l} en ${u}`} />
            <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-dim">{u}</span>
          </label>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button className="btn btn-primary" onClick={e.solve}><IconSigma size={14} />Resolver IK</button>
        <button className="btn" onClick={e.cartesianLine} title="Recta cartesiana con perfil trapezoidal (LSPB) desde la pose actual"><IconRoute size={14} />Simular recta LSPB</button>
      </div>

      {sols.length > 0 && (
        <div className="mt-4 fade-in">
          <div className="eyebrow mb-2">Soluciones · elige una</div>
          <div className="grid gap-2 sm:grid-cols-2">
            {sols.map((s, i) => {
              const selected = String(i) === e.solution;
              const tag = s.valid ? ["admisible", "text-accent"] : s.collision ? ["choca: " + s.collision, "text-red"] : ["fuera de límites", "text-amber"];
              return (
                <button key={i} disabled={!s.valid} onClick={() => e.selectSolution(i)}
                  className={`rounded-xl border p-3 text-left transition ${selected ? "border-accent bg-accent/8 ring-1 ring-accent/40" : "border-line bg-bg/50 hover:border-line-2"} disabled:cursor-not-allowed disabled:opacity-55`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-semibold">{s.name}</span>
                    <span className={`text-[11px] ${tag[1]}`}>{tag[0]}</span>
                  </div>
                  <div className="num mt-1.5 grid grid-cols-4 gap-1 text-[12px]">
                    {s.q.map((v, k) => <span key={k}><span className="text-dim">q{k + 1} </span>{v.toFixed(1)}</span>)}
                  </div>
                  <div className="num mt-1 text-[11px] text-dim">
                    error {fmt(s.error, 3)} mm{s.history ? ` · ${fmt(s.pitch_error, 2)}° · ${Math.max(0, s.history.length - 1)} iter.` : ""}
                  </div>
                </button>
              );
            })}
          </div>
          <button className="btn btn-primary mt-3 w-full" onClick={e.applySolution} disabled={!pick?.valid}><IconPlay size={14} />Simular {pick?.valid ? pick.name : "solución"}</button>
        </div>
      )}
      {e.ik && <Convergence />}
      <p className="mt-3 text-[12px] leading-relaxed text-dim">Se acepta una solución con residual de posición &lt; 2 mm y cabeceo &lt; 0,5°, sin choque con suelo, chasis ni ruedas (holgura 10 mm).</p>
    </Card>
  );
}

function Convergence() {
  const ref = useRef(null);
  useCanvas(ref, (ctx, w, h) => {
    const ik = getEngine().ik;
    if (!ik) return;
    const nr = ik.nr.history, lm = ik.lm.history;
    const max = Math.max(1, ...nr, ...lm), n = Math.max(2, nr.length, lm.length) - 1;
    const px = i => 36 + i * (w - 52) / n, py = v => h - 24 - v / max * (h - 44);
    ctx.strokeStyle = "#24262b"; ctx.lineWidth = 1;
    for (let k = 0; k <= 4; k++) { const y = py(max * k / 4); ctx.beginPath(); ctx.moveTo(36, y); ctx.lineTo(w - 16, y); ctx.stroke(); }
    ctx.fillStyle = "#82858b"; ctx.font = "10px Consolas, ui-monospace, monospace"; ctx.textAlign = "right";
    for (let k = 0; k <= 4; k += 2) ctx.fillText((max * k / 4).toFixed(0), 30, py(max * k / 4) + 3);
    const draw = (hist, color) => {
      ctx.beginPath(); hist.forEach((v, i) => (i ? ctx.lineTo(px(i), py(v)) : ctx.moveTo(px(i), py(v))));
      ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.stroke();
      hist.forEach((v, i) => { ctx.beginPath(); ctx.arc(px(i), py(v), 2.2, 0, 7); ctx.fillStyle = color; ctx.fill(); });
    };
    draw(nr, "#e2a65c"); draw(lm, "#8fb0d9");
    ctx.textAlign = "right"; ctx.fillText("iteraciones →", w - 16, h - 6);
  }, []);
  return (
    <div className="mt-4">
      <div className="mb-2 flex items-center justify-between">
        <span className="eyebrow">Convergencia · residual (mm)</span>
        <span className="flex gap-3 text-[11.5px]"><span className="flex items-center gap-1.5 text-amber"><i className="h-0.5 w-3 bg-amber" />Newton–Raphson</span><span className="flex items-center gap-1.5 text-accent"><i className="h-0.5 w-3 bg-accent" />Levenberg–Marquardt</span></span>
      </div>
      <div className="canvas-frame h-44"><canvas ref={ref} className="absolute inset-0 h-full w-full" aria-label="Convergencia de los métodos numéricos" /></div>
    </div>
  );
}

function DhCard() {
  const e = useEngine();
  const [jac, setJac] = useState(false);
  const f = e.frame;
  const [d, a, b, c, off] = e.config.dh;
  const rows = [[1, e.q[0], d, 0, 90], [2, e.q[1], 0, a, 0], [3, e.q[2], 0, b, 0], [4, e.q[3], off, c, 0]];
  const mat = m => m.map(r => r.map(v => v.toFixed(3).padStart(10)).join(" ")).join("\n");
  const cond = f?.condition;
  const condTone = cond === null || cond === undefined ? "red" : cond > 1000 ? "amber" : "accent";
  return (
    <Card title="Denavit–Hartenberg y diagnóstico" icon={<IconSigma size={16} />}>
      <table className="tbl">
        <thead><tr><th>i</th><th>θ (°)</th><th>d (mm)</th><th>a (mm)</th><th>α (°)</th></tr></thead>
        <tbody>{rows.map(r => <tr key={r[0]}><td className="text-dim">{r[0]}</td><td className="text-accent">{r[1].toFixed(2)}</td><td>{r[2]}</td><td>{r[3]}</td><td>{r[4]}</td></tr>)}</tbody>
      </table>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <Stat label="κ escalada" value={cond == null ? "∞ singular" : fmt(cond, 2)} tone={condTone} />
        <Stat label="Yoshikawa |det J|" value={f ? (f.manipulability / 1e6).toFixed(3) : "—"} unit="×10⁶" />
      </div>
      {cond == null && <Note tone="warn" className="mt-2">Pose singular (p. ej. HOME vertical): la IK numérica parte de una pose doblada hacia el objetivo.</Note>}
      <div className="eyebrow mb-1.5 mt-4">Transformación T₀₄</div>
      <pre className="matrix">{f ? mat(f.transform) : "—"}</pre>
      <button className="mt-3 text-[12.5px] text-muted hover:text-text" onClick={() => setJac(j => !j)} aria-expanded={jac}>{jac ? "▾" : "▸"} Jacobiano 4 × 4</button>
      {jac && <pre className="matrix mt-2 fade-in">{f ? mat(f.jacobian) : "—"}</pre>}
      <p className="mt-3 text-[12px] leading-relaxed text-dim">DH medido en ASSY BRAZO.step: d1 = {d}, a2 = {a}, a3 = {b}, a4 = {c}, d4 = {off} mm (desfase lateral de la pinza, compensado en la cintura). q1 = 0 al frente del AGV; HOME = (0, 90, 0, 0)°.</p>
    </Card>
  );
}
