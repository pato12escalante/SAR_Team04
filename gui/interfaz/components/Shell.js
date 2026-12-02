"use client";
import { useEffect, useRef, useState } from "react";
import { getEngine, TABS } from "@/lib/engine";
import { useEngine } from "@/lib/useEngine";
import { DEFAULT_SERVER, storedServer } from "@/lib/backend";
import { Note, Toaster } from "./ui";
import { IconArm, IconCamera, IconGamepad, IconMotor, IconRefresh, IconRoute, IconSettings, IconSigma, IconUsb, IconWheel, IconWifi, IconX } from "./icons";
import ViewManejar from "./ViewManejar";
import ViewOperacion from "./ViewOperacion";
import ViewTrayectorias from "./ViewTrayectorias";
import ViewCinematica from "./ViewCinematica";
import ViewVision from "./ViewVision";
import ViewMotores from "./ViewMotores";
import ViewControl from "./ViewControl";

const NAV = {
  manejar: ["Manejar", IconWheel, "Carrito a control remoto con Xbox o teclado"],
  operacion: ["Operación", IconArm, "Vista 3D, articulaciones y brazo físico"],
  trayectorias: ["Trayectorias", IconRoute, "Ruta de la base y traza del TCP"],
  cinematica: ["Cinemática", IconSigma, "IK, Denavit–Hartenberg y diagnóstico"],
  vision: ["Visión", IconCamera, "Webcam externa: conexión y calibración de cámara y ArUco"],
  motores: ["Motores V6", IconMotor, "Banco físico de la base Mecanum"],
  control: ["Control", IconGamepad, "Xbox y atajos de teclado"],
};
const VIEWS = { manejar: ViewManejar, trayectorias: ViewTrayectorias, cinematica: ViewCinematica, vision: ViewVision, motores: ViewMotores, control: ViewControl };

export default function Shell() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    getEngine().start().then(() => setReady(true));
  }, []);
  if (!ready) return <Boot />;
  return <App />;
}

function Boot() {
  return (
    <div className="grid h-full place-items-center bg-bg">
      <div className="flex flex-col items-center gap-4">
        <Logo size={52} />
        <div className="display text-lg tracking-wide">AGV SAR</div>
        <div className="flex items-center gap-2 text-[12.5px] text-muted"><span className="dot dot-ok pulse" />Buscando el servidor local…</div>
      </div>
    </div>
  );
}

function Logo({ size = 34 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      <rect x="1" y="1" width="38" height="38" rx="9" fill="#202226" stroke="#373a40" />
      <rect x="9" y="24" width="22" height="7" rx="2" fill="#c9cbce" />
      <circle cx="12" cy="32" r="3" fill="#82858b" /><circle cx="28" cy="32" r="3" fill="#82858b" />
      <path d="M16 24v-6l7-6 5 3" stroke="#8fb0d9" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <circle cx="16" cy="18" r="2.2" fill="#8fb0d9" /><circle cx="23" cy="12" r="2.2" fill="#8fb0d9" />
    </svg>
  );
}

function App() {
  const e = useEngine();
  const [server, setServer] = useState(false);
  const [menu, setMenu] = useState(false);
  const firstTab = useRef(null);
  const [title, Icon, desc] = NAV[e.tab];
  const View = VIEWS[e.tab];
  useEffect(() => { if (menu) firstTab.current?.focus({ preventScroll: true }); }, [menu]);
  const go = t => { e.setTab(t); setMenu(false); };
  return (
    <div className="h-full">
      <div className={`drawer-scrim ${menu ? "is-open" : ""}`} onClick={() => setMenu(false)} aria-hidden="true" />
      <aside id="menu" className={`drawer ${menu ? "is-open" : ""}`} aria-label="Menú" inert={!menu}>
        <div className="mb-6 flex items-center gap-3 px-2">
          <Logo />
          <div className="leading-tight"><div className="display text-[16px] font-semibold">AGV SAR</div><div className="text-[12px] text-dim">Consola de control</div></div>
        </div>
        <nav className="flex flex-col gap-1" role="tablist" aria-label="Paneles" aria-orientation="vertical">
          {TABS.map((t, i) => {
            const [l, Ic] = NAV[t];
            return (
              <button key={t} ref={i === 0 ? firstTab : undefined} role="tab" aria-selected={e.tab === t} className="tab drawer-item" style={{ "--i": i }} onClick={() => go(t)}>
                <Ic size={18} /><span className="flex-1 text-left">{l}</span><span className="kbd">{i + 1}</span>
              </button>
            );
          })}
        </nav>
        <div className="drawer-item mt-auto flex flex-col gap-2" style={{ "--i": TABS.length }}>
          <button onClick={() => { setMenu(false); setServer(true); }} className="rounded-xl border border-line bg-panel p-3 text-left transition hover:border-line-2">
            <div className="flex items-center justify-between"><span className="text-[12px] text-dim">Servidor</span><IconSettings size={13} className="text-dim" /></div>
            <div className="mt-1.5 flex items-center gap-2 text-[13px] font-medium">
              <span className={`dot ${e.live ? "dot-ok" : "dot-warn"}`} />{e.live ? "Local conectado" : "Modo demo"}
            </div>
            <div className="num mt-0.5 truncate text-[11px] text-dim">{e.live ? (e.client.base || location.host) : "simulación en el navegador"}</div>
          </button>
        </div>
      </aside>

      <div className={`page ${menu ? "is-pushed" : ""}`}>
        <TopBar title={title} Icon={Icon} desc={desc} openServer={() => setServer(true)} menu={menu} toggleMenu={() => setMenu(m => !m)} />
        <main className="px-3 pb-6 pt-3 sm:px-5">
          <div hidden={e.tab !== "operacion"}><ViewOperacion /></div>
          {View && <div key={e.tab} className="fade-in"><View /></div>}
        </main>
      </div>
      <Toaster />
      {server && <ServerDialog close={() => setServer(false)} />}
    </div>
  );
}

