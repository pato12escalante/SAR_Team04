"use client";
import { useEffect, useRef, useState } from "react";
import { getEngine } from "@/lib/engine";
import { useEngine } from "@/lib/useEngine";
import { Card, useCanvas } from "./ui";
import { IconPlay, IconRoute, IconTarget, IconTrash, IconZoomIn, IconZoomOut, IconRefresh } from "./icons";

const C = { grid: "#1f2024", grid2: "#292b30", axis: "#3b3e44", text: "#82858b", accent: "#8fb0d9", blue: "#e8e8e6", amber: "#e2a65c", body: "#c9cbce", red: "#e5484d" };

function gridLines(ctx, w, h, toPx, step, major, bounds) {
  const [x0, x1, y0, y1] = bounds;
  ctx.lineWidth = 1;
  for (let v = Math.ceil(x0 / step) * step; v <= x1; v += step) {
    ctx.strokeStyle = v === 0 ? C.axis : v % major === 0 ? C.grid2 : C.grid;
    const [px] = toPx([v, 0]);
    ctx.beginPath(); ctx.moveTo(Math.round(px) + 0.5, 0); ctx.lineTo(Math.round(px) + 0.5, h); ctx.stroke();
  }
  for (let v = Math.ceil(y0 / step) * step; v <= y1; v += step) {
    ctx.strokeStyle = v === 0 ? C.axis : v % major === 0 ? C.grid2 : C.grid;
    const [, py] = toPx([0, v]);
    ctx.beginPath(); ctx.moveTo(0, Math.round(py) + 0.5); ctx.lineTo(w, Math.round(py) + 0.5); ctx.stroke();
  }
}
function poly(ctx, pts, toPx, color, width = 2, close = false, dash = null) {
  if (pts.length < 2) return;
  ctx.beginPath();
  pts.forEach((p, i) => { const [x, y] = toPx(p); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
  if (close) ctx.closePath();
  ctx.setLineDash(dash || []);
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineJoin = "round"; ctx.lineCap = "round"; ctx.stroke();
  ctx.setLineDash([]);
}

export default function ViewTrayectorias() {
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <RouteCard />
      <TcpCard />
    </div>
  );
}

function RouteCard() {
  const e = useEngine();
  const ref = useRef(null);
  const [zoom, setZoom] = useState(1);
  const view = useRef({ zoom: 1 });
  useEffect(() => { view.current.zoom = zoom; }, [zoom]);
  const transform = (w, h) => {
    const s = (w / 2600) * view.current.zoom;
    return { s, toPx: ([x, y]) => [w / 2 + x * s, h / 2 - y * s], toMm: (px, py) => [(px - w / 2) / s, (h / 2 - py) / s] };
  };
  useCanvas(ref, (ctx, w, h) => {
    const en = getEngine();
    const { s, toPx } = transform(w, h);
    const hw = w / 2 / s, hh = h / 2 / s;
    gridLines(ctx, w, h, toPx, 100, 500, [-hw, hw, -hh, hh]);
    poly(ctx, en.baseTrace, toPx, C.accent, 2);
    const [x, y, a] = en.pose;
    const wps = en.waypoints;
    if (wps.length) poly(ctx, [[x, y], ...wps], toPx, C.blue, 1.5, false, [6, 6]);
    wps.forEach((p, i) => {
      const [px, py] = toPx(p);
      const active = en.route?.index === i;
      ctx.beginPath(); ctx.arc(px, py, active ? 11 : 9, 0, Math.PI * 2);
      ctx.fillStyle = active ? C.blue : "#17181b"; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = C.blue; ctx.stroke();
      ctx.fillStyle = active ? "#17181b" : C.blue; ctx.font = "600 10px Consolas, ui-monospace, monospace"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(String(i + 1), px, py + 0.5);
    });
    const rot = ([u, v]) => [x + u * Math.cos(a) - v * Math.sin(a), y + u * Math.sin(a) + v * Math.cos(a)];
    ctx.beginPath();
    [[125, 75], [125, -75], [-125, -75], [-125, 75]].map(rot).forEach((p, i) => { const [px, py] = toPx(p); i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
    ctx.closePath(); ctx.fillStyle = "rgba(201,203,206,.08)"; ctx.fill(); ctx.strokeStyle = C.body; ctx.lineWidth = 1.5; ctx.stroke();
    for (const [u, v] of [[95, 91], [95, -91], [-95, 91], [-95, -91]]) poly(ctx, [rot([u - 24, v]), rot([u + 24, v])], toPx, "#dea642", 5);
    poly(ctx, [[x, y], rot([150, 0])], toPx, C.accent, 2.5);
    const tip = toPx(rot([150, 0]));
    ctx.beginPath(); ctx.arc(tip[0], tip[1], 3.5, 0, Math.PI * 2); ctx.fillStyle = C.accent; ctx.fill();
    ctx.fillStyle = C.text; ctx.font = "11px Consolas, ui-monospace, monospace"; ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
    ctx.fillText("cuadrícula 100 mm · X → · Y ↑", 12, h - 12);
  }, []);
  const click = ev => {
    const c = ref.current, box = c.getBoundingClientRect();
    const { toMm } = transform(box.width, box.height);
    e.addWaypoint(toMm(ev.clientX - box.left, ev.clientY - box.top));
  };
  const n = e.waypoints.length;
  return (
    <Card title="Ruta de la base" icon={<IconRoute size={16} />} right={
      <div className="flex items-center gap-1.5">
        <button className="btn btn-sm btn-icon" onClick={() => setZoom(z => Math.min(4, z * 1.25))} aria-label="Acercar"><IconZoomIn size={14} /></button>
        <button className="btn btn-sm btn-icon" onClick={() => setZoom(z => Math.max(0.4, z / 1.25))} aria-label="Alejar"><IconZoomOut size={14} /></button>
      </div>}>
      <div className="canvas-frame h-[min(58vh,520px)] min-h-[280px]">
        <canvas ref={ref} onClick={click} className="absolute inset-0 h-full w-full cursor-crosshair" aria-label="Plano XY: clic para añadir puntos de paso" />
        {n === 0 && <div className="pointer-events-none absolute inset-x-0 top-4 text-center text-[12.5px] text-muted">Haz clic en el plano para añadir puntos de paso</div>}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button className="btn btn-primary" onClick={e.runRoute} disabled={!n || Boolean(e.route)}><IconPlay size={14} />Simular ruta</button>
        <button className="btn" onClick={e.clearRoute} disabled={!n}><IconTrash size={14} />Borrar puntos</button>
        <button className="btn btn-ghost" onClick={e.resetPose}><IconRefresh size={14} />AGV al origen</button>
        <span className="num ml-auto text-[12px] text-muted">{e.route ? `Tramo ${e.route.index + 1}/${n}` : `${n} ${n === 1 ? "punto" : "puntos"}`}{n >= 30 && " · máx."}</span>
      </div>
      <p className="mt-2 text-[12px] text-dim">Cada tramo usa un perfil quíntico. Traza azul = recorrido simulado.</p>
    </Card>
  );
}

function TcpCard() {
  const e = useEngine();
  const ref = useRef(null);
  const [mode, setMode] = useState("xz");
  const modeRef = useRef(mode);
  useEffect(() => { modeRef.current = mode; }, [mode]);
  useCanvas(ref, (ctx, w, h) => {
    const en = getEngine(), m = modeRef.current;
    const s = Math.min(w / 760, h / 520);
    const cx = w * 0.42, cy = m === "xz" ? h * 0.72 : h * 0.5;
    const proj = p => (m === "xz" ? [cx + p[0] * s, cy - p[2] * s] : [cx + p[0] * s, cy - p[1] * s]);
    const toPx = ([a, b]) => [cx + a * s, cy - b * s];
    const hw = w / s, hh = h / s;
    gridLines(ctx, w, h, toPx, 50, 100, [-hw, hw, -hh, hh]);
    if (m === "xz") {
      poly(ctx, [[-hw, -60], [hw, -60]], toPx, "#4a4d54", 2);
      ctx.fillStyle = "rgba(201,203,206,.06)"; ctx.strokeStyle = "#4a4d54"; ctx.lineWidth = 1;
      const [ax, ay] = toPx([-165, 0]), [bx, by] = toPx([85, -54]);
      ctx.fillRect(ax, ay, bx - ax, by - ay); ctx.strokeRect(ax, ay, bx - ax, by - ay);
      const [rx, ry] = toPx([-165, 45]), [sx2, sy2] = toPx([-115, 0]);
      ctx.fillRect(rx, ry, sx2 - rx, sy2 - ry); ctx.strokeRect(rx, ry, sx2 - rx, sy2 - ry);
      for (const u of [55, -135]) { const [wx, wy] = toPx([u, -36]); ctx.beginPath(); ctx.arc(wx, wy, 24 * s, 0, Math.PI * 2); ctx.stroke(); }
    } else {
      ctx.strokeStyle = "#4a4d54"; ctx.fillStyle = "rgba(201,203,206,.06)";
      const [ax, ay] = toPx([-165, 75]), [bx, by] = toPx([85, -75]);
      ctx.fillRect(ax, ay, bx - ax, by - ay); ctx.strokeRect(ax, ay, bx - ax, by - ay);
      for (const [u, v] of [[55, 91], [55, -91], [-135, 91], [-135, -91]]) { const [px, py] = toPx([u - 24, v + 9]); ctx.strokeRect(px, py, 48 * s, 18 * s); }
    }
    poly(ctx, en.armTrace, proj, C.accent, 2);
    const pts = en.frame?.points;
    if (pts) {
      const P = pts.map(proj);
      ctx.lineCap = "round";
      for (let i = 0; i < P.length - 1; i++) {
        ctx.beginPath(); ctx.moveTo(...P[i]); ctx.lineTo(...P[i + 1]);
        ctx.strokeStyle = "#c9cbce"; ctx.lineWidth = 7; ctx.stroke();
        ctx.strokeStyle = "#8a8d92"; ctx.lineWidth = 3; ctx.stroke();
      }
      P.slice(0, 4).forEach(p => { ctx.beginPath(); ctx.arc(...p, 5.5, 0, Math.PI * 2); ctx.fillStyle = "#dea642"; ctx.fill(); ctx.strokeStyle = "#17181b"; ctx.lineWidth = 2; ctx.stroke(); });
      const t = P[4];
      ctx.beginPath(); ctx.arc(...t, 9, 0, Math.PI * 2); ctx.strokeStyle = en.grip ? C.amber : C.accent; ctx.lineWidth = 2; ctx.stroke();
      ctx.beginPath(); ctx.arc(...t, 3.5, 0, Math.PI * 2); ctx.fillStyle = en.grip ? C.amber : C.accent; ctx.fill();
    }
    ctx.fillStyle = C.text; ctx.font = "11px Consolas, ui-monospace, monospace"; ctx.textAlign = "left";
    ctx.fillText(m === "xz" ? "Plano XZ (lateral) · cuadrícula 50 mm · suelo z = −60" : "Plano XY (superior) · cuadrícula 50 mm", 12, h - 12);
  }, []);
  const tcp = e.frame?.tcp;
  return (
    <Card title="Trayectoria del TCP" icon={<IconTarget size={16} />} right={
      <div className="seg" role="group" aria-label="Proyección">
        {[["xz", "XZ"], ["xy", "XY"]].map(([k, l]) => <button key={k} aria-pressed={mode === k} onClick={() => setMode(k)}>{l}</button>)}
      </div>}>
      <div className="canvas-frame h-[min(58vh,520px)] min-h-[280px]">
        <canvas ref={ref} className="absolute inset-0 h-full w-full" aria-label="Traza del TCP en el marco del brazo" />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-[12px]">
        {["X", "Y", "Z", "φ"].map((l, i) => <span key={l} className="num"><span className="text-dim">{l} </span>{tcp ? tcp[i].toFixed(1) : "—"}{i === 3 ? "°" : " mm"}</span>)}
        <button className="btn btn-sm btn-ghost ml-auto" onClick={e.clearTraces}><IconTrash size={13} />Limpiar traza</button>
      </div>
      <p className="mt-2 text-[12px] text-dim">Marco del brazo: origen en el pie de la cintura, X al frente del AGV. Anillo naranja = pinza abierta.</p>
    </Card>
  );
}
