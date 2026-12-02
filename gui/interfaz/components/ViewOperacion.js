"use client";
import { useState } from "react";
import dynamic from "next/dynamic";
import { useEngine } from "@/lib/useEngine";
import { ARM_HELP, WHEELS } from "@/lib/engine";
import { Card, NumField, Note, Progress, Stat, fmt } from "./ui";
import RescueCard from "./RescueCard";
import { IconArm, IconGrip, IconHome, IconMotor, IconPlay, IconPower, IconSend, IconSettings, IconPause, IconRefresh } from "./icons";

const Scene3D = dynamic(() => import("./Scene3D"), { ssr: false, loading: () => <div className="canvas-frame grid h-full min-h-[340px] place-items-center text-muted">Cargando vista 3D…</div> });
const JOINTS = [["Cintura", "q1"], ["Hombro", "q2"], ["Codo", "q3"], ["Muñeca", "q4"]];

export default function ViewOperacion() {
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
      <div className="h-[56vh] min-h-[360px] xl:sticky xl:top-[84px] xl:h-[calc(100dvh-108px)]">
        <Scene3D />
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        <RescueCard />
        <JointsCard />
        <ArmCard />
        <BaseCard />
      </div>
    </div>
  );
}

function JointsCard() {
  const e = useEngine();
  const lim = e.config.limits;
  return (
    <Card title="Articulaciones" icon={<IconArm size={16} />} right={<span className="eyebrow">simulación</span>}>
      <div className="flex flex-col gap-3">
        {JOINTS.map(([name, sym], i) => {
          const [lo, hi] = lim[i], v = e.q[i];
          return (
            <div key={sym} className="grid grid-cols-[82px_minmax(0,1fr)_72px] items-center gap-3">
              <div className="leading-tight">
                <div className="text-[13px] font-medium">{name}</div>
                <div className="num text-[11px] text-dim">{sym} · {lo === -hi ? `±${hi}` : `${lo}–${hi}`}°</div>
              </div>
              <input
                type="range" className="range" min={lo} max={hi} step={0.1} value={v}
                style={{ "--p": `${((v - lo) / (hi - lo)) * 100}%` }}
                onChange={ev => e.setJoint(i, Number(ev.target.value))}
                aria-label={`${name} (${sym}) en grados`}
              />
              <NumField value={v} onCommit={x => e.setJoint(i, x)} className="h-8 w-full text-right" aria-label={`${sym} en grados`} />
            </div>
          );
        })}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button className="btn" onClick={e.goHome} title="Pose HOME: cintura 0°, hombro 135°, codo −90°, muñeca −45° (luego Mover a pose)"><IconHome size={15} />HOME</button>
        <button className="btn" onClick={e.goTransport} title="Pose de transporte: brazo recto, todos los servos a 90° (luego Mover a pose)"><IconArm size={15} />Transporte</button>
        <button className={`btn ${e.grip ? "" : "btn-on"}`} onClick={e.toggleGrip}><IconGrip size={15} />{e.grip ? "Cerrar pinza" : "Abrir pinza"}</button>
        <button className="btn" onClick={e.simulateJoint} disabled={!e.marker} title={e.marker ? "Interpola desde la pose registrada hasta la actual" : "Mueve una articulación para fijar la pose final"}><IconPlay size={14} />Simular articular</button>
      </div>
      <p className="mt-3 text-[12px] leading-relaxed text-dim">Mueve las articulaciones para fijar la pose final y pulsa <b className="text-muted">Simular articular</b>: se interpola (quíntico) desde la pose donde empezaste a mover.</p>
    </Card>
  );
}

