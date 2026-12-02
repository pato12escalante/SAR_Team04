"use client";
// Vista 3D del AGV y el brazo con three.js. Usa las mallas de ASSY BRAZO.step (public/brazo_mesh.json),
// el chasis y las ruedas medidos en ASSY AGV.step. Lee el motor en cada cuadro; no re-renderiza React.
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { getEngine } from "@/lib/engine";
import { useEngine } from "@/lib/useEngine";
import { IconCube, IconFollow, IconTrash, IconZoomIn, IconZoomOut, IconTarget } from "./icons";

const VIEWS = { orbit: [-0.95, 0.41], side: [-Math.PI / 2, 0.04], top: [-Math.PI / 2, Math.PI / 2 - 0.001], front: [0, 0.18] };
const WHEEL_POS = { DI: [95, 91], DD: [95, -91], TI: [-95, 91], TD: [-95, -91] };

function dhFrames(qDeg, dh) {
  const { d1, a2, a3, a4, d4 } = dh;
  const rows = [[d1, 0, Math.PI / 2], [0, a2, 0], [0, a3, 0], [d4, a4, 0]];
  let T = new THREE.Matrix4();
  const out = [T.clone()];
  rows.forEach(([d, a, al], i) => {
    const t = qDeg[i] * Math.PI / 180, c = Math.cos(t), s = Math.sin(t), ca = Math.cos(al), sa = Math.sin(al);
    const A = new THREE.Matrix4().set(c, -s * ca, s * sa, a * c, s, c * ca, -c * sa, a * s, 0, sa, ca, d, 0, 0, 0, 1);
    T = T.clone().multiply(A);
    out.push(T);
  });
  return out;
}

function material(color, opts = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.25, flatShading: true, side: THREE.DoubleSide, ...opts });
}

function buildArm(mesh, mats) {
  const travel = Math.max(0, (mesh.jaw_gap_mm - 10) / 2);
  const links = mesh.links.map((link, k) => {
    const group = new THREE.Group();
    group.matrixAutoUpdate = false;
    const parts = link.map(part => {
      const pos = Float32Array.from(part.v, x => x * mesh.scale);
      let side = 0;
      for (let i = 2; i < pos.length; i += 3) side += pos[i];
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      geo.computeVertexNormals();
      const m = new THREE.Mesh(geo, mats[part.color] || mats.body);
      m.castShadow = true; m.receiveShadow = true;
      m.userData.shift = k >= 5 ? -Math.sign(side) * travel : 0;
      group.add(m);
      return m;
    });
    return { group, parts, k };
  });
  return links;
}

