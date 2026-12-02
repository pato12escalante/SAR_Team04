/* Fixed-reference V6 bench control. Browser lease + ESP32 watchdog. */
(() => {
const el=id=>document.getElementById(id), panel=el('panel-motores');
let state=null, held=null, token=null, busy=false, epoch=0, xboxRelease=true, source=null, releasing=false, accepted=false, padWasConnected=false;
const safe=()=>el('cartSafe').checked;
const permittedTab=()=>!panel.hidden||!el('panel-operacion').hidden;
const visible=()=>permittedTab()&&!document.hidden&&document.hasFocus();
const patterns={forward:[1,1,1,1],back:[-1,-1,-1,-1],right:[1,-1,-1,1],left:[-1,1,1,-1],cw:[1,-1,1,-1],ccw:[-1,1,-1,1],ne:[1,0,0,1],nw:[0,1,1,0],se:[0,-1,-1,0],sw:[-1,0,0,-1]};
const say=s=>el('cartNotice').textContent=s;
async function call(action,data={}) {return api('cart_'+action,data);}
function render(s){state=s;el('opCartState').textContent=(s.fault?'FAULT':s.armed?'Banco habilitado':s.connected?'Banco deshabilitado':'Simulación')+' · '+(el('gamepadMode').value==='CART'?'Base':'Brazo')+' · '+(s.active?'Movimiento activo':s.idle?'Reposo':'Espera reposo');el('cartState').textContent=(s.fault?'FAULT':s.ready?'READY':s.connected?'Esperando V6':'Desconectado')+' · modo '+s.mode+' · '+(s.armed?'habilitado':'deshabilitado')+(s.active?' · heartbeat activo':'');
 table('cartRows',names.map(w=>{let r=s.rows[w];return r?[w,...['target','ramp','rpm','raw','pwm'].map(k=>fmt(r[k])),r.invalid,r.verified?'Sí':'No']:[w,'—','—','—','—','—','—','Sin datos recientes'];}));
 const log=el('cartLog'), text=s.events.join('\n');if(log.textContent!==text){log.textContent=text;log.scrollTop=log.scrollHeight;}
 el('cartArm').disabled=s.armed||!s.idle||!s.verified||!safe();el('cartOpen').disabled=!s.idle||!safe();
 // Solo se habilita el Verify cuyo signo coincide con lo que midió el encoder durante el Open-loop.
 const sg=s.signs||[], tested=s.open_test, one=sg.length===1?sg[0]:null;
 el('cartPlus').disabled=!s.idle||!safe()||one!==1; el('cartMinus').disabled=!s.idle||!safe()||one!==-1;
 const signText=!tested?'':sg.length===0?`${tested}: sin signo medido (¿giró la rueda?). Repite Open-loop.`:sg.length>1?`${tested}: signo inestable (+ y −). Repite Open-loop.`:`${tested}: signo medido ${one>0?'+1':'−1'} → pulsa Verify ${one>0?'+1':'−1'} cuando se detenga.`;
 if(el('cartSign').textContent!==signText)el('cartSign').textContent=signText;
 el('cartReset').disabled=!s.fault;
 document.querySelectorAll('[data-dir]').forEach(b=>b.disabled=!(s.armed&&s.idle&&safe())&&!held);
 if(s.fault){held=null;token=null;source=null;xboxRelease=true;accepted=false;say(s.fault);}
}
async function halt(){epoch++;held=null;token=null;source=null;xboxRelease=true;accepted=false;try{render(await call('stop'));}catch(e){say(e.message+' · desconecta potencia si es necesario.');}}
async function release(){if(!held||releasing)return;if(!accepted){await halt();return;}const old=token;epoch++;held=null;token=null;source=null;accepted=false;releasing=true;xboxRelease=true;try{render(await call('release',{token:old,safe:safe()}));}catch(e){await halt();}finally{releasing=false;}}
async function start(direction,kind){if(busy||releasing||held||!visible()||!safe()||!state?.armed||!state.idle||performance.now()-lastData>=450)return;const speed=Number(el('cartSpeed').value);if(!Number.isFinite(speed)||speed<25||speed>35){say('Selecciona 25–35 RPM.');return;}
 const id=++epoch;token=crypto.randomUUID();held=direction;source=kind;accepted=false;busy=true;try{const s=await call('start',{token,direction,rpm:speed,safe:true});if(id!==epoch){await halt();return;}accepted=true;render(s);}catch(e){say(e.message);await halt();}finally{busy=false;}}
function xbox(){
 const p=Array.from(navigator.getGamepads?.()||[]).find(g=>g?.mapping==='standard');
 const lb=!!p?.buttons[4]?.pressed, lt=p?.buttons[6]?.value||0, rt=p?.buttons[7]?.value||0;
 const axes=[-(p?.axes[1]||0),p?.axes[0]||0,p?.axes[2]||0], base=el('gamepadMode').value==='CART';
 const i=axes.map(Math.abs).indexOf(Math.max(...axes.map(Math.abs))), a=axes[i];
 const direction=lt>.55&&rt>.55?null:rt>.55?'cw':lt>.55?'ccw':Math.abs(a)<.55?null:[['forward','back'],['cw','ccw'],['right','left']][i][a>0?0:1];
 const text=p?`Xbox conectado · LB ${lb?'activo':'suelto'} | LX ${fmt(p.axes[0]||0)} LY ${fmt(p.axes[1]||0)} RX ${fmt(p.axes[2]||0)} RY ${fmt(p.axes[3]||0)} | LT ${fmt(lt)} RT ${fmt(rt)} | ${direction||'neutral'}`:'Xbox sin detectar';
 for(const id of ['padLiveXbox','padLiveMotor']){const x=el(id);if(x.textContent!==text)x.textContent=text;}
 if(permittedTab())el('pad').textContent=p?`Xbox · ${base?'Base':'Brazo'} · ${lb?'LB activo':'listo'}`:'Xbox sin detectar';
 if(!p){if(padWasConnected&&(source==='xbox'||state?.armed))halt();padWasConnected=false;xboxRelease=true;return;}padWasConnected=true;
 if(!visible()||!safe()){xboxRelease=true;if(source==='xbox')halt();return;}
 if(!base){xboxRelease=true;if(source==='xbox')release();return;}
 if(!lb){if(source==='xbox'){release();return;}if(!direction&&!busy&&!releasing)xboxRelease=false;return;}
 if(source==='xbox'){if(direction!==held)release();return;}
 if(!xboxRelease&&direction&&state?.armed&&state.idle&&!busy&&!releasing){xboxRelease=true;start(direction,'xbox');}
 else if(direction&&(!state?.idle||!state?.armed))xboxRelease=true;
}
async function loop(){try{xbox();if(permittedTab()){if(!busy&&!releasing){busy=true;try{if(held&&(!visible()||!safe()))await halt();else if(held)render(await call('hold',{token,safe:true}));else render(await call('state'));}catch(e){say(e.message);if(held)await halt();}finally{busy=false;}}}else if(held||state?.armed||state?.mode===1)await halt();}finally{setTimeout(loop,65);}}
for(const b of document.querySelectorAll('[data-dir]')){b.addEventListener('pointerdown',e=>{if(e.button!==0)return;e.preventDefault();b.setPointerCapture(e.pointerId);start(b.dataset.dir,'pointer');});b.addEventListener('pointerup',()=>{if(source==='pointer')release();});for(const ev of ['pointercancel','lostpointercapture'])b.addEventListener(ev,()=>{if(source==='pointer')halt();});}
function bind(id,action,args=()=>({})){el(id).onclick=async()=>{try{render(await call(action,args()));say('');}catch(e){say(e.message);}};}
bind('cartArm','arm',()=>({safe:safe()}));bind('cartStatus','status');bind('cartOpen','open',()=>({wheel:el('cartWheel').value,safe:safe()}));bind('cartPlus','verify',()=>({wheel:el('cartWheel').value,sign:1,safe:safe()}));bind('cartMinus','verify',()=>({wheel:el('cartWheel').value,sign:-1,safe:safe()}));
el('cartReset').onclick=async()=>{if(!confirm('¿Motores físicamente detenidos y causa del fallo investigada?'))return;try{render(await call('reset',{stationary:true}));}catch(e){say(e.message);}};
for(const id of ['cartStop','cartStop2'])el(id).onclick=halt;
el('cartSafe').onchange=()=>{if(!safe())halt();};window.addEventListener('blur',()=>{if(held||state?.armed||state?.mode===1)halt();});document.addEventListener('visibilitychange',()=>{if(document.hidden&&(held||state?.armed||state?.mode===1))halt();});el('stop').addEventListener('click',halt);window.addEventListener('pagehide',()=>{fetch('/api',{method:'POST',headers:{'Content-Type':'application/json','X-AGV':'1'},body:JSON.stringify({action:'cart_stop'}),keepalive:true}).catch(()=>{});});

window.addEventListener('agv-tab-change',e=>{
 xboxRelease=true;
 const allowed=['operacion','motores'].includes(e.detail);
 if(!allowed){if(held||state?.armed||state?.mode===1||busy&&source)halt();return;}
 if(state?.mode===1){halt();return;}
 if(held)release();
});
window.addEventListener('agv-mode-change',()=>{xboxRelease=true;if(held)release();});
el('opCartStop').onclick=halt;
// Estimate motion along the accepted command using only the enabled encoder readings.
// The absent fourth wheel is NOT a measured wheel; this is a visualization, not odometry.
window.cartSceneFeedback=()=>{
 const live=state?.connected&&state?.ready&&!state.fault&&performance.now()-lastData<450;
 const rows=live?state.rows:null;
 const p=patterns[held];
 let v=[0,0,0];
 if(rows&&state.armed&&state.active&&accepted&&p&&names.slice(0,3).every(w=>rows[w])){
  const active=p.slice(0,3).map((x,i)=>x?i:-1).filter(i=>i>=0);
  const rpm=active.length?Math.max(0,Math.min(40,active.reduce((a,i)=>a+p[i]*rows[names[i]].rpm,0)/active.length)):0;
  const w=p.map(x=>x*rpm*2*Math.PI/60);
  v=[24*(w[0]+w[1]+w[2]+w[3])/4,24*(-w[0]+w[1]+w[2]-w[3])/4,24*(-w[0]+w[1]-w[2]+w[3])/(4*167.175)];
 }
 return {connected:!!state?.connected,armed:!!state?.armed,active:!!state?.active,rows,v};
};

const canvas=el('cartView'),ctx=canvas.getContext('2d'), phases=[0,0,0,0];let lastFrame=performance.now(), lastData=0;
const originalRender=render; render=function(s){lastData=performance.now();originalRender(s);};
function draw(now){const dt=Math.min(.05,(now-lastFrame)/1000);lastFrame=now;if(!panel.hidden){
 const fresh=state?.ready&&!state.fault&&now-lastData<450;
 ctx.clearRect(0,0,640,310);ctx.fillStyle='#101d24';ctx.fillRect(0,0,640,310);
 ctx.fillStyle='#283e47';ctx.strokeStyle='#7094a4';ctx.lineWidth=2;ctx.beginPath();ctx.roundRect(235,35,170,235,10);ctx.fill();ctx.stroke();
 ctx.font='14px sans-serif';ctx.textAlign='center';ctx.fillStyle='#dce9ed';ctx.fillText('↑ FRONT',320,22);
 const arrows={forward:'↑',back:'↓',left:'←',right:'→',cw:'↻',ccw:'↺',ne:'↗',nw:'↖',se:'↘',sw:'↙'};
 ctx.font='58px sans-serif';ctx.fillStyle='#83e7c8';ctx.fillText(fresh&&held?arrows[held]||'–':'–',320,155);ctx.font='14px sans-serif';ctx.fillText(fresh&&held?'Consigna: '+held:'Sin consigna activa',320,188);
 names.forEach((w,i)=>{const r=fresh?state.rows[w]:null, rpm=r?.rpm??0,x=i%2?405:175,y=i<2?42:192;phases[i]=(phases[i]+rpm*dt*1.8)%20;
 ctx.fillStyle=i===3?'#68747a':!r?'#59636a':Math.abs(rpm)<.5?'#52646c':rpm>0?'#288d70':'#af7e3c';ctx.beginPath();ctx.roundRect(x,y,60,70,8);ctx.fill();ctx.save();ctx.clip();ctx.strokeStyle='#ffffff66';ctx.lineWidth=4;
 for(let k=-3;k<6;k++){let off=k*20+phases[i];ctx.beginPath();ctx.moveTo(x+3,y+off);ctx.lineTo(x+57,y+off+(i===0||i===3?24:-24));ctx.stroke();}ctx.restore();ctx.fillStyle='#fff';ctx.font='29px sans-serif';ctx.fillText(!r||Math.abs(rpm)<.5?'–':rpm>0?'↑':'↓',x+30,y+45);
 ctx.fillStyle='#dce9ed';ctx.font='bold 16px sans-serif';let tx=i%2?520:120;ctx.fillText(w,tx,y+25);ctx.font='14px sans-serif';ctx.fillText(i===3?'OFF':r?fmt(rpm)+' RPM':'—',tx,y+47);});
 ctx.font='13px sans-serif';ctx.fillStyle='#9eb3bc';ctx.fillText('Dirección teórica · no posición medida',320,294);
 }requestAnimationFrame(draw);}requestAnimationFrame(draw);
loop();
})();
