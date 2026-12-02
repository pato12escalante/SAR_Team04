"use client";
import { useEffect, useState } from "react";
import { useEngine } from "@/lib/useEngine";
import { IconAlert, IconCheck, IconInfo, IconX } from "./icons";

export const fmt = (x, n = 2) => (Number.isFinite(x) ? Number(x).toFixed(n) : "—");

export function Card({ title, icon, right, children, className = "", bodyClass = "" }) {
  return (
    <section className={`card fade-in ${className}`}>
      {(title || right) && (
        <div className="card-head">
          <h2 className="card-title flex items-center gap-2">{icon && <span className="text-dim">{icon}</span>}{title}</h2>
          {right && <div className="flex items-center gap-2">{right}</div>}
        </div>
      )}
      <div className={`card-body ${bodyClass}`}>{children}</div>
    </section>
  );
}

/** Campo numérico que no se sobrescribe mientras se escribe; aplica con Enter o al salir. */
export function NumField({ value, onCommit, digits = 1, className = "", ...rest }) {
  const [text, setText] = useState(null);
  const shown = text ?? (Number.isFinite(value) ? Number(value).toFixed(digits) : "");
  return (
    <input
      type="number"
      step="any"
      className={`field num ${className}`}
      value={shown}
      onFocus={ev => setText(ev.target.value)}
      onChange={ev => setText(ev.target.value)}
      onBlur={() => { if (text !== null && text !== "" && Number.isFinite(Number(text))) onCommit(Number(text)); setText(null); }}
      onKeyDown={ev => { if (ev.key === "Enter") ev.currentTarget.blur(); }}
      {...rest}
    />
  );
}

export function Stat({ label, value, unit, tone = "text" }) {
  const color = { text: "text-text", accent: "text-accent", amber: "text-amber", red: "text-red", muted: "text-muted" }[tone];
  return (
    <div className="min-w-0 rounded-lg border border-line bg-bg/60 px-3 py-2">
      <div className="eyebrow truncate">{label}</div>
      <div className={`num mt-0.5 truncate text-[15px] ${color}`}>{value}{unit && <span className="ml-1 text-[11px] text-dim">{unit}</span>}</div>
    </div>
  );
}

export function Note({ tone = "info", children, className = "" }) {
  const map = {
    info: ["text-muted border-line bg-bg/50", <IconInfo key="i" size={15} className="mt-px shrink-0 text-blue" />],
    warn: ["text-[#ffd9a8] border-amber/30 bg-amber/5", <IconAlert key="w" size={15} className="mt-px shrink-0 text-amber" />],
    bad: ["text-[#ffc9cf] border-red/35 bg-red/5", <IconAlert key="b" size={15} className="mt-px shrink-0 text-red" />],
    ok: ["text-[#c6f8e6] border-accent/30 bg-accent/5", <IconCheck key="o" size={15} className="mt-px shrink-0 text-accent" />],
  }[tone];
  return <div className={`flex gap-2 rounded-lg border px-3 py-2 text-[12.5px] leading-relaxed ${map[0]} ${className}`}>{map[1]}<div className="min-w-0">{children}</div></div>;
}

export function Toaster() {
  const e = useEngine();
  const t = e.toast;
  useEffect(() => {
    if (!t) return;
    const id = setInterval(() => { if (performance.now() - e.toast?.at > (t.kind === "error" ? 7000 : 4000)) e.say(""); }, 500);
    return () => clearInterval(id);
  }, [t, e]);
  if (!t) return null;
  const tone = { error: "border-red/40 text-[#ffd2d7]", warn: "border-amber/40 text-[#ffe0b5]", ok: "border-accent/40 text-[#c9fbe8]" }[t.kind] || "border-line-2";
  const Icon = t.kind === "ok" ? IconCheck : IconAlert;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-20 z-50 flex justify-center px-4 lg:bottom-6">
      <div key={t.id} role="status" className={`toast-in pointer-events-auto flex max-w-xl items-start gap-3 rounded-xl border bg-panel-2/95 px-4 py-3 shadow-2xl shadow-black/50 backdrop-blur ${tone}`}>
        <Icon size={17} className="mt-px shrink-0" />
        <p className="text-[13px] leading-relaxed">{t.text}</p>
        <button className="-mr-1 shrink-0 text-muted hover:text-text" onClick={() => e.say("")} aria-label="Cerrar aviso"><IconX size={15} /></button>
      </div>
    </div>
  );
}

export function Progress({ value, tone = "accent" }) {
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-line">
      <div className={`h-full rounded-full ${tone === "amber" ? "bg-amber" : "bg-accent"} transition-[width] duration-100`} style={{ width: `${Math.round(value * 100)}%` }} />
    </div>
  );
}

/** Lienzo 2D nítido en pantallas HiDPI; draw(ctx, w, h) se llama en cada cuadro mientras esté visible. */
export function useCanvas(ref, draw, deps = []) {
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const c = ref.current;
      if (!c || !c.clientWidth) return;
      const dpr = Math.min(devicePixelRatio, 2), w = c.clientWidth, h = c.clientHeight;
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
      const ctx = c.getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      draw(ctx, w, h);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
