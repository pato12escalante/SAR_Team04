"use client";
import { useEffect, useRef, useState } from "react";
import { getEngine, WHEELS } from "@/lib/engine";
import { useEngine } from "@/lib/useEngine";
import { Card, Note, fmt, useCanvas } from "./ui";
import { IconAlert, IconDownload, IconMotor, IconStop, IconRefresh, IconInfo } from "./icons";

const PAD = [["nw", "↖"], ["forward", "↑"], ["ne", "↗"], ["left", "←"], null, ["right", "→"], ["sw", "↙"], ["back", "↓"], ["se", "↘"], ["ccw", "↺"], "gap", ["cw", "↻"]];
const LABEL = { forward: "adelante", back: "atrás", left: "izquierda", right: "derecha", cw: "giro horario", ccw: "giro antihorario", ne: "diagonal ↗", nw: "diagonal ↖", se: "diagonal ↘", sw: "diagonal ↙" };

export default function ViewMotores() {
  const e = useEngine();
  const c = e.cart, s = c.state;
  const [confirm, setConfirm] = useState(false);
  const idle = s?.idle, safe = c.safe;
  const sg = s?.signs || [], tested = s?.open_test, one = sg.length === 1 ? sg[0] : null;
  const signText = !tested ? "" : sg.length === 0 ? `${tested}: sin signo medido (¿giró la rueda?). Repite Open-loop.` : sg.length > 1 ? `${tested}: signo inestable (+ y −). Repite Open-loop.` : `${tested}: signo medido ${one > 0 ? "+1" : "−1"} → pulsa Verify ${one > 0 ? "+1" : "−1"} cuando se detenga.`;
  const status = !s ? ["Sin datos", "dot"] : s.fault ? ["FAULT", "dot-bad pulse"] : s.ready ? ["READY", "dot-ok"] : s.connected ? ["Esperando V6", "dot-warn pulse"] : ["Desconectado", "dot"];
  const dirEnabled = (s?.armed && idle && safe) || Boolean(c.held);
  return (
    <div className="flex flex-col gap-4">
      <div className={`card flex flex-wrap items-center gap-4 p-4 ${safe ? "border-accent/30" : "border-amber/40"}`}>
        <div className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ${safe ? "bg-accent/10 text-accent" : "bg-amber/10 text-amber"}`}><IconAlert size={20} /></div>
        <div className="min-w-[220px] flex-1">
          <div className="display text-[15px] font-semibold">Solo banco elevado</div>
          <p className="text-[12.5px] text-muted">Ruedas en el aire y desconexión física de potencia al alcance. Cualquier STOP, fallo, pérdida de foco o cambio de pestaña deshabilita el banco.</p>
        </div>
        <label className="check rounded-xl border border-line-2 bg-bg px-4 py-3 text-[13px] font-medium">
          <input type="checkbox" checked={safe} onChange={ev => e.setCartSafe(ev.target.checked)} />Ruedas elevadas · desconexión accesible
        </label>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <Card title="Banco físico V6" icon={<IconMotor size={16} />} right={
          <span className="chip"><span className={`dot ${status[1]}`} />{status[0]}{s && <span className="text-dim">· modo {s.mode} · {s.armed ? "habilitado" : "deshabilitado"}{s.active ? " · latido" : ""}</span>}</span>}>
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-primary" disabled={!s || s.armed || !idle || !s.verified || !safe} onClick={() => e.cartAction("arm")}>Habilitar banco</button>
            <button className="btn btn-danger" onClick={e.cartHalt}><IconStop size={13} />STOP / deshabilitar</button>
            <button className="btn" onClick={() => e.cartAction("status")} disabled={!s?.connected}><IconRefresh size={13} />STATUS</button>
            <button className="btn" disabled={!s?.fault} onClick={() => setConfirm(true)}>Reset fault</button>
            {e.live && <a className="btn btn-ghost" href={e.client.url("/cart.csv")} download="CartPI_V6_telemetry.csv"><IconDownload size={14} />CSV</a>}
          </div>
          {confirm && (
            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-amber/40 bg-amber/5 p-3 fade-in">
              <span className="flex-1 text-[12.5px] text-[#ffd9a8]">¿Motores físicamente detenidos y causa del fallo investigada?</span>
              <button className="btn btn-sm" onClick={() => setConfirm(false)}>Cancelar</button>
              <button className="btn btn-sm btn-danger" onClick={() => { setConfirm(false); e.cartReset(); }}>Sí, resetear</button>
            </div>
          )}
          {c.notice && <Note tone="warn" className="mt-3">{c.notice}</Note>}
          <div className="mt-3 overflow-x-auto">
            <table className="tbl min-w-[560px]">
              <thead><tr><th>Rueda</th><th>Objetivo</th><th>Rampa</th><th>RPM real</th><th>RPM raw</th><th>PWM %</th><th>Inv.</th><th>Verif.</th></tr></thead>
              <tbody>
                {WHEELS.map(w => {
                  const r = s?.rows?.[w];
                  return r ? (
                    <tr key={w}><td className="text-text">{w}</td>{["target", "ramp", "rpm", "raw", "pwm"].map(k => <td key={k} className={k === "rpm" ? "text-amber" : ""}>{fmt(r[k])}</td>)}<td>{r.invalid}</td><td className={r.verified ? "text-accent" : "text-dim"}>{r.verified ? "Sí" : "No"}</td></tr>
                  ) : <tr key={w}><td className="text-text">{w}</td><td colSpan={7} className="text-dim">sin datos recientes</td></tr>;
                })}
              </tbody>
            </table>
          </div>
          <div className="mt-4 rounded-xl border border-line bg-bg/40 p-3">
            <div className="eyebrow mb-2">Prueba individual y verificación de signo</div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="seg" role="group" aria-label="Rueda">
                {WHEELS.map(w => <button key={w} aria-pressed={c.wheel === w} onClick={() => e.setCartWheel(w)}>{w}</button>)}
              </div>
              <button className="btn" disabled={!idle || !safe} onClick={() => e.cartAction("open", { wheel: c.wheel })}>Open-loop +40%</button>
              <button className="btn" disabled={!idle || !safe || one !== 1} onClick={() => e.cartAction("verify", { wheel: c.wheel, sign: 1 })}>Verify +1</button>
              <button className="btn" disabled={!idle || !safe || one !== -1} onClick={() => e.cartAction("verify", { wheel: c.wheel, sign: -1 })}>Verify −1</button>
            </div>
            {signText && <p className="mt-2 text-[12.5px] text-accent">{signText}</p>}
            <p className="mt-2 text-[12px] text-dim">Observa giro libre y signo raw durante la prueba; espera reposo antes de verificar.</p>
          </div>
        </Card>

        <div className="flex flex-col gap-4">
          <Card title="Direcciones" right={
            <label className="flex items-center gap-2 text-[12px] text-muted">RPM
              <input className="field num h-8 w-16" type="number" min={25} max={35} step={1} value={c.speed} onChange={ev => e.setCartSpeed(ev.target.value)} />
            </label>}>
            <div className="grid gap-4 sm:grid-cols-[auto_minmax(0,1fr)] xl:grid-cols-1 2xl:grid-cols-[auto_minmax(0,1fr)] sm:items-center">
              <div className="mx-auto grid w-[228px] grid-cols-3 gap-2">
                {PAD.map((p, i) => {
                  if (p === null) return <button key={i} className="btn btn-danger h-16 text-[12px] font-bold" onClick={e.cartHalt} aria-label="STOP">STOP</button>;
                  if (p === "gap") return <span key={i} />;
                  const [dir, glyph] = p, held = c.held === dir;
                  return (
                    <button key={dir} disabled={!dirEnabled} aria-label={LABEL[dir]} title={LABEL[dir]}
                      className={`btn h-16 touch-none text-[24px] ${held ? "btn-primary" : ""}`}
                      onPointerDown={ev => { if (ev.button !== 0) return; ev.preventDefault(); ev.currentTarget.setPointerCapture(ev.pointerId); e.cartStart(dir, "pointer"); }}
                      onPointerUp={e.cartPointerUp} onPointerCancel={e.cartPointerCancel} onLostPointerCapture={e.cartPointerCancel}>{glyph}</button>
                  );
                })}
              </div>
              <div className="text-[12.5px] leading-relaxed text-muted">
                <p><b className="text-text">Mantén pulsada</b> una flecha: suelta para STOP. Espera reposo y 1,5 s antes de otra pulsación.</p>
                <p className="mt-2">Xbox: modo <b className="text-text">Base</b>, LB + joystick, o RT/LT para girar. Cambiar de dirección detiene; suelta LB y vuelve a pulsarlo tras reposo.</p>
                <p className="num mt-2 text-[11.5px] text-dim">{e.pad.connected ? `Xbox · ${e.gamepadMode === "CART" ? "Base" : "Brazo"} · ${e.pad.direction || "neutral"}` : "Xbox sin detectar"}</p>
              </div>
            </div>
          </Card>
          <Card title="Vista en vivo · encoders" right={<span className="eyebrow">no es odometría</span>}>
            <WheelView />
          </Card>
          <Card title="Registro" right={<IconInfo size={14} className="text-dim" />}>
            <Log lines={s?.events || []} />
          </Card>
        </div>
      </div>
    </div>
  );
}

function Log({ lines }) {
  const ref = useRef(null);
  const text = lines.join("\n");
  useEffect(() => { const el = ref.current; if (el) el.scrollTop = el.scrollHeight; }, [text]);
  return <pre ref={ref} className="matrix h-56 text-[11.5px] text-muted [overflow-anchor:none]">{text || "—"}</pre>;
}

const ARROWS = { forward: "↑", back: "↓", left: "←", right: "→", cw: "↻", ccw: "↺", ne: "↗", nw: "↖", se: "↘", sw: "↙" };
function WheelView() {
  const ref = useRef(null);
  const phases = useRef([0, 0, 0, 0]);
  const last = useRef(0);
  useCanvas(ref, (ctx, w, h) => {
    const en = getEngine(), c = en.cart, s = c.state, now = performance.now();
    const dt = Math.min(0.05, (now - (last.current || now)) / 1000);
    last.current = now;
    const fresh = s?.ready && !s.fault && now - c.lastData < 450;
    const cx = w / 2, bw = Math.min(150, w * 0.3), bh = h - 50;
    ctx.fillStyle = "#202226"; ctx.strokeStyle = "#3b3e44"; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.roundRect(cx - bw / 2, 30, bw, bh, 10); ctx.fill(); ctx.stroke();
    ctx.font = "600 11px Consolas, ui-monospace, monospace"; ctx.textAlign = "center"; ctx.fillStyle = "#a3a5a9";
    ctx.fillText("▲ FRENTE", cx, 20);
    ctx.font = "44px system-ui"; ctx.fillText(fresh && c.held ? ARROWS[c.held] : "–", cx, 30 + bh / 2 + 8);
    ctx.font = "11px Consolas, ui-monospace, monospace"; ctx.fillStyle = "#a3a5a9";
    ctx.fillText(fresh && c.held ? "consigna: " + c.held : "sin consigna", cx, 30 + bh / 2 + 32);
    WHEELS.forEach((name, i) => {
      const r = fresh ? s.rows[name] : null, rpm = r?.rpm ?? 0;
      const right = i % 2 === 1, x = right ? cx + bw / 2 + 4 : cx - bw / 2 - 52, y = i < 2 ? 36 : 30 + bh - 72;
      phases.current[i] = (phases.current[i] + rpm * dt * 1.8) % 20;
      ctx.fillStyle = !r ? "#2c2e33" : Math.abs(rpm) < 0.5 ? "#36393f" : rpm > 0 ? "#4f6e94" : "#94693a";
      ctx.beginPath(); ctx.roundRect(x, y, 48, 66, 8); ctx.fill();
      ctx.save(); ctx.clip(); ctx.strokeStyle = "#ffffff4d"; ctx.lineWidth = 3.5;
      for (let k = -3; k < 6; k++) { const off = k * 20 + phases.current[i]; ctx.beginPath(); ctx.moveTo(x + 2, y + off); ctx.lineTo(x + 46, y + off + (i === 0 || i === 3 ? 22 : -22)); ctx.stroke(); }
      ctx.restore();
      ctx.fillStyle = "#e8e8e6"; ctx.font = "600 12px Consolas, ui-monospace, monospace";
      const tx = right ? x + 48 + 34 : x - 34;
      ctx.fillText(name, tx, y + 26);
      ctx.font = "11px Consolas, ui-monospace, monospace"; ctx.fillStyle = r ? "#e2a65c" : "#82858b";
      ctx.fillText(r ? fmt(rpm, 1) + " rpm" : "—", tx, y + 44);
    });
  }, []);
  return <div className="canvas-frame h-64"><canvas ref={ref} className="absolute inset-0 h-full w-full" aria-label="Ruedas animadas con las RPM medidas" /></div>;
}
