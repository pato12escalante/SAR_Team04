"use strict";

window.createRobotScene = function createRobotScene(canvas) {
  const ctx = canvas.getContext("2d");
  const add = (a,b) => a.map((v,i) => v+b[i]);
  const sub = (a,b) => a.map((v,i) => v-b[i]);
  const mul = (a,s) => a.map(v => v*s);
  const dot = (a,b) => a.reduce((n,v,i) => n+v*b[i],0);
  const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const unit = a => mul(a,1/(Math.hypot(...a)||1));
  const steel = [193,207,213], dark = [39,51,58], gold = [222,166,66];
  const red = [148,64,58], metal = [136,154,163];
  const light = unit([-0.5,-0.8,1.45]);
  const ARM = window.ARM_MESH;
  if (!ARM) console.warn("brazo_mesh.js no cargado: el brazo no se dibuja.");
  const palette = {servo:[52,60,68], gear:gold, metal, finger:red, body:steel};
  const FINGER_TRAVEL = ARM ? Math.max(0,(ARM.jaw_gap_mm-10)/2) : 0;   // cerrada ≈ 10 mm entre dedos
  const meshes = ARM ? ARM.links.map(link=>link.map(part=>{
    const v=Float32Array.from(part.v,x=>x*ARM.scale);
    let side=0; for(let i=2;i<v.length;i+=3) side+=v[i];
    return {v, rgb:palette[part.color]||steel, side};
  })) : [];
  function dhFrames(qDeg) {
    const {d1,a2,a3,a4,d4}=ARM?ARM.dh:{d1:0,a2:0,a3:0,a4:0,d4:0};
    const rows=[[d1,0,Math.PI/2],[0,a2,0],[0,a3,0],[d4,a4,0]];
    let T=[1,0,0,0, 0,1,0,0, 0,0,1,0];
    const out=[T];
    rows.forEach(([d,a,alpha],i)=>{
      const t=qDeg[i]*Math.PI/180, c=Math.cos(t), s=Math.sin(t), ca=Math.cos(alpha), sa=Math.sin(alpha);
      const A=[c,-s*ca,s*sa,a*c, s,c*ca,-c*sa,a*s, 0,sa,ca,d];
      const R=new Array(12);
      for(let r=0;r<3;r++) for(let k=0;k<4;k++)
        R[4*r+k]=T[4*r]*A[k]+T[4*r+1]*A[4+k]+T[4*r+2]*A[8+k]+(k===3?T[4*r+3]:0);
      T=R; out.push(T);
    });
    return out;
  }
  const settings = {yaw:-0.95,pitch:0.41,zoom:1};
  let pointer = null;
  let last;
  let pending = false;

  function invalidate() {
    if (pending || !last) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      if (canvas.clientWidth) draw(last);
    });
  }
  function vista(name) {
    const views = {orbit:[-0.95,0.41], side:[-Math.PI/2,0.04], top:[-Math.PI/2,Math.PI/2]};
    [settings.yaw,settings.pitch] = views[name];
    if (name==="orbit") settings.zoom=1;
    invalidate();
  }
  function zoom(factor) {
    settings.zoom = Math.max(.42,Math.min(3.6,settings.zoom*factor));
    invalidate();
  }
  canvas.addEventListener("pointerdown", event => {
    if (event.button!==0 || pointer) return;
    pointer={id:event.pointerId,x:event.clientX,y:event.clientY};
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener("pointermove", event => {
    if (!pointer || pointer.id!==event.pointerId) return;
    settings.yaw -= (event.clientX-pointer.x)*.009;
    settings.pitch = Math.max(.025,Math.min(Math.PI/2,settings.pitch+(event.clientY-pointer.y)*.008));
    pointer={id:event.pointerId,x:event.clientX,y:event.clientY};
    invalidate();
  });
  canvas.addEventListener("lostpointercapture", () => { pointer=null; });
  canvas.addEventListener("wheel", event => {
    event.preventDefault();
    zoom(Math.exp(-event.deltaY*.0013));
  }, {passive:false});

  function draw(state) {
    const {pose,points,q,grip,baseTrace,measuredBase,armTrace,workspace}=state;
    const [x,y,heading]=pose;
    const {yaw,pitch}=settings;
    const screenRight=[-Math.sin(yaw),Math.cos(yaw),0];
    const eye=[Math.cos(yaw)*Math.cos(pitch),Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch)];
    const up=cross(eye,screenRight);
    const target=[x,y,140];
    const factor=settings.zoom*1.4;
    const project = p => {
      const offset=sub(p,target);
      return [canvas.width*.50+dot(offset,screenRight)*factor,canvas.height*.49-dot(offset,up)*factor];
    };
    const ch=Math.cos(heading),sh=Math.sin(heading);
    const world=([a,b,c])=>[x+a*ch-b*sh,y+a*sh+b*ch,c];
    // Pie de la cintura según ASSY AGV.step: 40 mm al frente del centro, 60 mm sobre el suelo.
    const arm=p=>world(add(p,[40,0,60]));
    const faces=[];

    function face(vertices, center, color, outline=false) {
      const surface=mul(vertices.reduce(add,[0,0,0]),1/vertices.length);
      let normal=unit(cross(sub(vertices[1],vertices[0]),sub(vertices[2],vertices[0])));
      if(dot(normal,sub(surface,center))<0) normal=mul(normal,-1);
      if(dot(normal,eye)<=1e-7) return;
      const strength=.60+.40*Math.max(0,dot(normal,light));
      faces.push({vertices,depth:dot(sub(surface,target),eye),
                  shade:"rgb("+color.map(v=>Math.round(v*strength)).join(",")+")",outline});
    }
    // Triángulo de malla CAD: normal por orden de vértices (exterior en sentido antihorario).
    function triangle(a,b,c,color) {
      const normal=unit(cross(sub(b,a),sub(c,a)));
      if(dot(normal,eye)<=1e-7) return;
      const strength=.55+.45*Math.max(0,dot(normal,light));
      const center=[(a[0]+b[0]+c[0])/3,(a[1]+b[1]+c[1])/3,(a[2]+b[2]+c[2])/3];
      faces.push({vertices:[a,b,c],depth:dot(sub(center,target),eye),
                  shade:"rgb("+Math.round(color[0]*strength)+","+Math.round(color[1]*strength)+","+Math.round(color[2]*strength)+")",outline:false});
    }
    function block(center,axes,dimensions,color) {
      const [u,v,w]=axes.map((a,i)=>mul(a,dimensions[i]/2));
      const p=(a,b,c)=>add(add(add(center,mul(u,a)),mul(v,b)),mul(w,c));
      const vtx=[p(-1,-1,-1),p(1,-1,-1),p(1,1,-1),p(-1,1,-1),p(-1,-1,1),p(1,-1,1),p(1,1,1),p(-1,1,1)];
      for (const indices of [[0,1,2,3],[4,5,6,7],[0,1,5,4],[1,2,6,5],[2,3,7,6],[3,0,4,7]]) {
        face(indices.map(i=>vtx[i]),center,color,true);
      }
    }
    function tube(a,b,r,color,count=18) {
      const axis=unit(sub(b,a)), center=mul(add(a,b),.5);
      const first=mul(unit(cross(axis,Math.abs(axis[2])>.8?[1,0,0]:[0,0,1])),r);
      const second=cross(axis,first);
      const ring=Array.from({length:count},(_,i)=>{
        const t=i*2*Math.PI/count;
        return add(mul(first,Math.cos(t)),mul(second,Math.sin(t)));
      });
      const low=ring.map(v=>add(a,v)), high=ring.map(v=>add(b,v));
      face(low,center,color,true);
      face(high,center,color,true);
      for(let i=0;i<count;i++){
        const j=(i+1)%count;
        face([low[i],low[j],high[j],high[i]],center,color);
      }
    }
    function stroke(points, color, width=1) {
      if (points.length<2) return;
      ctx.beginPath();
      ctx.moveTo(...project(points[0]));
      for(const p of points.slice(1)) ctx.lineTo(...project(p));
      ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke();
    }

    const gradient=ctx.createLinearGradient(0,0,0,canvas.height);
    gradient.addColorStop(0,"#172831"); gradient.addColorStop(1,"#101b22");
    ctx.fillStyle=gradient;ctx.fillRect(0,0,canvas.width,canvas.height);
    const startX=Math.round(x/50)*50,startY=Math.round(y/50)*50;
    for(let i=-16;i<=16;i++){
      const gx=startX+i*50,gy=startY+i*50;
      stroke([[gx,startY-800,0],[gx,startY+800,0]],gx%250===0?"#3a4d57":"#263940");
      stroke([[startX-800,gy,0],[startX+800,gy,0]],gy%250===0?"#3a4d57":"#263940");
    }
    stroke(baseTrace.map(([a,b])=>[a,b,1]),"#83e7c8",2);
    stroke(measuredBase.map(([a,b])=>[a,b,1]),"#ffb96e",2);

    const axes=[[ch,sh,0],[-sh,ch,0],[0,0,1]];
    // Chasis según ASSY AGV.step (suelo en z = 0): cuerpo 250 × 150, placa superior y bloque trasero.
    block(world([0,0,31]),axes,[250,150,50],steel);
    block(world([0,0,58]),axes,[250,150,4],[219,228,229]);
    block(world([-100,0,82.5]),axes,[50,90,45],dark);
    for(const sx of [-1,1]) for(const sy of [-1,1]){
      const u=sx*95,v=sy*91;
      tube(world([u,v-9,24]),world([u,v+9,24]),22,dark,18);
      tube(world([u,v-10,24]),world([u,v+10,24]),15,gold,18);
      tube(world([u,v-11,24]),world([u,v+11,24]),6,metal,14);
      for(let i=0;i<8;i++){
        const t=i*Math.PI/4, a=Math.cos(t), c=Math.sin(t);
        const offset=5*sx*sy;
        tube(world([u+20*a-c*offset,v-6,24+20*c+a*offset]),
             world([u+20*a+c*offset,v+6,24+20*c-a*offset]),4.1,gold,8);
      }
    }
    // Brazo: mallas de ASSY BRAZO.step, cada eslabón en su marco DH (ver brazo_mesh.js).
    const linkFrames=dhFrames(q);
    const toWorld=(T,p)=>arm([T[0]*p[0]+T[1]*p[1]+T[2]*p[2]+T[3],
                              T[4]*p[0]+T[5]*p[1]+T[6]*p[2]+T[7],
                              T[8]*p[0]+T[9]*p[1]+T[10]*p[2]+T[11]]);
    meshes.forEach((link,k)=>{
      const T=linkFrames[Math.min(k,4)];
      for(const part of link){
        // Dedos (eslabones 5 y 6): abiertos = pose CAD; cerrados = desplazados hacia el centro sobre z4.
        const shift=k>=5&&!grip?-Math.sign(part.side)*FINGER_TRAVEL:0;
        const v=part.v, n=v.length, w=new Array(n/3);
        for(let i=0;i<n;i+=3) w[i/3]=toWorld(T,[v[i],v[i+1],v[i+2]+shift]);
        for(let i=0;i<w.length;i+=3) triangle(w[i],w[i+1],w[i+2],part.rgb);
      }
    });
    const tcp=toWorld(linkFrames[4],[0,0,0]);

    stroke(armTrace.map(arm),"#83e7c8",2);
    faces.sort((a,b)=>a.depth-b.depth);
    for(const {vertices,shade,outline} of faces){
      ctx.beginPath();ctx.moveTo(...project(vertices[0]));
      for(const p of vertices.slice(1))ctx.lineTo(...project(p));
      ctx.closePath();
      ctx.fillStyle=shade;ctx.fill();
      ctx.strokeStyle=outline?"#1d292e":shade;ctx.lineWidth=outline?.9:.75;ctx.stroke();
    }
    // Área de trabajo del TCP (marco del brazo): verde = alcanzable sin choque, rojo = chocaría.
    if(workspace){
      const dots=(list,color,size)=>{ctx.fillStyle=color;for(const p of list){const [u,v]=project(arm(p));ctx.fillRect(u-size/2,v-size/2,size,size);}};
      dots(workspace.ok,"rgba(110,240,190,.55)",3.2);
      dots(workspace.hit,"rgba(255,80,70,.9)",4);
    }
    const tip=project(tcp);
    ctx.beginPath();ctx.arc(...tip,4,0,2*Math.PI);ctx.fillStyle="#83e7c8";ctx.fill();
    ctx.font="14px system-ui";ctx.fillText("TCP",tip[0]+8,tip[1]-7);
    ctx.fillStyle="#a9c1c7";ctx.fillText("Vista 3D · mm",19,29);
  }
  return {vista,zoom,update(state) {last=state;invalidate();}};
};

