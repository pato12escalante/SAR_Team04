"use client";
import { useEffect, useRef } from "react";
import { getEngine } from "@/lib/engine";
import { useEngine } from "@/lib/useEngine";
import { Card, NumField, Note, Stat, fmt } from "./ui";
import MountPicker from "./MountPicker";
import { IconCamera, IconCrosshair, IconDownload, IconPlay, IconRefresh, IconScan, IconStop, IconTarget, IconTrash } from "./icons";

const xyz = v => (v ? v.map(x => fmt(x, 0)).join(", ") : "—");

export default function ViewVision() {
  const e = useEngine();
  const v = e.vision;
  useEffect(() => { getEngine().visionRefresh(); }, []);
  if (!e.live) {
    return (
      <div className="mx-auto max-w-xl pt-10">
        <Note tone="warn">La visión corre en Python con OpenCV: abre la consola con <span className="num">python consola.py</span> en esta computadora. La webcam se conecta por USB a la laptop, no al robot.</Note>
      </div>
    );
  }
  if (!v.config) return <p className="pt-10 text-center text-[13px] text-muted">Cargando la configuración de visión…</p>;
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
      <div className="flex min-w-0 flex-col gap-4">
        <VisionVideo modeSwitch />
        <Readout />
      </div>
      <div className="flex flex-col gap-4">
        <CameraCard />
        <LensCard />
        <MarkersCard />
        <RobotMountCard />
        <ArenaCard />
      </div>
    </div>
  );
}

