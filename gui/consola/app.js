"use strict";
const $ = id => document.getElementById(id);
const keys = new Set();
const names = ["DI","DD","TI","TD"];
const fmt = (x,n=2) => Number(x).toFixed(n);
const rad = degrees => degrees*Math.PI/180;
const clamp = (value,min,max) => Math.max(min,Math.min(max,value));
const scale = 0.31;
const green = "#83e7c8", amber = "#ffc17f", blue = "#7db9ff";
let scene, config, q, marker, frame, aim = [], solutions = [], pose = [0,0,0];
let baseTrace = [], armTrace = [], measuredBase = [], measuredArm = [], waypoints = [];
let armMotion, route, hardware = false, transmitting = false, grip = true, generation = 0;   // pinza abierta al iniciar
let lastTick = performance.now(), halted = false, vision = false, showWorkspace = false;
let armActive = false, armBusy = false, armLost = "";   // brazo físico: un único estado, controlado por armToggle
let armSent = null, armMove = null;   // pose que tiene el brazo real (grados) y movimiento sincronizado en curso

async function api(action, data = {}) {
  const r = await fetch("/api",{method:"POST",headers:{"Content-Type":"application/json","X-AGV":"1"},body:JSON.stringify({action,...data})});
  const out = await r.json();
  if (!r.ok) throw Error(out.error);
  return out;
}
const message = text => {$("message").textContent = text;};
function run(fn) {
  return async event => {
    try { await fn(event); message(""); }
    catch(e) { message(e.message); }
  };
}
function table(id,rows) {
  const body=$(id);
  while(body.rows.length>rows.length) body.deleteRow(-1);
  rows.forEach((row,i)=>{
    const tr=body.rows[i]||body.insertRow();
    while(tr.cells.length>row.length) tr.deleteCell(-1);
    row.forEach((value,j)=>{
      const cell=tr.cells[j]||tr.insertCell();
      const text=String(value);
      if(cell.textContent!==text) cell.textContent=text;
    });
  });
}
const matrixText = matrix => matrix.map(row=>row.map(value=>fmt(value,4).padStart(10)).join(" ")).join("\n");
function pushPoint(trace,point) {
  if (!trace.length || Math.hypot(...point.map((x,i)=>x-trace.at(-1)[i]))>0.6) trace.push(point.slice());
  if (trace.length>900) trace.shift();
}
function line(canvas,points,project,color,width=2) {
  if (!points.length) return;
  const ctx=canvas.getContext("2d");
  ctx.beginPath();
  points.forEach((point,i) => {
    const xy=project(point);
    if (i) ctx.lineTo(...xy); else ctx.moveTo(...xy);
  });
  ctx.strokeStyle=color; ctx.lineWidth=width; ctx.stroke();
}
function dot(canvas,point,project,color,radius=5) {
  const ctx=canvas.getContext("2d");
  ctx.beginPath(); ctx.arc(...project(point),radius,0,Math.PI*2); ctx.fillStyle=color;ctx.fill();
}
function grid(canvas,size=46) {
  const ctx=canvas.getContext("2d");
  ctx.clearRect(0,0,canvas.width,canvas.height);
  for(let x=canvas.width/2%size;x<canvas.width;x+=size) line(canvas,[[x,0],[x,canvas.height]],p=>p,"#20343c",1);
  for(let y=canvas.height/2%size;y<canvas.height;y+=size) line(canvas,[[0,y],[canvas.width,y]],p=>p,"#20343c",1);
}
function caption(canvas,text,x=14,y=24) {
  const ctx=canvas.getContext("2d");ctx.font="15px system-ui";ctx.fillStyle="#aec4c8";ctx.fillText(text,x,y);
}
const mapProject = p => [350+p[0]*scale,230-p[1]*scale];
function draw() {
  const measured = hardware && frame.telemetry && frame.observed_points;
  scene.update({pose:measured ? [...frame.telemetry.pose_mm_deg.slice(0,2),rad(frame.telemetry.pose_mm_deg[2])] : pose,
                points:measured ? frame.observed_points : frame.points,
                q:measured ? frame.telemetry.q_deg : q,
                grip:measured ? frame.telemetry.gripper_open : grip,
                baseTrace,measuredBase,armTrace:measured ? measuredArm : armTrace,
                workspace:showWorkspace ? config.workspace : null});
  if ($("panel-trayectorias").hidden) return;
  const map=$("map");
  grid(map,100*scale);
  caption(map,"X →     Y ↑     cuadrícula 100 mm");
  line(map,baseTrace,mapProject,green); line(map,measuredBase,mapProject,amber);
  line(map,waypoints,mapProject,blue);
  waypoints.forEach(p=>dot(map,p,mapProject,blue));
  const [x,y,angle]=pose;
  const shape=[[106,82],[106,-82],[-106,-82],[-106,82],[106,82]].map(([u,v])=>[x+u*Math.cos(angle)-v*Math.sin(angle),y+u*Math.sin(angle)+v*Math.cos(angle)]);
  line(map,shape,mapProject,green,3); line(map,[[x,y],[x+135*Math.cos(angle),y+135*Math.sin(angle)]],mapProject,green,3);
  if(frame.telemetry) dot(map,frame.telemetry.pose_mm_deg,mapProject,amber,6);
  const robot=$("robot"), mode=$("view").value;
  const projection=([a,b,c])=>mode==="xz"?[345+a,385-c]:[345+a,230-b];
  grid(robot);
  caption(robot,mode.toUpperCase()+" · mm");
  line(robot,armTrace,projection,green,2);
  line(robot,measuredArm,projection,amber,2);


  dot(robot,frame.tcp,projection,grip?amber:green,10);
  if(frame.observed_tcp) dot(robot,frame.observed_tcp,projection,amber,7);
}
function render() {
  $("port").disabled=$("ports").disabled=!!frame.connected;   // el puerto se elige solo desconectado
  $("connect").textContent=frame.connected?"Desconectar":"Conectar ESP32";
  ["status","arm"].forEach(id=>$(id).classList.toggle("on",hardware));
  $("status").textContent = frame.connected ? "ESP32 conectado · banco V6" : hardware ? "Teleoperación física habilitada" : frame.ready ? "ESP32 lista · simulación" : frame.connected ? "Puerto abierto · esperando firmware" : "Simulación";
  $("arm").disabled=true;
  $("arm").textContent="Control físico en Motores V6";
  $("pose").textContent="X "+fmt(pose[0])+" mm  Y "+fmt(pose[1])+" mm  ψ "+fmt(pose[2]*180/Math.PI)+"° · Vx/Vy/ω "+frame.body.map(v=>fmt(v)).join(" / ");
  $("tcp").textContent=["X","Y","Z","φ"].map((label,i)=>label+" "+fmt(frame.tcp[i])+(i===3?"°":" mm")).join(" · ");
  const feedback=window.cartSceneFeedback?.();
  table("wheels",names.map((w,i)=>{const r=feedback?.rows?.[w];return [w,feedback?.armed?(r?fmt(r.target*2*Math.PI/60):"—"):fmt(frame.wheel[i]),r?fmt(r.rpm*2*Math.PI/60):"—",config.cpr[w]==null?"Pendiente":fmt(config.cpr[w])+" *"];}));
  const [d,a,b,c,e]=config.dh;
  table("dh",[[1,fmt(q[0]),d,0,90],[2,fmt(q[1]),0,a,0],[3,fmt(q[2]),0,b,0],[4,fmt(q[3]),e,c,0]]);
  $("transform").textContent=matrixText(frame.transform);
  $("jacobian").textContent=matrixText(frame.jacobian);
  $("indices").textContent="κ escalada "+(frame.condition===null?"∞":fmt(frame.condition))+" · Yoshikawa "+fmt(frame.manipulability);
  q.forEach((v,i)=>{
    $("j"+i).value=v; $("j"+i).disabled=hardware;
    const box=$("a"+i); box.disabled=hardware;
    if(document.activeElement!==box) box.value=fmt(v,1);   // no pisar lo que se está escribiendo
  });
  $("grip").textContent=grip?"Cerrar pinza":"Abrir pinza";
  for (const id of ["home","grip","joint","apply","cart","route","map"]) $(id).disabled=hardware;
  pushPoint(baseTrace,pose.slice(0,2)); pushPoint(armTrace,frame.tcp.slice(0,3));
  if(frame.telemetry) {
    pushPoint(measuredBase,frame.telemetry.pose_mm_deg.slice(0,2));
    pushPoint(measuredArm,frame.observed_tcp.slice(0,3));
  }
  if (!$("panel-operacion").hidden || !$("panel-trayectorias").hidden) draw();
}
let gamepadMode = "ARM";
let previousY = false, previousX = false, armLive = false, armGood = null;   // RB: brazo real en vivo
let needLbRelease = true;