function TopBar({ title, desc, openServer, menu, toggleMenu }) {
  const e = useEngine();
  const connected = e.connected;
  const wifi = e.port.startsWith("socket://");
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-bg/85 backdrop-blur-md">
      <div className="flex min-h-[68px] flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2.5 sm:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <button className={`burger ${menu ? "is-open" : ""}`} onClick={toggleMenu} aria-expanded={menu} aria-controls="menu" aria-label={menu ? "Cerrar menú" : "Abrir menú"}>
            <span /><span /><span />
          </button>
          <div className="min-w-0 leading-tight">
            <h1 className="display truncate text-[18px] font-semibold">{title}</h1>
            <p className="hidden truncate text-[12px] text-dim sm:block">{desc}</p>
          </div>
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          <button className="chip" onClick={openServer}><span className={`dot ${e.live ? "dot-ok" : "dot-warn"}`} />{e.live ? "Local" : "Demo"}</button>
          <div className="flex items-center gap-1.5 rounded-xl border border-line bg-panel p-1">
            <span className="hidden pl-2 text-muted sm:inline">{wifi ? <IconWifi size={15} /> : <IconUsb size={15} />}</span>
            <select className="field h-8 max-w-[190px] border-transparent bg-transparent text-[12.5px]" value={e.port} disabled={connected || !e.live}
              onChange={ev => e.setPort(ev.target.value)} aria-label="Puerto del ESP32" title={e.portHint}>
              {e.ports.length ? e.ports.map(p => <option key={p} value={p}>{e.portLabels[p] || p}</option>) : <option value="">{e.live ? "Sin puertos" : "Sin servidor"}</option>}
            </select>
            <button className="btn btn-sm" onClick={e.loadPorts} disabled={connected || !e.live || e.portsBusy} title="Vuelve a buscar los puertos USB (conecta el ESP32 y pulsa)"><IconRefresh size={14} className={e.portsBusy ? "animate-spin" : ""} />{e.portsBusy ? "Buscando…" : "Actualizar puertos"}</button>
            <button className={`btn btn-sm ${connected ? "btn-on" : "btn-primary"}`} onClick={e.toggleConnection} disabled={!e.live}>
              {connected ? <><span className="dot dot-ok" />ESP32 · Desconectar</> : "Conectar ESP32"}
            </button>
          </div>
          <EstopChip />
          <span className="chip hidden md:inline-flex" title={e.pad.status}><IconGamepad size={14} />{e.pad.connected ? (e.gamepadMode === "ARM" ? "Brazo" : "Base") : "Sin Xbox"}</span>
          <button className="estop flex h-11 items-center gap-2 rounded-xl px-5 text-[13px]" onClick={e.stopAll} title="Paro: detiene la base y congela el brazo (tecla Esc)">
            <span className="h-3 w-3 rounded-sm bg-white" />PARO<span className="kbd hidden !border-white/30 !bg-transparent !text-white/80 sm:inline-grid">Esc</span>
          </button>
        </div>
      </div>
      <EstopBanner />
    </header>
  );
}

