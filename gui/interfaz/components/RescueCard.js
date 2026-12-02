"use client";
import { useEngine } from "@/lib/useEngine";
import { Card, NumField, Note } from "./ui";
import { VisionVideo } from "./ViewVision";
import GraspOffsets from "./GraspOffsets";
import { IconCamera, IconCheck, IconGrip, IconX } from "./icons";

/** Operación: video de la webcam y "Recuperar pieza" (se habilita con la pieza al alcance y el AGV quieto). */
export default function RescueCard() {
  const e = useEngine();
  const r = e.rescue, v = e.vision;
  const checks = e.rescueChecks();
  const ready = e.canRescue();
  return (
    <Card title="Cámara · recuperar pieza" icon={<IconCamera size={16} />}
      right={<span className={`chip ${e.arm.active ? "" : "text-amber"}`}><span className={`dot ${e.arm.active ? "dot-ok" : "dot-warn"}`} />{e.arm.active ? "Brazo real" : "Solo simulación"}</span>}>
      <VisionVideo />
      {v.running && !v.lens && <Note tone="warn" className="mt-3">La lente no está calibrada: sin ella no hay posiciones. Hazlo en la pestaña <button className="underline" onClick={() => e.setTab("vision")}>Visión</button>.</Note>}

      {!r.running && (
        <ul className="mt-3 flex flex-col gap-1.5 text-[12.5px]" aria-label="Condiciones para recuperar la pieza">
          {checks.map(c => (
            <li key={c.key} className="flex items-center gap-2">
              {c.ok ? <IconCheck size={14} className="shrink-0 text-accent" /> : <IconX size={14} className="shrink-0 text-dim" />}
              <span className={c.ok ? "text-text" : "text-muted"}>{c.label}</span>
            </li>
          ))}
        </ul>
      )}

      <button className="btn btn-primary mt-3 h-11 w-full text-[14px]" onClick={e.rescueGrasp} disabled={!ready}>
        <IconGrip size={16} />{r.running ? r.step || "Recuperando…" : "Recuperar pieza"}
      </button>

      {r.steps.length > 0 && (
        <ol className="mt-3 flex flex-col gap-1.5 text-[12.5px]">
          {r.steps.map((s, i) => (
            <li key={i} className="flex items-center gap-2">
              {s.state === "ok" ? <IconCheck size={14} className="shrink-0 text-accent" /> : s.state === "bad" ? <IconX size={14} className="shrink-0 text-red" /> : <span className="dot dot-warn mx-[3.5px]" />}
              <span className={s.state === "run" ? "text-text" : "text-muted"}>{s.label}</span>
            </li>
          ))}
        </ol>
      )}
      {r.error && !r.running && <Note tone="bad" className="mt-3">{r.error}</Note>}

      <div className="mt-3"><GraspOffsets disabled={r.running} /></div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <label className="text-[12px] text-muted">Aproximación arriba (mm)
          <NumField value={r.approach} digits={0} onCommit={x => e.setRescue("approach", x)} className="mt-1 h-8 w-full" disabled={r.running} />
        </label>
        <label className="text-[12px] text-muted">Subida al final (mm)
          <NumField value={r.lift} digits={0} onCommit={x => e.setRescue("lift", x)} className="mt-1 h-8 w-full" disabled={r.running} />
        </label>
      </div>
      <p className="mt-2 text-[12px] leading-relaxed text-dim">Maneja el AGV hasta dejar la pieza al alcance y suelta el control. Al recuperar: se fija la posición de la pieza, se abre la pinza, el brazo llega arriba, baja, cierra, sube y se va a HOME con la pieza. Si el AGV se mueve, o con Esc / PARO, se detiene todo.</p>
    </Card>
  );
}