function setGamepadMode(mode) {
  if (gamepadMode === mode) return;
  gamepadMode = mode;
  $("gamepadMode").value = mode;
  needLbRelease = true;
  window.dispatchEvent(new CustomEvent("agv-mode-change",{detail:mode}));
}

function getControls() {
  const gamepad=Array.from(navigator.getGamepads?.() || []).find(p=>p?.mapping==="standard");
  const focused=document.hasFocus()&&!document.hidden;
  const pressed=i=>Boolean(gamepad?.buttons[i]?.pressed);
  const lb=pressed(4), y=pressed(3);
  if(focused && y && !previousY) setGamepadMode(gamepadMode==="ARM"?"CART":"ARM");
  previousY=y;
  // RB mantenido (modo Brazo, brazo activo): el brazo real sigue la pose en vivo.
  const rb=Boolean(gamepad&&focused&&pressed(5)&&gamepadMode==="ARM"&&armActive&&!armMove);
  if(rb&&!armLive&&armSent){q=armSent.slice(); armMotion=null; marker=null; armGood=armSent.slice();}   // sin salto: la vista toma la pose real
  armLive=rb;
  if(!gamepad || !focused) needLbRelease=true;
  else if(!lb) needLbRelease=false;
  // RB solo ya habilita los sticks (no hace falta LB): es el modo en vivo del brazo real.
  const active=Boolean(gamepad && focused && ((lb && !needLbRelease) || armLive));
  const rbBlocked=Boolean(gamepad&&focused&&pressed(5)&&gamepadMode==="ARM"&&!armLive);
  $("pad").textContent=gamepad?"Xbox · "+(gamepadMode==="ARM"?"Brazo":"Base")+" · "+
    (armLive?"RB en vivo":rbBlocked?(armActive?"RB: espera a que termine el movimiento":"RB: pulsa Activar brazo primero"):active?"LB activo":"listo"):"Xbox sin detectar";
  $("deadman").textContent=active?"LB activo":lb?"Suelta LB para habilitar":"LB suelto";
  const empty={v:[0,0,0],dq:[0,0,0,0],deadman:false};
  if(!focused) return empty;
  if(active){
    const axis=i=>{
      const value=clamp(gamepad.axes[i]||0,-1,1);
      return Math.sign(value)*Math.max(0,(Math.abs(value)-.15)/.85);
    };
    if(gamepadMode==="ARM"){
      if(pressed(0)) grip=true;
      if(pressed(1)) grip=false;
      // X (con LB): Mover a pose en el brazo real, una vez por pulsación.
      const x=pressed(2);
      if(x && !previousX) armGoToPose().then(()=>message("")).catch(e=>message(e.message));
      previousX=x;
      return {...empty,dq:[21*axis(0),-21*axis(1),21*axis(2),-21*axis(3)],deadman:true};
    }
    return {...empty,v:[-140*axis(1),-140*axis(2),-.9*axis(0)],deadman:true};
  }
  const down=k=>keys.has(k)?1:0;
  return {...empty,v:!hardware&&keys.has(" ") ?
    [140*(down("w")-down("s")),140*(down("a")-down("d")),.9*(down("q")-down("e"))] : empty.v};
}
function plannedVelocity(now) {
  if (!route) return [0,0,0];
  const elapsed=(now-route.time)/1000, u=clamp(elapsed/route.duration,0,1);
  const derivative=30*u*u*(1-u)*(1-u)/route.duration;
  const vx=route.delta[0]*derivative,vy=route.delta[1]*derivative;
  const blend=u**3*(10-15*u+6*u*u);
  pose.splice(0,2,...route.origin.map((v,i)=>v+blend*route.delta[i]));
  if(u===1) {
    pose.splice(0,2,...route.target);
    const next=route.index+1;
    route=null;
    if(next<waypoints.length) startRoute(next,now);
  }
  return [vx*Math.cos(pose[2])+vy*Math.sin(pose[2]),-vx*Math.sin(pose[2])+vy*Math.cos(pose[2]),0];
}
function startRoute(index,time=performance.now()) {
  const target=waypoints[index].slice();
  const delta=target.map((v,i)=>v-pose[i]);
  route={index,time,target,delta,origin:pose.slice(0,2),duration:Math.max(.5,1.875*Math.hypot(...delta)/100)};
}
async function stop() {
  generation++;
  hardware=false; transmitting=false; route=null;armMotion=null;marker=null;halted=true;keys.clear();
  armActive=false; armMove=null;   // Parar: el brazo físico se queda quieto con fuerza (no se suelta)
  await api("stop");
}
async function tick() {
  const started=performance.now(),dt=clamp((started-lastTick)/1000,0,.1);
  lastTick=started;
  try {
    const input=getControls();
    const cartFeedback=window.cartSceneFeedback?.();
    if(!$("panel-motores").hidden){input.v=[0,0,0];input.dq=[0,0,0,0];}
    if(cartFeedback?.armed){route=null;input.v=cartFeedback.v;}
    else if(cartFeedback?.connected && gamepadMode==="CART" && !$("panel-operacion").hidden){input.v=[0,0,0];}
    if(halted&&!input.deadman&&!keys.has(" ")) halted=false;
    if(halted) { input.v=[0,0,0]; input.dq=[0,0,0,0]; input.deadman=false; }
    if(input.v.some(Boolean)) route=null;
    if(input.dq.some(Boolean)) armMotion=null;
    if(armMotion) {
      const i=clamp(Math.round((started-armMotion.start)/1000/armMotion.duration*(armMotion.q.length-1)),0,armMotion.q.length-1);
      q=armMotion.q[i].slice();
      if(i===armMotion.q.length-1) armMotion=null;
    } else {
      q=q.map((value,i)=>clamp(value+dt*input.dq[i],...config.limits[i]));
    }
    const followingRoute=Boolean(route);
    const velocity=followingRoute?plannedVelocity(started):input.v;
    if(!hardware&&!followingRoute) {
      const [vx,vy,w]=velocity, heading=pose[2]+dt*w/2;
      pose[0]+=dt*(vx*Math.cos(heading)-vy*Math.sin(heading));
      pose[1]+=dt*(vx*Math.sin(heading)+vy*Math.cos(heading));pose[2]+=dt*w;
    }
    if(transmitting && (!hardware || !input.deadman)) await api("stop");
    transmitting=hardware&&input.deadman;
    armStep(started);
    if(armLive&&armActive&&!armMove) armSent=q.slice();
    const epoch=generation;
    frame=await api("frame",{q,v:velocity,hardware:transmitting,gripper_open:grip,
                             arm_live:armActive&&Boolean(armSent),arm_q:armSent||q,arm_signs:armSigns(),arm_grip:armGrip()});
    if(epoch===generation) {
      if(hardware&&!frame.ready) await stop();
      if(armLive&&armSent){
        if(frame.arm_note?.startsWith("Pose en choque")&&armGood){armSent=armGood.slice(); q=armGood.slice();}
        else if(!frame.arm_note) armGood=armSent.slice();
      }
      render(); renderArm();
    }
  } catch(e) {
    if(hardware) await stop().catch(()=>{});
    message(e.message);
  } finally { setTimeout(tick,Math.max(5,60-(performance.now()-started))); }
}
// ---- Brazo físico (PCA9685, firmware V7) ----
const ARM_HELP="Activar brazo lleva los servos a la pose inicial (todos en 90°). Elige la pose con los deslizadores, los grados, la IK o la recta y pulsa Mover a pose: todos los servos se mueven a la vez y llegan juntos. Abrir/Cerrar pinza actúa de inmediato.";
const armGrip=()=>["gripOpen","gripClosed"].map((id,i)=>{const v=Number($(id).value);return Number.isFinite(v)&&$(id).value!==""?clamp(v,0,180):config.grip_servo[i];});
const armSigns=()=>[0,1,2,3].map(i=>$("armInv"+i).checked?-1:1);
const armState=async()=>(await api("cart_state")).arm||{};
async function armActivate() {
  armLost=""; await api("arm_on");
  let a={};
  for (let t=0;t<15;t++) {            // esperar ARM,OK,ON y un STATUS fresco (≤1.5 s)
    await new Promise(r=>setTimeout(r,100));
    a=await armState();
    if (a.on&&a.fresh) break;
  }
  if (!a.ok) throw Error("El ESP32 no detecta el PCA9685: revisa SDA (GPIO23), SCL (GPIO13), VCC y GND.");
  if (!a.on) throw Error("El ESP32 no confirmó el encendido de los servos.");
  // Partir de donde reporta el firmware (inversa de servo_angles) e ir a la pose inicial en un movimiento sincronizado.
  const signs=armSigns(), pos=a.pos||[];
  const from=config.home.map((h,i)=>Number.isFinite(pos[i])?clamp(h+(pos[i]-90)*signs[i],...config.limits[i]):h);
  armSent=from; armMove=null; armActive=true;
  if (from.some((v,i)=>Math.abs(v-config.home[i])>0.5)) {
    const out=await api("joint",{q:from,end:config.home});
    armMove={q:out.q,duration:out.duration,start:performance.now()};
  }
}
async function armToggle() {
  if (armBusy) return;
  armBusy=true;
  try { if (armActive) {armActive=false; armMove=null;} else await armActivate(); }
  finally { armBusy=false; }
}
// Movimiento sincronizado: perfil quíntico común (todas las articulaciones salen y llegan juntas), revisado contra choques.
async function armGoToPose() {
  if (!armActive||!armSent) throw Error("Primero pulsa Activar brazo.");
  if (armMove) throw Error("Espera a que termine el movimiento en curso.");
  const target=q.slice();
  if (target.every((v,i)=>Math.abs(v-armSent[i])<0.05)) return;
  const out=await api("joint",{q:armSent,end:target});
  armMove={q:out.q,duration:out.duration,start:performance.now()};
}
function armStep(now) {
  if (!armMove) return;
  const n=armMove.q.length, f=clamp((now-armMove.start)/1000/armMove.duration,0,1);
  armSent=armMove.q[Math.round(f*(n-1))].slice();
  if (f>=1) armMove=null;
}
function renderArm() {
  const a=frame?.arm||{};
  if (armActive && frame?.connected && a.fresh && !a.on) {   // el ESP32 apagó las salidas (p. ej. reinicio por caída de voltaje)
    armActive=false; armMove=null;
    armLost="Los servos se apagaron solos: el ESP32 se reinició o se apagó la fuente. Revisa la alimentación y pulsa Activar brazo.";
  }
  if (armActive && !frame?.connected) {armActive=false; armMove=null;}
  const text=!frame?.connected?"Sin conexión":!a.fresh?"Sin respuesta del brazo (¿firmware V7?)":!a.ok?"PCA9685 no detectado":
    armActive?"Activo · enviando":a.on?"En pausa · con fuerza":"Servos sueltos";
  if($("armState").textContent!==text)$("armState").textContent=text;
  $("armState").classList.toggle("on",armActive);
  const toggle=$("armToggle"), label=armBusy?"Activando…":armActive?"Pausar brazo":"Activar brazo";
  if(toggle.textContent!==label)toggle.textContent=label;
  toggle.setAttribute("aria-pressed",String(armActive));
  toggle.disabled=armBusy||!frame?.connected||!a.fresh||!a.ok;
  const same=armSent&&q.every((v,i)=>Math.abs(v-armSent[i])<0.05);
  $("armGo").disabled=!armActive||Boolean(armMove)||same;
  const progress=armLive?"En vivo (RB): el brazo sigue los sticks":armMove?"Moviendo… "+Math.round(clamp((performance.now()-armMove.start)/1000/armMove.duration,0,1)*100)+" %":
    armActive?(same?"El brazo está en la pose elegida":"Pose elegida distinta: pulsa Mover a pose"):"";
  if($("armProgress").textContent!==progress)$("armProgress").textContent=progress;
  $("armRelease").disabled=!frame?.connected||!a.on;
  const s=frame?.servo, pos=a.pos;
  const servoText=s?"Enviando (°): cint "+s[0]+" · hombro A "+s[1]+" / B "+fmt(180-s[1],1)+" · codo "+s[2]+" · muñeca "+s[3]+" · pinza "+s[4]:
    pos?.length?"Servos ahora (°): cint "+pos[0]+" · hombro A "+pos[1]+" / B "+fmt(180-pos[1],1)+" · codo "+pos[2]+" · muñeca "+pos[3]+" · pinza "+pos[4]:"Servos: —";
  if($("armServo").textContent!==servoText)$("armServo").textContent=servoText;
  const note=armLost||(a.error?"ESP32: "+a.error:"")||frame?.arm_note||ARM_HELP;
  if($("armNote").textContent!==note)$("armNote").textContent=note;
  $("armNote").classList.toggle("warn",note!==ARM_HELP);
  if(document.activeElement!==$("armTrim")&&Number.isFinite(a.trim))$("armTrim").value=a.trim;
}
function goal() {return aim.map(el=>el.value===""?NaN:Number(el.value));}
function checkGoal() {
  const target=goal();
  if(target.some(v=>!Number.isFinite(v))) throw Error("Introduce los cuatro valores de la pose.");
  return target;
}
function convergence(nr,lm) {
  const canvas=$("error");grid(canvas,40);
  const max=Math.max(1,...nr,...lm), width=Math.max(2,nr.length,lm.length)-1;
  const project=([i,y])=>[32+i*(canvas.width-55)/width,canvas.height-27-y/max*(canvas.height-65)];
  line(canvas,nr.map((v,i)=>[i,v]),project,amber);
  line(canvas,lm.map((v,i)=>[i,v]),project,green);
  caption(canvas,"Residual de posición (mm) · NR naranja · LM verde");
  caption(canvas,"Iteraciones →",canvas.width-120,canvas.height-9);
}
async function solveIK(profile) {
  const out=await api("ik",{q,goal:checkGoal(),profile});
  solutions=[...out.branches,{...out.nr,name:"Newton–Raphson"},{...out.lm,name:"Levenberg–Marquardt"}];
  $("ik").textContent=solutions.map(s=>s.name+" · "+s.q.map(x=>fmt(x,1)).join("  ")+" ° · "+fmt(s.error,3)+" mm"+
    (s.history?" · "+fmt(s.pitch_error,2)+"° · "+Math.max(0,s.history.length-1)+" iter.":"")+
    (s.valid?" ✓":s.collision?" · choca con "+s.collision:" · fuera de límites o tolerancia")).join("\n");
  $("solution").replaceChildren(...solutions.filter(s=>s.valid).map(s=>new Option(s.name,solutions.indexOf(s))));
  convergence(out.nr.history,out.lm.history);
  return out;
}
const play = path => {armMotion={...path,start:performance.now()}; marker=null;};
async function loadPorts() {
  const found=await (await fetch("/config")).json();
  const port=$("port"), previous=port.value, labels=found.port_labels||{};
  port.replaceChildren(...(found.ports.length?found.ports.map(p=>new Option(labels[p]||p,p)):[new Option("Sin puertos","")]));
  if(found.ports.includes(previous))port.value=previous;
  $("portHint").textContent=found.serial_available===false ? "PySerial no instalado en este Python." : found.ports.length ? "Detectados: "+found.ports.join(", ") : "Sin puertos detectados. Comprueba USB y Administrador de dispositivos.";
  return found;
}
function activateTab(name, focus=false) {
  if($("tab-"+name).getAttribute("aria-selected")==="true")return;
  window.dispatchEvent(new CustomEvent("agv-tab-change",{detail:name}));
  const tabs=Array.from(document.querySelectorAll("[role=tab]"));
  for(const tab of tabs) {
    const selected=tab.id==="tab-"+name;
    tab.setAttribute("aria-selected",String(selected));
    tab.tabIndex=selected?0:-1;
    $(tab.getAttribute("aria-controls")).hidden=!selected;
    if(selected&&focus) tab.focus();
  }
  if(frame) draw();
}
function configureTabs() {
  const tabs=Array.from(document.querySelectorAll("[role=tab]"));
  tabs.forEach((tab,i)=>{
    tab.onclick=()=>activateTab(tab.id.slice(4));
    tab.onkeydown=event=>{
      const move={ArrowRight:(i+1)%tabs.length,ArrowLeft:(i+tabs.length-1)%tabs.length,Home:0,End:tabs.length-1};
      const next=move[event.key];
      if(next===undefined) return;
      event.preventDefault();
      activateTab(tabs[next].id.slice(4),true);
    };
  });
}
async function init() {
  scene=createRobotScene($("scene"));
  $("gamepadMode").onchange=event=>setGamepadMode(event.target.value);
  configureTabs();
  for(const view of ["orbit","side","top"]) $(view).onclick=()=>scene.vista(view);
  $("zoomIn").onclick=()=>scene.zoom(1.2);
  $("zoomOut").onclick=()=>scene.zoom(1/1.2);
  config=await loadPorts();q=config.home.slice();
  $("baseMatrices").textContent="Chasis → ruedas (mm/s, mm/s, rad/s → rad/s)\n"+matrixText(config.matrix)+
    "\n\nRuedas → chasis (pseudoinversa)\n"+matrixText(config.inverse)+
    "\n\nRadio 24 mm · batalla 190 mm · vía 181.75 mm (ASSY AGV.step) · patrón X supuesto.\n* CPR de banco por mediana, provisionales.";
  config.limits.forEach(([min,max],i)=>{
    const label=document.createElement("label");
    const slider=Object.assign(document.createElement("input"),{id:"j"+i,type:"range",min,max,step:.1,value:q[i]});
    // Campo numérico: escribe los grados y pulsa Enter (o sal del campo). Se recorta a los límites articulares.
    const value=Object.assign(document.createElement("input"),{id:"a"+i,type:"number",min,max,step:"any",
      value:fmt(q[i],1),title:"Grados ("+min+" a "+max+"). Enter para aplicar.","aria-label":"q"+(i+1)+" en grados"});
    label.append("q"+(i+1),slider,value);$("joints").append(label);
    slider.oninput=()=>{if(hardware)return; marker ||= q.slice(); armMotion=null; q[i]=Number(slider.value);};
    value.onchange=()=>{
      const typed=Number(value.value);
      if(hardware||value.value===""||!Number.isFinite(typed)){value.value=fmt(q[i],1);return;}
      marker ||= q.slice(); armMotion=null; q[i]=clamp(typed,min,max); value.value=fmt(q[i],1);
    };
    value.onkeydown=event=>{if(event.key==="Enter")value.blur();};
  });
  ["X mm","Y mm","Z mm","φ °"].forEach((name,i)=>{
    const label=document.createElement("label");
    const input=Object.assign(document.createElement("input"),{type:"number",step:"any",value:[230,0,80,-60][i]});
    label.append(name,input);$("goal").append(label);aim.push(input);
  });
  $("ports").onclick=run(loadPorts);
  $("connect").onclick=run(async()=>{
    if(frame?.connected) {await stop();await api("disconnect");return;}
    if(!$("port").value)throw new Error("Elige un puerto de la lista.");await api("connect",{port:$("port").value});
  });
  $("stop").onclick=run(stop);
  $("home").onclick=()=>{if(hardware)return;armMotion=null;marker=null;q=config.home.slice();};
  $("grip").onclick=()=>{if(!hardware)grip=!grip;};
  const clearTraces=()=>{baseTrace=[];armTrace=[];measuredBase=[];measuredArm=[];};
  $("clear").onclick=clearTraces;
  $("clearScene").onclick=clearTraces;
  ["q1","q2","q3","q4"].forEach((name,i)=>{
    const label=document.createElement("label"); label.className="check";
    label.append(Object.assign(document.createElement("input"),{type:"checkbox",id:"armInv"+i,checked:config.servo_sign?.[i]===-1}),name);
    $("armSigns").append(label);
  });
  $("armToggle").onclick=run(armToggle);
  $("armRelease").onclick=run(async()=>{armActive=false;armMove=null;armLost="";await api("arm_off");});
  $("armGo").onclick=run(armGoToPose);
  $("gripOpen").value=config.grip_servo[0]; $("gripClosed").value=config.grip_servo[1];
  $("armTrimSet").onclick=run(()=>api("arm_trim",{trim:Number($("armTrim").value)}));
  $("workspace").onclick=()=>{
    showWorkspace=!showWorkspace;
    scene.zoom(showWorkspace?.6:1/.6);   // alejar para que quepa todo el alcance (~340 mm)
    $("workspace").textContent=showWorkspace?"Ocultar área de trabajo":"Área de trabajo";
    $("workspace").setAttribute("aria-pressed",String(showWorkspace));
  };   // mismo botón en la pestaña Operación (vista 3D)
  $("clearRoute").onclick=()=>{waypoints=[];route=null;$("waypoints").textContent="0 puntos";};
  $("map").onclick=event=>{
    if(hardware||route||waypoints.length>=30) return;
    const box=$("map").getBoundingClientRect();
    waypoints.push([((event.clientX-box.left)*700/box.width-350)/scale,(230-(event.clientY-box.top)*460/box.height)/scale]);
    $("waypoints").textContent=waypoints.length+(waypoints.length===1?" punto":" puntos");
  };
  $("route").onclick=()=>{if(waypoints.length&&!hardware)startRoute(0);};
  $("joint").onclick=run(async()=>{
    if(!marker)throw Error("Mueve primero un deslizador para fijar la pose final.");
    const start=marker.slice(),end=q.slice();
    play(await api("joint",{q:start,end}));
  });
  $("solve").onclick=run(()=>solveIK());
  $("apply").onclick=run(async()=>{
    const item=solutions[$("solution").value];
    if(!item?.valid)throw Error("Resuelve la IK y selecciona una solución admisible.");
    play(await api("joint",{q,end:item.q}));
    activateTab("operacion");
  });
  $("cart").onclick=run(async()=>{
    play(await solveIK("cartesian"));
    activateTab("operacion");
  });
  $("cameraProfile").onchange=()=>{
    const profile=$("cameraProfile").value;
    if(profile!=="local"){
      $("targetId").value=profile==="equipo"?3:5;
      $("dictionary").value="4X4_50";
      $("markerSize").value=50;
    }
    $("calibrationNote").textContent=profile==="equipo"?
      "Intrínsecos del equipo para 320 × 240. Selecciona este perfil para su cámara y confirma el lado impreso de 50 mm.":
      profile==="local"?"Usa camara_calibrada.json si está disponible.":"Ajusta el lado según tu marcador impreso.";
  };
  const video=$("stream"), cameraStatus=$("cameraStatus");
  let cameraRun=0, streamTimer;
  function cancelCameraLoad() {
    clearTimeout(streamTimer);
    video.onload=video.onerror=null;
    video.removeAttribute("src");
    video.hidden=true;
    vision=false;
    return ++cameraRun;
  }
  $("camera").onsubmit=run(async event=>{
    event.preventDefault();
    const id=cancelCameraLoad();
    const url=$("url").value;
    await api("camera_stop");
    const source=await api("camera_url",{url});
    if(id!==cameraRun) return;
    cameraStatus.textContent="Abriendo "+source.url+"…";
    const fallback=async()=>{
      if(id!==cameraRun) return;
      clearTimeout(streamTimer);
      video.onload=video.onerror=null;
      video.removeAttribute("src");
      cameraStatus.textContent="MJPEG sin respuesta · probando capturas JPEG…";
      try {
        await api("camera_preview",{url});
        if(id===cameraRun) vision=true;
      } catch(e) {
        if(id===cameraRun) cameraStatus.textContent=e.message;
      }
    };
    video.onload=()=>{
      if(id!==cameraRun) return;
      clearTimeout(streamTimer);
      video.hidden=false;
      cameraStatus.textContent="Flujo MJPEG activo.";
    };
    video.onerror=fallback;
    streamTimer=setTimeout(fallback,3500);
    video.src=source.url;
  });
  $("detect").onclick=run(async()=>{
    const id=cancelCameraLoad();
    await api("camera_stop");
    try {
      await api("camera",{url:$("url").value, target:$("targetId").valueAsNumber,
        dictionary:$("dictionary").value, marker_mm:$("markerSize").valueAsNumber,
        profile:$("cameraProfile").value==="equipo"?"equipo":"local"});
      if(id===cameraRun) vision=true;
    } catch(e) {
      if(id===cameraRun) cameraStatus.textContent=e.message;
    }
  });
  $("cameraStop").onclick=run(async()=>{
    cancelCameraLoad();
    await api("camera_stop");
    cameraStatus.textContent="Cámara cerrada.";
  });
  $("url").addEventListener("input",()=>{
    $("flash").setAttribute("aria-pressed","false");
    $("flash").textContent="Flash";
    $("flashStatus").hidden=true;
  });
  $("flash").onclick=async()=>{
    const button=$("flash"), status=$("flashStatus"), address=$("url").value;
    button.disabled=true;
    status.hidden=false;
    status.textContent="Consultando el flash…";
    try {
      const config=await api("camera_url",{url:address});
      const cameraOrigin=new URL(config.snapshot).origin;
      const read=async path=>{
        const res=await fetch(cameraOrigin+path,{cache:"no-store",signal:AbortSignal.timeout(2500)});
        if(!res.ok) throw Error("La cámara respondió con HTTP "+res.status+".");
        return res;
      };
      const state=await (await read("/status")).json();
      if(!Number.isInteger(state.led_intensity)||state.led_intensity<0)
        throw Error("El firmware de esta cámara no reporta un flash disponible.");
      if($("url").value!==address) return;
      const enabled=state.led_intensity===0;
      await read("/control?var=led_intensity&val="+(enabled?40:0));
      if($("url").value!==address) return;
      button.setAttribute("aria-pressed",String(enabled));
      button.textContent=enabled?"Apagar flash":"Encender flash";
      status.textContent=enabled?"Flash habilitado para video o capturas.":"Flash apagado.";
    } catch(e) {
      if($("url").value===address) status.textContent="No se pudo controlar el flash. "+e.message;
    } finally {
      button.disabled=false;
    }
  };
  async function cameraFrame() {
    const id=cameraRun;
    try {
      if(vision) {
        const info=await (await fetch("/camera")).json();
        if(id===cameraRun && vision) {
          cameraStatus.textContent=info.status;
          video.hidden=!info.frame;
          if(info.frame) video.src="/camera.jpg?t="+Date.now();
        }
      }
    } catch(e) { if(id===cameraRun && vision) cameraStatus.textContent=e.message; }
    finally {setTimeout(cameraFrame,150);}
  }
  cameraFrame();
  window.addEventListener("keydown",event=>{
    if(/INPUT|SELECT|BUTTON/.test(event.target.tagName))return;
    const k=event.key.toLowerCase();
    if(k===" ")event.preventDefault();
    keys.add(k);
  });
  window.addEventListener("keyup",event=>keys.delete(event.key.toLowerCase()));
  window.addEventListener("blur",()=>{keys.clear();if(hardware)stop().catch(()=>{});});
  document.addEventListener("visibilitychange",()=>{if(document.hidden&&hardware)stop().catch(()=>{});});
  tick();
}
init().catch(e=>message(e.message));