/** Estado del paro físico del AGV (GPIO34), visible en todas las pestañas. */
function estopState(e) {
  const rc = e.frame?.rc;
  if (!rc) return null;
  if (!rc.fresh) return { tone: "unknown", label: "Paro: sin datos" };
  if (rc.estop) return { tone: "bad", label: "Paro presionado" };
  if (rc.fault) return { tone: "fault", label: "Fallo activo" };
  return { tone: "ok", label: "Paro suelto" };
}

function EstopChip() {
  const e = useEngine();
  const s = estopState(e);
  if (!s) return null;
  const dot = { ok: "dot-ok", bad: "dot-bad", fault: "dot-bad", unknown: "dot-warn" }[s.tone];
  return <span className={`chip ${s.tone === "bad" || s.tone === "fault" ? "border-red/60 text-[#ffd3d8]" : ""}`} title="Paro de emergencia físico del AGV"><span className={`dot ${dot}`} />{s.label}</span>;
}

function EstopBanner() {
  const e = useEngine();
  const s = estopState(e);
  if (!s || (s.tone !== "bad" && s.tone !== "fault")) return null;
  const rc = e.frame.rc;
  return (
    <div role="alert" className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-red/50 bg-red/15 px-3 py-2.5 sm:px-5">
      <span className="h-3 w-3 shrink-0 rounded-sm bg-red" />
      <div className="min-w-0 flex-1 leading-tight">
        <div className="text-[14px] font-semibold text-[#ffd3d8]">{s.tone === "bad" ? "PARO DE EMERGENCIA ACTIVADO" : "Fallo: " + rc.fault}</div>
        <div className="text-[12px] text-[#ffc9cf]/80">{s.tone === "bad" ? "La base está detenida y el brazo congelado. Suelta el botón de paro del AGV y luego pulsa Reset." : "El AGV no se moverá hasta pulsar Reset. Revisa la causa antes."}</div>
      </div>
      <button className="btn btn-sm" onClick={e.rcReset} disabled={s.tone === "bad"} title={s.tone === "bad" ? "Primero suelta el paro físico" : "Borra el fallo"}>Reset</button>
    </div>
  );
}

function ServerDialog({ close }) {
  const e = useEngine();
  const [url, setUrl] = useState(storedServer() || (e.live ? e.client.base : "") || DEFAULT_SERVER);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const k = ev => ev.key === "Escape" && close();
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [close]);
  const hosted = typeof location !== "undefined" && location.protocol === "https:";
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-sm" onClick={close}>
      <div role="dialog" aria-modal="true" aria-label="Servidor local" className="card toast-in w-full max-w-lg p-5" onClick={ev => ev.stopPropagation()}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="display text-[18px] font-semibold">Servidor local</h2>
            <p className="mt-1 text-[13px] text-muted">La interfaz habla con <span className="num text-text">consola.py</span>, que abre el puerto USB/WiFi del ESP32. Sin él, todo funciona en modo demo (simulación en el navegador).</p>
          </div>
          <button className="btn btn-ghost btn-icon" onClick={close} aria-label="Cerrar"><IconX size={16} /></button>
        </div>
        <div className="mt-4 flex items-center gap-2 rounded-xl border border-line bg-bg/60 p-3 text-[13px]">
          <span className={`dot ${e.live ? "dot-ok" : "dot-warn"}`} />
          {e.live ? <>Conectado a <span className="num">{e.client.base || location.origin}</span></> : "Modo demo · se reintenta cada 6 s"}
        </div>
        <label className="mt-4 block text-[12px] text-muted">Dirección del servidor
          <div className="mt-1 flex gap-2">
            <input className="field num flex-1" value={url} onChange={ev => setUrl(ev.target.value)} placeholder={DEFAULT_SERVER} />
            <button className="btn btn-primary" disabled={busy} onClick={async () => { setBusy(true); await e.setServer(url); setBusy(false); }}>{busy ? "Probando…" : "Conectar"}</button>
          </div>
        </label>
        <div className="mt-4">
          <p className="mb-2 text-[12.5px] text-muted">Para arrancarlo</p>
          <pre className="matrix text-[12px] text-text">{`cd consola\npython consola.py${hosted ? ` --origen ${location.origin}` : ""}`}</pre>
        </div>
        {hosted && <Note className="mt-3">Desde el hosting, el navegador pedirá permiso para acceder a la red local (127.0.0.1): acéptalo. Usa Chrome o Edge. Conectado a la red CartPI-AGV no tendrás internet: ahí abre directamente <span className="num">http://127.0.0.1:8765</span>, que sirve esta misma interfaz.</Note>}
      </div>
    </div>
  );
}