/** Video de la webcam con las detecciones dibujadas. Se usa aquí y en Operación. */
export function VisionVideo({ modeSwitch = false, className = "" }) {
  const e = useEngine();
  const v = e.vision;
  const img = useRef(null);
  useEffect(() => getEngine().onVisionFrame(url => {
    if (img.current) { if (url) img.current.src = url; else img.current.removeAttribute("src"); }
  }), []);
  const lens = v.mode === "lente";
  return (
    <div className={`canvas-frame grid aspect-[4/3] place-items-center ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img ref={img} alt="Webcam con detección ArUco" className={`absolute inset-0 h-full w-full object-contain [&:not([src])]:hidden ${v.running ? "" : "opacity-0"}`} />
      {!v.running && (
        <div className="flex max-w-sm flex-col items-center gap-3 px-6 text-center">
          <div className="grid h-14 w-14 place-items-center rounded-2xl border border-line-2 bg-panel text-muted"><IconCamera size={26} /></div>
          <p className="text-[13px] text-muted">{v.status}</p>
          <button className="btn btn-primary" onClick={e.visionStart} disabled={v.busy || !e.live}><IconPlay size={14} />Abrir webcam</button>
        </div>
      )}
      {v.running && (
        <>
          <div className="absolute left-3 top-3 flex max-w-[calc(100%-180px)] items-center gap-2 rounded-full border border-line bg-bg/75 px-3 py-1 text-[11.5px] backdrop-blur">
            <span className="dot dot-bad shrink-0" /><span className="truncate">{v.status}</span>
          </div>
          <div className="absolute right-3 top-3 flex items-center gap-2">
            <span className="chip num bg-bg/75 backdrop-blur">{fmt(v.fps, 0)} fps</span>
            {modeSwitch && (
              <div className="seg bg-bg/75 backdrop-blur" role="group" aria-label="Modo">
                <button aria-pressed={!lens} onClick={() => e.visionMode("aruco")}>ArUco</button>
                <button aria-pressed={lens} onClick={() => e.visionMode("lente")}>Tablero</button>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function Readout() {
  const e = useEngine();
  const d = e.vision.data;
  const victim = d?.victim, robot = d?.robot;
  const reach = victim?.reach;
  return (
    <Card title="Coordenadas" icon={<IconCrosshair size={16} />} right={<span className="eyebrow">mm · grados</span>}>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Stat label="Pieza · cámara [Xc, Yc, Zc]" value={xyz(victim?.cam)} />
        <Stat label="Pieza · base del brazo [Xb, Yb, Zb]" value={xyz(victim?.base)} tone={victim?.base ? "accent" : "text"} />
        <Stat label="Punto de agarre (base)" value={xyz(victim?.grasp)} tone={victim?.grasp ? "accent" : "text"} />
        <Stat label="Alcance desde la cintura" value={fmt(reach, 0)} unit="mm" tone={reach == null ? "text" : reach >= 160 && reach <= 240 ? "accent" : "amber"} />
        <Stat label="Robot en la arena [x, y, θ]" value={xyz(robot?.arena)} />
        <Stat label="Pieza en la arena [x, y, z]" value={xyz(victim?.arena)} />
        <Stat label="Confianza (últ. 15 cuadros)" value={victim ? `${Math.round(victim.conf * 100)} %` : "—"} />
        <Stat label="Método" value={victim?.via === "arena" ? "plano de la arena" : victim?.via === "directo" ? "solvePnP directo" : "—"} tone={victim?.via === "directo" ? "amber" : "text"} />
        <Stat label="IDs a la vista" value={d?.seen?.length ? d.seen.join(", ") : "—"} />
      </div>
    </Card>
  );
}

function CameraCard() {
  const e = useEngine();
  const v = e.vision, c = v.config, scan = v.scan;
  const res = `${c.width}x${c.height}`;
  const cams = scan?.cams || [];
  const known = cams.some(k => k.index === c.camera);
  return (
    <Card title="1 · Webcam" icon={<IconCamera size={16} />}
      right={<button className="btn btn-sm" onClick={e.visionScan} disabled={scan?.busy || v.busy}><IconRefresh size={13} className={scan?.busy ? "animate-spin" : ""} />{scan?.busy ? "Buscando…" : "Buscar webcams"}</button>}>
      {cams.length > 0 ? (
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Webcam">
          {cams.map(k => {
            const on = k.index === c.camera;
            return (
              <button key={k.index} role="radio" aria-checked={on} onClick={() => e.visionPick(k.index)} disabled={v.busy}
                className={`overflow-hidden rounded-lg border text-left transition ${on ? "border-accent ring-1 ring-accent/40" : "border-line hover:border-line-2"}`}>
                <div className="grid aspect-[4/3] place-items-center bg-bg">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {k.thumb ? <img src={k.thumb} alt={`Vista de la webcam ${k.index}`} className="h-full w-full object-cover" /> : <IconCamera size={20} className="text-dim" />}
                </div>
                <div className="flex items-center justify-between gap-1 px-2 py-1.5 text-[12px]">
                  <span className={on ? "text-text" : "text-muted"}>Webcam {k.index}{k.in_use ? " · abierta" : ""}</span>
                  {k.size && <span className="num text-[11px] text-dim">{k.size.join("×")}</span>}
                </div>
              </button>
            );
          })}
        </div>
      ) : (
        <p className="text-[12.5px] text-muted">{scan?.busy ? "Revisando las cámaras conectadas (unos segundos)…" : "Conecta la webcam externa por USB y pulsa Buscar webcams. Verás una miniatura de cada una para elegir la de afuera."}</p>
      )}
      {scan?.names?.length > 0 && <p className="mt-2 text-[11.5px] text-dim">Windows ve: {scan.names.join(" · ")}</p>}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <label className="text-[12px] text-muted">Seleccionada
          <select className="field mt-1 w-full" value={c.camera} onChange={ev => e.visionPick(Number(ev.target.value))} disabled={v.busy}>
            {[...new Set([...cams.map(k => k.index), c.camera])].sort((x, y) => x - y).map(n => <option key={n} value={n}>Webcam {n}{!known && n === c.camera && cams.length ? " (no encontrada)" : ""}</option>)}
          </select>
        </label>
        <label className="text-[12px] text-muted">Resolución
          <select className="field mt-1 w-full" value={res} onChange={ev => { const [w, h] = ev.target.value.split("x").map(Number); e.visionCall("config", { config: { width: w, height: h } }); }}>
            {(v.info?.resolutions || []).map(([w, h]) => <option key={w} value={`${w}x${h}`}>{w} × {h}</option>)}
          </select>
        </label>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button className="btn btn-primary" onClick={e.visionStart} disabled={v.busy || scan?.busy}><IconPlay size={14} />{v.running ? "Reabrir" : "Abrir"}</button>
        <button className="btn" onClick={e.visionStop} disabled={v.busy || !v.running}><IconStop size={13} />Cerrar</button>
      </div>
      <p className="mt-3 text-[12px] leading-relaxed text-dim">Ponla fija en un tripié o mástil, viendo la arena desde arriba. Si se mueve, hay que volver a fijar la arena.</p>
    </Card>
  );
}

function LensCard() {
  const e = useEngine();
  const v = e.vision, b = v.config.board, lens = v.lens;
  const min = v.info?.minViews || 8;
  const inLens = v.mode === "lente";
  return (
    <Card title="2 · Calibrar la lente" icon={<IconScan size={16} />} right={lens ? <span className="chip"><span className="dot dot-ok" />{lens.size.join("×")}</span> : <span className="chip text-amber"><span className="dot dot-warn" />pendiente</span>}>
      {lens
        ? <p className="text-[12.5px] text-muted">Calibrada {lens.date?.replace("T", " ") || ""} · error RMS <span className="num text-text">{lens.rms ?? "—"} px</span> con {lens.views ?? "?"} vistas · f = <span className="num">{lens.fx}</span> px.</p>
        : <p className="text-[12.5px] text-muted">Sin la lente calibrada no hay coordenadas en mm. Se hace una sola vez por webcam y resolución.</p>}
      <div className="mt-3 grid grid-cols-3 gap-2">
        <label className="text-[12px] text-muted">Cuadros ↔<NumField value={b.cols + 1} digits={0} onCommit={x => e.visionSet("board", "cols", Math.round(x) - 1)} className="mt-1 h-9 w-full" /></label>
        <label className="text-[12px] text-muted">Cuadros ↕<NumField value={b.rows + 1} digits={0} onCommit={x => e.visionSet("board", "rows", Math.round(x) - 1)} className="mt-1 h-9 w-full" /></label>
        <label className="text-[12px] text-muted">Cuadro mm<NumField value={b.square} onCommit={x => e.visionSet("board", "square", x)} className="mt-1 h-9 w-full" /></label>
      </div>
      <a className="btn btn-ghost btn-sm mt-2" href={e.client.url("/vision/tablero.png")} target="_blank" rel="noreferrer"><IconDownload size={13} />Tablero para imprimir</a>
      {!inLens
        ? <button className="btn mt-3 w-full" onClick={() => e.visionMode("lente")} disabled={!v.running}>Empezar calibración (modo Tablero)</button>
        : (
          <div className="mt-3 flex flex-col gap-2">
            <div className="grid grid-cols-[1fr_auto] gap-2">
              <button className="btn btn-primary" onClick={e.visionLensCapture} disabled={v.busy || !v.data?.board}>Capturar vista ({v.views}/{min})</button>
              <button className="btn btn-icon" onClick={e.visionLensReset} disabled={v.busy || !v.views} title="Borrar las vistas" aria-label="Borrar las vistas"><IconTrash size={14} /></button>
            </div>
            <button className="btn" onClick={e.visionLensCalibrate} disabled={v.busy || v.views < min}>Calcular calibración</button>
            <button className="btn btn-ghost btn-sm" onClick={() => e.visionMode("aruco")}>Volver a ArUco</button>
          </div>
        )}
      {inLens && <Note className="mt-3">Cuenta los cuadros de tu tablero (blancos y negros) a lo ancho y a lo alto y ponlos arriba; si no coinciden, nunca se detecta. Pégalo en algo plano y mide un cuadro con regla. Captura {min}–20 vistas moviéndolo: centro, esquinas, cerca, lejos e inclinado. Un RMS menor a 1 px es bueno.</Note>}
    </Card>
  );
}

function MarkersCard() {
  const e = useEngine();
  const c = e.vision.config;
  const rows = [["victim", "Pieza"], ["robot", "AGV"], ["arena", "Origen arena"]];
  return (
    <Card title="3 · Marcadores ArUco" icon={<IconScan size={16} />}>
      <label className="text-[12px] text-muted">Diccionario
        <select className="field mt-1 w-full" value={c.dictionary} onChange={ev => e.visionSet(null, "dictionary", ev.target.value)}>
          {(e.vision.info?.dictionaries || []).map(d => <option key={d}>{d}</option>)}
        </select>
      </label>
      <table className="tbl mt-3">
        <thead><tr><th>Marcador</th><th>ID</th><th>Lado mm</th><th /></tr></thead>
        <tbody>
          {rows.map(([k, l]) => (
            <tr key={k}>
              <td className="!font-sans">{l}</td>
              <td><NumField value={c[k].id} digits={0} onCommit={x => e.visionSet(k, "id", Math.round(x))} className="h-8 w-16" /></td>
              <td><NumField value={c[k].side} onCommit={x => e.visionSet(k, "side", x)} className="h-8 w-20" /></td>
              <td><a className="btn btn-ghost btn-icon btn-sm" href={e.client.url(`/vision/marcador.png?id=${c[k].id}`)} target="_blank" rel="noreferrer" title={`Imprimir ID ${c[k].id}`} aria-label={`Imprimir el marcador ${c[k].id}`}><IconDownload size={13} /></a></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <label className="text-[12px] text-muted">Altura del ArUco de la pieza sobre el piso (mm)<NumField value={c.victim.height} onCommit={x => e.visionSet("victim", "height", x)} className="mt-1 h-9 w-full" /></label>
        <label className="text-[12px] text-muted">Agarre: cuánto bajar desde el ArUco (mm)<NumField value={c.victim.grasp} onCommit={x => e.visionSet("victim", "grasp", x)} className="mt-1 h-9 w-full" /></label>
      </div>
      <Note className="mt-3">El &quot;lado&quot; es el cuadro negro impreso, medido con regla (sin el margen blanco). Con la pieza del PDF (60 mm de alto) el ArUco va en la tapa a 60 mm, y el agarre a la mitad, 30 mm abajo.</Note>
    </Card>
  );
}

function RobotMountCard() {
  const e = useEngine();
  const r = e.vision.config.robot;
  const save = patch => e.visionCall("config", { config: { robot: patch } });
  return (
    <Card title="4 · ArUco sobre el AGV" icon={<IconTarget size={16} />}>
      <p className="mb-3 text-[12.5px] text-muted">Arrastra el ArUco a donde lo pegaste en el AGV y gíralo hasta que la raya naranja quede del lado de arriba del dibujo impreso. Las medidas se calculan solas desde la cintura del brazo.</p>
      <MountPicker robot={r} onCommit={save} disabled={e.vision.busy} />
      <div className="mt-3 grid grid-cols-3 gap-2">
        {[["x", "X · frente"], ["y", "Y · izquierda"], ["z", "Z · altura"]].map(([k, l]) => (
          <label key={k} className="text-[12px] text-muted">{l} (mm)<NumField value={r[k]} digits={0} onCommit={x => e.visionSet("robot", k, x)} className="mt-1 h-9 w-full" /></label>
        ))}
      </div>
      <p className="mt-2 text-[12px] leading-relaxed text-dim">Z se pone sola según dónde lo sueltes: 0 sobre la placa y 45 sobre el bloque trasero. Si lo pegaste sobre algo más alto, escríbela a mano. Para afinar: clic en el marcador y flechas (5 mm; con Shift, 20 mm).</p>
      <label className="mt-3 block text-[12px] text-muted">Altura de la placa superior sobre el piso (mm)
        <NumField value={r.floor} onCommit={x => e.visionSet("robot", "floor", x)} className="mt-1 h-9 w-full" />
      </label>
      <Note className="mt-3">El marcador va plano, lo más grande que quepa (80 mm o más) y donde el brazo no lo tape al bajar.</Note>
    </Card>
  );
}

function ArenaCard() {
  const e = useEngine();
  const v = e.vision, d = v.data, a = v.config.arena, info = v.config.arena_info;
  const set = d ? d.arena_set : Boolean(v.config.T_cam_arena);
  const cm = mm => Math.round(mm) / 10;
  const pair = d?.arena_pair;
  const both = d?.arena_live && d?.arena2_live;
  return (
    <Card title="5 · Fijar la arena" icon={<IconCrosshair size={16} />} right={<span className={`chip ${set ? "" : "text-amber"}`}><span className={`dot ${set ? "dot-ok" : "dot-warn"}`} />{set ? `fijada · ${info?.markers === 2 ? "2 marcadores" : "1 marcador"}` : "sin fijar"}</span>}>
      <p className="text-[12.5px] text-muted">Pon dos ArUco planos en el piso, con el borde de arriba del dibujo hacia el mismo lado. El <b className="text-text">1</b> es el origen. Mide con cinta dónde queda el centro del <b className="text-text">2</b> respecto al centro del 1: X hacia la derecha del dibujo del 1 y Y hacia su borde de arriba.</p>
      <div className="mt-3 grid grid-cols-4 gap-2">
        <label className="text-[12px] text-muted">ID 1<NumField value={a.id} digits={0} onCommit={x => e.visionSet("arena", "id", Math.round(x))} className="mt-1 h-9 w-full" /></label>
        <label className="text-[12px] text-muted">ID 2<NumField value={a.id2} digits={0} onCommit={x => e.visionSet("arena", "id2", Math.round(x))} className="mt-1 h-9 w-full" /></label>
        <label className="text-[12px] text-muted">X (cm)<NumField value={cm(a.dx)} onCommit={x => e.visionSet("arena", "dx", x * 10)} className="mt-1 h-9 w-full" /></label>
        <label className="text-[12px] text-muted">Y (cm)<NumField value={cm(a.dy)} onCommit={x => e.visionSet("arena", "dy", x * 10)} className="mt-1 h-9 w-full" /></label>
      </div>
      <div className="mt-2 flex flex-wrap gap-x-3 text-[12px]">
        {[[a.id, "1"], [a.id2, "2"]].map(([id, n]) => (
          <a key={n} className="inline-flex items-center gap-1 text-muted hover:text-text" href={e.client.url(`/vision/marcador.png?id=${id}`)} target="_blank" rel="noreferrer"><IconDownload size={12} />Imprimir marcador {n} (ID {id})</a>
        ))}
        <span className="text-dim">· lado {a.side} mm, los dos iguales</span>
      </div>

      <ul className="mt-3 flex flex-col gap-1 text-[12.5px]">
        <li className={d?.arena_live ? "text-text" : "text-muted"}>{d?.arena_live ? "✓" : "·"} Marcador 1 (origen) {d?.arena_live ? "a la vista" : "no visible"}</li>
        <li className={d?.arena2_live ? "text-text" : "text-muted"}>{d?.arena2_live ? "✓" : "·"} Marcador 2 {d?.arena2_live ? "a la vista" : "no visible (se puede fijar solo con el 1, pero es menos preciso)"}</li>
        {pair && <li className="text-dim">Estimación rápida de la separación: {cm(pair[0])} × {cm(pair[1])} cm (escribiste {cm(a.dx)} × {cm(a.dy)}; ±1 cm es normal aquí)</li>}
      </ul>

      <div className="mt-3 grid grid-cols-[1fr_auto] gap-2">
        <button className="btn btn-primary" onClick={e.visionArenaSet} disabled={v.busy || !d?.arena_live}>{both ? "Fijar con los 2 marcadores" : d?.arena_live ? "Fijar solo con el origen" : "Origen no visible"}</button>
        <button className="btn" onClick={e.visionArenaClear} disabled={v.busy || !set}>Borrar</button>
      </div>
      {set && info?.markers === 2 && (
        <Note tone={info.rms <= 1.5 ? "ok" : "warn"} className="mt-3">
          Error de reproyección: <span className="num">{info.rms} px</span>. {info.rms <= 1.5 ? "Las medidas cuadran con lo que ve la cámara." : "Alto: revisa X / Y (en cm, entre centros), que los dos estén planos y con el borde de arriba hacia el mismo lado, y el lado del marcador."}
        </Note>
      )}
      {set && info?.markers === 1 && <Note tone="warn" className="mt-3">Fijada con un solo marcador: a 70 cm puede errar ~1–2 cm. Con los dos queda en ~2 mm.</Note>}
      <p className="mt-2 text-[12px] text-dim">Después de fijarla puedes quitar los dos marcadores. Si mueves la cámara, vuelve a fijar.</p>
    </Card>
  );
}