export default function Scene3D() {
  const host = useRef(null);
  const api = useRef(null);
  const e = useEngine();
  const [follow, setFollow] = useState(true);
  const followRef = useRef(true);
  useEffect(() => { followRef.current = follow; }, [follow]);

  useEffect(() => {
    const engine = getEngine();
    const el = host.current;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    el.appendChild(renderer.domElement);
    renderer.domElement.style.display = "block";
    renderer.domElement.style.touchAction = "none";

    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0x17181b, 1600, 4200);
    const camera = new THREE.PerspectiveCamera(38, 1, 5, 20000);
    camera.up.set(0, 0, 1);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.09;
    controls.minDistance = 180;
    controls.maxDistance = 4000;
    controls.maxPolarAngle = Math.PI / 2 - 0.02;
    controls.target.set(0, 0, 170);

    const setView = (name, dist) => {
      const [yaw, pitch] = VIEWS[name];
      const d = dist ?? camera.position.distanceTo(controls.target);
      const t = controls.target;
      camera.position.set(t.x + d * Math.cos(yaw) * Math.cos(pitch), t.y + d * Math.sin(yaw) * Math.cos(pitch), t.z + d * Math.sin(pitch));
      controls.update();
    };
    setView("orbit", 1250);

    // Luces
    const hemi = new THREE.HemisphereLight(0xcfe6ff, 0x0b1418, 1.1);
    hemi.position.set(0, 0, 1);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(-500, -700, 1100);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -600, right: 600, top: 600, bottom: -600, near: 100, far: 3000 });
    sun.shadow.bias = -0.0004;
    scene.add(sun, sun.target);
    const rim = new THREE.DirectionalLight(0xbfd0e6, 0.35);
    rim.position.set(700, 500, 300);
    scene.add(rim);

    // Suelo y rejilla
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(8000, 8000), new THREE.ShadowMaterial({ opacity: 0.38 }));
    ground.receiveShadow = true;
    scene.add(ground);
    const grids = new THREE.Group();
    const g1 = new THREE.GridHelper(4000, 80, 0x212327, 0x212327);
    const g2 = new THREE.GridHelper(4000, 16, 0x2f3238, 0x2f3238);
    for (const g of [g1, g2]) { g.rotation.x = Math.PI / 2; g.material.transparent = true; g.material.opacity = g === g1 ? 0.7 : 0.9; grids.add(g); }
    grids.position.z = 0.3;
    scene.add(grids);

    // Materiales
    const mats = {
      body: material(0xc4d2d8, { metalness: 0.35, roughness: 0.45 }),
      plate: material(0xdfe8ea, { metalness: 0.2, roughness: 0.5 }),
      dark: material(0x26323a, { roughness: 0.7 }),
      servo: material(0x2f373f, { roughness: 0.6 }),
      gear: material(0xdea642, { metalness: 0.55, roughness: 0.35 }),
      metal: material(0x8b9ea7, { metalness: 0.7, roughness: 0.3 }),
      finger: material(0xc2493f, { roughness: 0.5 }),
      accent: new THREE.MeshStandardMaterial({ color: 0x8fb0d9, roughness: 0.5 }),
    };
    const ghostMat = new THREE.MeshBasicMaterial({ color: 0xffb454, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide });

    // Robot (chasis según ASSY AGV.step; suelo en z = 0)
    const robot = new THREE.Group();
    scene.add(robot);
    const box = (dims, pos, mat) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(...dims), mat);
      m.position.set(...pos); m.castShadow = true; m.receiveShadow = true;
      robot.add(m);
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry), new THREE.LineBasicMaterial({ color: 0x1b262c }));
      edges.position.copy(m.position);
      robot.add(edges);
      return m;
    };
    box([250, 150, 50], [0, 0, 31], mats.body);
    box([250, 150, 4], [0, 0, 58], mats.plate);
    box([50, 90, 45], [-100, 0, 82.5], mats.dark);
    box([2.5, 70, 8], [126, 0, 42], mats.accent); // franja frontal
    const wheels = {};
    for (const [name, [u, v]] of Object.entries(WHEEL_POS)) {
      const wheel = new THREE.Group();
      wheel.position.set(u, v, 24);
      const tire = new THREE.Mesh(new THREE.CylinderGeometry(22, 22, 18, 28), mats.dark);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(15, 15, 20.5, 24), mats.gear);
      const axle = new THREE.Mesh(new THREE.CylinderGeometry(6, 6, 22, 14), mats.metal);
      for (const m of [tire, hub, axle]) { m.castShadow = true; wheel.add(m); }
      const tilt = (Math.sign(u) * Math.sign(v)) * Math.PI / 4;
      for (let i = 0; i < 9; i++) {
        const t = i * 2 * Math.PI / 9;
        const roller = new THREE.Mesh(new THREE.CylinderGeometry(4.3, 4.3, 15, 10), mats.gear);
        const radial = new THREE.Vector3(Math.cos(t), 0, Math.sin(t));
        roller.position.copy(radial.clone().multiplyScalar(21));
        roller.quaternion.setFromAxisAngle(radial, tilt);
        roller.castShadow = true;
        wheel.add(roller);
      }
      robot.add(wheel);
      wheels[name] = { group: wheel, angle: 0 };
    }

    // Brazo
    const armRoot = new THREE.Group();
    armRoot.position.set(40, 0, 60); // pie de la cintura: 40 mm al frente del centro, 60 mm sobre el suelo
    robot.add(armRoot);
    let arm = null, ghost = null, dh = null;
    const tcpDot = new THREE.Mesh(new THREE.SphereGeometry(4.5, 16, 12), new THREE.MeshBasicMaterial({ color: 0x8fb0d9 }));
    const tcpRing = new THREE.Mesh(new THREE.RingGeometry(9, 10.5, 32), new THREE.MeshBasicMaterial({ color: 0x8fb0d9, transparent: true, opacity: 0.7, side: THREE.DoubleSide, depthTest: false }));
    tcpRing.renderOrder = 10;
    armRoot.add(tcpDot, tcpRing);
    fetch("brazo_mesh.json").then(r => r.json()).then(mesh => {
      dh = mesh.dh;
      arm = buildArm(mesh, mats);
      ghost = buildArm(mesh, { body: ghostMat, servo: ghostMat, gear: ghostMat, metal: ghostMat, finger: ghostMat });
      for (const l of arm) armRoot.add(l.group);
      for (const l of ghost) { l.parts.forEach(p => { p.castShadow = false; p.receiveShadow = false; }); armRoot.add(l.group); }
    }).catch(() => engine.say("No se pudo cargar la malla del brazo (brazo_mesh.json)."));

    // Pieza detectada por la cámara (marco del brazo): cilindro de 40 mm sobre el piso hasta la tapa con el ArUco,
    // y una cruz en el punto de agarre. Naranja = al alcance, gris = fuera, azul = fijada por "Recuperar pieza".
    const PIECE = { ok: 0xff8a3d, far: 0x82858b, stale: 0x82858b, locked: 0x8fb0d9 };
    const pieceMat = new THREE.MeshStandardMaterial({ color: PIECE.ok, roughness: 0.5, transparent: true });
    const piece = new THREE.Mesh(new THREE.CylinderGeometry(20, 20, 1, 32), pieceMat);
    piece.rotation.x = Math.PI / 2;          // el cilindro de three.js va sobre y; el marco del brazo tiene z arriba
    piece.castShadow = true;
    const crossMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthTest: false });
    const cross = new THREE.Group();
    for (const dims of [[26, 2.5, 2.5], [2.5, 26, 2.5], [2.5, 2.5, 26]]) cross.add(new THREE.Mesh(new THREE.BoxGeometry(...dims), crossMat));
    cross.renderOrder = 11;
    piece.visible = cross.visible = false;
    armRoot.add(piece, cross);

    // Trazas, rutas y área de trabajo
    const lineOf = (color, max, parent, opts = {}) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(max * 3), 3));
      geo.setDrawRange(0, 0);
      const ln = new THREE.Line(geo, new THREE.LineBasicMaterial({ color, transparent: true, opacity: opts.opacity ?? 1 }));
      ln.frustumCulled = false;
      parent.add(ln);
      return ln;
    };
    const fill = (ln, pts, z) => {
      const a = ln.geometry.attributes.position, n = Math.min(pts.length, a.count);
      for (let i = 0; i < n; i++) a.setXYZ(i, pts[i][0], pts[i][1], z ?? pts[i][2]);
      a.needsUpdate = true;
      ln.geometry.setDrawRange(0, n);
    };
    const baseTrace = lineOf(0x8fb0d9, 1000, scene, { opacity: 0.85 });
    const armTrace = lineOf(0x8fb0d9, 1000, armRoot, { opacity: 0.9 });
    const routeLine = lineOf(0xe8e8e6, 40, scene);
    const wpGroup = new THREE.Group();
    scene.add(wpGroup);
    const wpGeo = new THREE.CylinderGeometry(9, 9, 3, 20), wpMat = new THREE.MeshBasicMaterial({ color: 0xe8e8e6 });
    let wsPoints = null;
    const buildWorkspace = ws => {
      const g = new THREE.Group();
      const pts = (list, color, size) => {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.Float32BufferAttribute(list.flat(), 3));
        return new THREE.Points(geo, new THREE.PointsMaterial({ color, size, sizeAttenuation: true, transparent: true, opacity: 0.6, depthWrite: false, toneMapped: false }));
      };
      g.add(pts(ws.ok, 0x8fb0d9, 3.2), pts(ws.hit, 0xe5484d, 3.6));
      return g;
    };

    // Interacción expuesta a la barra de herramientas
    api.current = {
      view: name => setView(name, name === "orbit" ? 1250 : undefined),
      zoom: f => {
        const off = camera.position.clone().sub(controls.target).multiplyScalar(1 / f);
        if (off.length() < controls.minDistance || off.length() > controls.maxDistance) return;
        camera.position.copy(controls.target).add(off);
        controls.update();
      },
      center: () => { const p = engine.pose; const d = camera.position.clone().sub(controls.target); controls.target.set(p[0], p[1], 170); camera.position.copy(controls.target).add(d); },
    };

    const resize = () => {
      const w = el.clientWidth, h = el.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = w + "px";
      renderer.domElement.style.height = h + "px";
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    let raf = 0, last = performance.now(), wpCount = -1, wsShown = null;
    const tmp = new THREE.Vector3();
    const loop = now => {
      raf = requestAnimationFrame(loop);
      if (!el.clientWidth) return;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const [x, y, heading] = engine.pose;
      robot.position.set(x, y, 0);
      robot.rotation.z = heading;
      // Ruedas: medición del banco si hay, si no la consigna de la simulación.
      const fb = engine.cart.state?.rows;
      const ws = engine.frame?.wheel || [0, 0, 0, 0];
      ["DI", "DD", "TI", "TD"].forEach((n, i) => {
        const rpm = fb?.[n]?.rpm;
        const w = Number.isFinite(rpm) ? rpm * 2 * Math.PI / 60 : ws[i];
        wheels[n].angle += w * dt;
        wheels[n].group.rotation.y = wheels[n].angle;
      });
      if (followRef.current) {
        tmp.set(x, y, 170).sub(controls.target).multiplyScalar(Math.min(1, dt * 4));
        controls.target.add(tmp);
        camera.position.add(tmp);
      }
      sun.position.set(x - 500, y - 700, 1100);
      sun.target.position.set(x, y, 0);
      grids.position.set(Math.round(x / 250) * 250, Math.round(y / 250) * 250, 0.3);

      if (arm && dh) {
        const q = engine.q;
        const F = dhFrames(q, dh);
        for (const l of arm) {
          l.group.matrix.copy(F[Math.min(l.k, 4)]);
          if (l.k >= 5) for (const p of l.parts) p.position.z = engine.grip ? 0 : p.userData.shift;
        }
        tcpDot.position.setFromMatrixPosition(F[4]);
        tcpRing.position.copy(tcpDot.position);
        tcpRing.quaternion.copy(camera.quaternion);
        const real = engine.arm.active && engine.arm.sent;
        const differs = real && engine.arm.sent.some((v, i) => Math.abs(v - q[i]) > 0.5);
        for (const l of ghost) l.group.visible = Boolean(differs);
        if (differs) {
          const G = dhFrames(engine.arm.sent, dh);
          for (const l of ghost) l.group.matrix.copy(G[Math.min(l.k, 4)]);
        }
      }
      const pv = engine.pieceView(now);
      piece.visible = cross.visible = Boolean(pv);
      if (pv) {
        const floor = -(engine.vision.config?.robot?.floor ?? 60);   // piso en el marco del brazo
        const top = Math.max(pv.top[2], floor + 10);
        piece.scale.y = top - floor;
        piece.position.set(pv.top[0], pv.top[1], (top + floor) / 2);
        pieceMat.color.setHex(PIECE[pv.state]);
        pieceMat.opacity = pv.state === "locked" ? 0.55 : 0.9 * pv.fade;
        cross.position.set(...pv.grasp);
        crossMat.opacity = pv.fade;
      }
      fill(baseTrace, engine.baseTrace, 1.2);
      fill(armTrace, engine.armTrace);
      const wps = engine.waypoints;
      if (wps.length !== wpCount) {
        wpCount = wps.length;
        wpGroup.clear();
        for (const p of wps) { const m = new THREE.Mesh(wpGeo, wpMat); m.rotation.x = Math.PI / 2; m.position.set(p[0], p[1], 1.5); wpGroup.add(m); }
      }
      fill(routeLine, wps.length ? [[x, y], ...wps] : [], 1.4);
      routeLine.visible = Boolean(engine.route) || wps.length > 0;
      const showWs = engine.showWorkspace && engine.config?.workspace;
      if (showWs && wsShown !== engine.config.workspace) {
        if (wsPoints) armRoot.remove(wsPoints);
        wsPoints = buildWorkspace(engine.config.workspace);
        armRoot.add(wsPoints);
        wsShown = engine.config.workspace;
      }
      if (wsPoints) wsPoints.visible = Boolean(showWs);
      controls.update();
      renderer.render(scene, camera);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      renderer.dispose();
      scene.traverse(o => { o.geometry?.dispose?.(); });
      el.removeChild(renderer.domElement);
    };
  }, []);

  const tcp = e.frame?.tcp;
  const pv = e.pieceView();
  const ghostOn = e.arm.active && e.arm.sent && e.arm.sent.some((v, i) => Math.abs(v - e.q[i]) > 0.5);
  return (
    <div className="canvas-frame h-full min-h-[340px]">
      <div ref={host} className="absolute inset-0 cursor-grab active:cursor-grabbing" aria-label="Modelo 3D del AGV y el brazo. Arrastra para orbitar, rueda para acercar." role="img" />
      <div className="pointer-events-none absolute left-3 top-3 flex flex-col gap-1.5">
                {ghostOn && <span className="flex items-center gap-1.5 text-[11.5px] text-amber"><span className="inline-block h-2.5 w-2.5 rounded-sm bg-amber/40 ring-1 ring-amber" />Fantasma = brazo real</span>}
        {pv && <span className="flex items-center gap-1.5 text-[11.5px] text-muted"><span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: { ok: "#ff8a3d", far: "#82858b", stale: "#82858b", locked: "#8fb0d9" }[pv.state] }} />{{ ok: "Pieza al alcance", far: "Pieza fuera de alcance", stale: "Pieza: última posición vista", locked: "Pieza fijada para recuperar" }[pv.state]}</span>}
        {e.showWorkspace && <span className="flex items-center gap-3 text-[11.5px] text-muted"><span className="flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-accent" />alcanzable</span><span className="flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-red" />choque</span></span>}
      </div>
      <div className="absolute right-3 top-3 flex flex-wrap items-center justify-end gap-1.5">
        <div className="seg backdrop-blur" role="group" aria-label="Cámara">
          {[["orbit", "3D"], ["side", "Lateral"], ["top", "Superior"], ["front", "Frente"]].map(([k, l]) => (
            <button key={k} onClick={() => api.current?.view(k)} aria-pressed="false">{l}</button>
          ))}
        </div>
        <button className="btn btn-sm btn-icon" onClick={() => api.current?.zoom(1.25)} aria-label="Acercar" title="Acercar"><IconZoomIn size={15} /></button>
        <button className="btn btn-sm btn-icon" onClick={() => api.current?.zoom(0.8)} aria-label="Alejar" title="Alejar"><IconZoomOut size={15} /></button>
        <button className={`btn btn-sm btn-icon ${follow ? "btn-on" : ""}`} onClick={() => setFollow(f => !f)} aria-pressed={follow} title="Seguir al AGV"><IconFollow size={15} /></button>
      </div>
      <div className="absolute bottom-3 right-3 flex gap-1.5">
        <button className={`btn btn-sm ${e.showWorkspace ? "btn-on" : ""}`} onClick={e.toggleWorkspace} aria-pressed={e.showWorkspace} title="Verde: la pinza llega sin chocar · Rojo: chocaría con suelo, chasis o ruedas"><IconCube size={14} />Área de trabajo</button>
        <button className="btn btn-sm" onClick={e.clearTraces} title="Borrar trazas"><IconTrash size={14} />Trazas</button>
      </div>
      <div className="pointer-events-none absolute bottom-3 left-3 rounded-lg border border-line bg-bg/70 px-3 py-2 backdrop-blur">
        <div className="mb-1 text-[11.5px] text-dim">TCP (mm, °)</div>
        <div className="num grid grid-cols-4 gap-x-3 text-[12px]">
          {["X", "Y", "Z", "φ"].map((l, i) => (
            <div key={l}><span className="text-dim">{l} </span><span className="text-text">{tcp ? tcp[i].toFixed(1) : "—"}</span></div>
          ))}
        </div>
      </div>
    </div>
  );
}