function ArmCard() {
  const e = useEngine();
  const [calib, setCalib] = useState(false);
  const [trim, setTrim] = useState(null);
  const a = e.frame?.arm || {}, arm = e.arm, connected = e.connected;
  const state = !connected ? ["Sin conexión", "dot"] : !a.fresh ? ["Sin respuesta del brazo", "dot-warn"] : !a.ok ? ["PCA9685 no detectado", "dot-bad"] :
    arm.active ? ["Activo · enviando", "dot-ok pulse"] : a.on ? ["En pausa · con fuerza", "dot-blue"] : ["Servos sueltos", "dot"];
  const same = arm.sent && e.q.every((v, i) => Math.abs(v - arm.sent[i]) < 0.05);
  const progress = arm.move ? arm.move.progress ?? 0 : null;
  const s = e.frame?.servo, pos = a.pos;
  const servo = s || (pos?.length ? pos : null);
  const note = arm.lost || (a.error ? "ESP32: " + a.error : "") || e.frame?.arm_note;
  const trimValue = trim ?? (Number.isFinite(a.trim) ? a.trim : 0);
  return (
    <Card title="Brazo físico" icon={<IconPower size={16} />} right={<span className="chip"><span className={`dot ${state[1]}`} />{state[0]}</span>}>
      <div className="grid grid-cols-2 gap-2">
        <button className={`btn ${arm.active ? "btn-on" : ""}`} onClick={e.armToggle} disabled={arm.busy || !connected || !a.fresh || !a.ok}>
          {arm.active ? <IconPause size={15} /> : <IconPower size={15} />}{arm.busy ? "Activando…" : arm.active ? "Pausar brazo" : "Activar brazo"}
        </button>
        <button className="btn" onClick={e.armRelease} disabled={!connected || !a.on}>Soltar servos</button>
        <button className="btn btn-primary col-span-2 h-10" onClick={e.armGoToPose} disabled={!arm.active || Boolean(arm.move) || same}>
          <IconSend size={15} />Mover a pose
        </button>
      </div>
      <div className="mt-3 min-h-[34px]">
        {e.armLive ? <Note tone="ok">En vivo (RB): el brazo sigue los sticks.</Note> :
          progress !== null ? <div className="flex items-center gap-3"><Progress value={progress} /><span className="num w-10 text-right text-[12px] text-accent">{Math.round(progress * 100)}%</span></div> :
          arm.active ? <p className="text-[12.5px] text-muted">{same ? "✓ El brazo está en la pose elegida." : "La pose elegida es distinta (fantasma naranja = brazo real). Pulsa Mover a pose."}</p> :
          <p className="text-[12px] leading-relaxed text-dim">{ARM_HELP}</p>}
      </div>
      {servo && (
        <div className="mt-2 grid grid-cols-6 gap-1.5 text-center">
          {[["Cint", servo[0]], ["Homb A", servo[1]], ["Homb B", 180 - servo[1]], ["Codo", servo[2]], ["Muñ", servo[3]], ["Pinza", servo[4]]].map(([l, v]) => (
            <div key={l} className="rounded-md border border-line bg-bg/60 px-1 py-1.5">
              <div className="text-[10px] text-dim">{l}</div>
              <div className="num text-[12px] text-accent">{fmt(v, 0)}°</div>
            </div>
          ))}
        </div>
      )}
      {note && <Note tone="warn" className="mt-3">{note}</Note>}
      <button className="mt-3 flex w-full items-center justify-between rounded-lg px-1 py-1 text-[12.5px] text-muted hover:text-text" onClick={() => setCalib(c => !c)} aria-expanded={calib}>
        <span className="flex items-center gap-2"><IconSettings size={14} />Calibración de servos</span>
        <span className={`transition-transform ${calib ? "rotate-90" : ""}`}>›</span>
      </button>
      {calib && (
        <div className="mt-2 flex flex-col gap-3 rounded-lg border border-line bg-bg/40 p-3 fade-in">
          <div>
            <div className="eyebrow mb-2">Invertir giro</div>
            <div className="flex flex-wrap gap-4">
              {JOINTS.map(([n, sym], i) => (
                <label key={sym} className="check text-[12.5px]"><input type="checkbox" checked={arm.signs[i] === -1} onChange={ev => e.setArmSign(i, ev.target.checked)} />{sym} <span className="text-dim">{n}</span></label>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-[12px] text-muted">Pinza abierta (°)<NumField value={arm.grip[0]} digits={0} onCommit={v => e.setArmGrip(0, v)} className="mt-1 h-8 w-full" min={0} max={180} /></label>
            <label className="text-[12px] text-muted">Pinza cerrada (°)<NumField value={arm.grip[1]} digits={0} onCommit={v => e.setArmGrip(1, v)} className="mt-1 h-8 w-full" min={0} max={180} /></label>
          </div>
          <div className="flex items-end gap-2">
            <label className="flex-1 text-[12px] text-muted">TRIM hombro B (µs, ±150)
              <input type="number" className="field num mt-1 h-8 w-full" min={-150} max={150} step={5} value={trimValue} onChange={ev => setTrim(ev.target.value === "" ? "" : Number(ev.target.value))} />
            </label>
            <button className="btn h-8" disabled={!connected} onClick={() => { e.armTrim(Number(trimValue)); setTrim(null); }}>Aplicar</button>
          </div>
        </div>
      )}
    </Card>
  );
}

function BaseCard() {
  const e = useEngine();
  const [open, setOpen] = useState(false);
  const f = e.frame, fb = e.cartFeedback?.() || {};
  const rows = fb.rows;
  const toRad = rpm => rpm * 2 * Math.PI / 60;
  const mat = m => m.map(r => r.map(v => v.toFixed(4).padStart(10)).join(" ")).join("\n");
  return (
    <Card title="Base Mecanum" icon={<IconMotor size={16} />} right={<button className="btn btn-sm btn-ghost" onClick={e.resetPose} title="Regresar el AGV simulado al origen"><IconRefresh size={13} />Origen</button>}>
      <div className="grid grid-cols-3 gap-2">
        <Stat label="X" value={fmt(e.pose[0], 0)} unit="mm" />
        <Stat label="Y" value={fmt(e.pose[1], 0)} unit="mm" />
        <Stat label="ψ" value={fmt(e.pose[2] * 180 / Math.PI, 1)} unit="°" />
        <Stat label="Vx" value={fmt(f?.body?.[0], 0)} unit="mm/s" tone="accent" />
        <Stat label="Vy" value={fmt(f?.body?.[1], 0)} unit="mm/s" tone="accent" />
        <Stat label="ω" value={fmt(f?.body?.[2], 2)} unit="rad/s" tone="accent" />
      </div>
      <table className="tbl mt-3">
        <thead><tr><th>Rueda</th><th>Consigna</th><th>Medida</th><th>CPR×4</th></tr></thead>
        <tbody>
          {WHEELS.map((w, i) => {
            const r = rows?.[w];
            return (
              <tr key={w}>
                <td className="text-text">{w}</td>
                <td>{fb.armed ? (r ? fmt(toRad(r.target)) : "—") : fmt(f?.wheel?.[i])}</td>
                <td className={r ? "text-amber" : "text-dim"}>{r ? fmt(toRad(r.rpm)) : "—"}</td>
                <td className="text-muted">{e.config.cpr?.[w] != null ? fmt(e.config.cpr[w], 0) : "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-2 text-[11.5px] text-dim">rad/s. Simulación: <span className="kbd">Espacio</span> + <span className="kbd">W</span><span className="kbd">A</span><span className="kbd">S</span><span className="kbd">D</span> avanza/lateral, <span className="kbd">Q</span><span className="kbd">E</span> gira.</p>
      <button className="mt-2 text-[12.5px] text-muted hover:text-text" onClick={() => setOpen(o => !o)} aria-expanded={open}>{open ? "▾" : "▸"} Matrices directa e inversa</button>
      {open && (
        <div className="mt-2 fade-in">
          <div className="eyebrow mb-1">Chasis → ruedas</div>
          <pre className="matrix">{mat(e.config.matrix)}</pre>
          <div className="eyebrow mb-1 mt-3">Ruedas → chasis (pseudoinversa)</div>
          <pre className="matrix">{mat(e.config.inverse)}</pre>
          <p className="mt-2 text-[11.5px] text-dim">Radio 24 mm · centros ±95 / ±90,9 mm (ASSY AGV.step) · patrón X supuesto.</p>
        </div>
      )}
    </Card>
  );
}
