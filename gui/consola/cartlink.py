"""V6 USB protocol (base en banco) + brazo V7 por PCA9685 (líneas ARM,... del firmware CartPI_V7_Brazo)."""
import time, math, csv, io, socket
from collections import deque
try:
    import serial
    from serial.tools import list_ports
except ImportError:
    serial = list_ports = None
WHEELS=('DI','DD','TI','TD')
OPEN_PWM=40   # % de la prueba Open-loop (máximo del firmware: MAX_PWM=40)
PATTERNS={'forward':(1,1,1,1),'back':(-1,-1,-1,-1),'right':(1,-1,-1,1),'left':(-1,1,1,-1),'cw':(1,-1,1,-1),'ccw':(-1,1,-1,1),'ne':(1,0,0,1),'nw':(0,1,1,0),'se':(0,-1,-1,0),'sw':(-1,0,0,-1)}
class TcpPort:
    """Puerto WiFi (TCP) con la misma interfaz mínima que serial.Serial.
    No se usa serial_for_url('socket://') porque al abrir descarta lo recibido, y el
    ESP32 manda READY justo al aceptar la conexión: la consola nunca lo veía."""
    def __init__(self,url):
        host,_,port=url[len('socket://'):].rpartition(':')
        if not host or not port.isdigit(): raise ValueError('Usa socket://IP:puerto')
        self.sock=socket.create_connection((host,int(port)),timeout=3)
        self.sock.setsockopt(socket.IPPROTO_TCP,socket.TCP_NODELAY,1)
        self.sock.settimeout(.3)   # escritura: igual que write_timeout del USB
        self.buf=b''
    def _pull(self):
        self.sock.setblocking(False)
        try:
            while True:
                d=self.sock.recv(16384)
                if not d: raise OSError('el ESP32 cerró la conexión')
                self.buf+=d
        except (BlockingIOError,InterruptedError): pass
        finally: self.sock.settimeout(.3)
    @property
    def in_waiting(self): self._pull(); return len(self.buf)
    def read(self,n): self._pull(); d,self.buf=self.buf[:n],self.buf[n:]; return d
    def write(self,b): self.sock.sendall(b); return len(b)
    def close(self):
        try: self.sock.close()
        except OSError: pass
class Cart:
    def __init__(self):
        self.port=None; self.rx=b''; self.rows={}; self.info={}; self.mode=0; self.fault=None; self.identified=False; self.last=0.; self.last_status=0.; self.events=deque(maxlen=100); self.records=deque(maxlen=100000); self.token=None; self.lease=0.; self.last_h=0.; self.armed=False; self.pending=False; self.stop_at=0.; self.open_test=None; self.signs=set(); self.open_started=False
        self.arm={}; self.last_arm_status=0.; self.last_arm_send=0.
    def log(self,s): self.events.append(time.strftime('%H:%M:%S')+' '+s)
    def send(self,s):
        if not self.port: raise ValueError('Puerto desconectado.')
        self.port.write((s+'\n').encode('ascii'))
        if s!='H' and not s.startswith('A,') and s!='ARM,STATUS': self.log('> '+s)
    def stop(self, keep_armed=False):
        self.token=None; self.armed=bool(keep_armed and self.armed and not self.fault); self.pending=False; self.open_test=None; self.open_started=False; self.stop_at=time.monotonic()
        if self.port: self.send('STOP')
    def close(self):
        if self.port:
            try: self.stop()
            except OSError: pass
            finally: self.port.close()
        events=self.events; self.__init__(); self.events=events   # conservar el registro: ahí queda el motivo de la desconexión
    def connect(self,name):
        if not serial: raise ValueError('PySerial no instalado. Ejecuta python -m pip install pyserial.')
        if isinstance(name,str) and name.startswith('socket://'):   # WiFi: TCP al punto de acceso del ESP32
            self.close()
            try: self.port=TcpPort(name)
            except (OSError,ValueError) as e: raise ValueError('No se pudo conectar por WiFi. Conéctate a la red CartPI-AGV y revisa la IP/puerto. ('+str(e)+')')
            self.log('Conectado por WiFi a '+name); self.send('STOP'); self.send('STATUS'); return
        if not isinstance(name,str) or name not in [p.device for p in list_ports.comports()]: raise ValueError('Puerto serie no detectado. Comprueba USB, actualiza la lista y cierra otras consolas.')
        self.close(); self.port=serial.Serial(name,115200,timeout=0,write_timeout=.3); self.log('Conectado por USB a '+name); self.send('STOP'); self.send('STATUS')
    def attach(self,port,rx=b'',label=''):
        """Toma un puerto ya abierto por la detección de firmware (consola.open_device)."""
        self.close(); self.port=port; self.rx=rx; self.log('Conectado por '+label); self.send('STOP'); self.send('STATUS')
    def parse(self,line):
        p=line.split(','); now=time.monotonic()
        if p[0]=='DATA' and len(p)==11 and p[1] in WHEELS:
            try:
                mode=int(p[2]); vals=[float(x) for x in p[3:8]]; counts=int(p[8]); invalid=int(p[9]); verified=int(p[10]);
                if not all(map(math.isfinite,vals)) or mode not in (0,1,2,3): return
            except ValueError: return
            self.mode=mode; self.last=now; self.rows[p[1]]={'mode':mode,'target':vals[0],'ramp':vals[1],'rpm':vals[2],'raw':vals[3],'pwm':vals[4],'invalid':invalid,'verified':bool(verified),'at':now}; self.records.append([time.time(),*p[1:]])
            if self.open_test==p[1] and self.open_started and mode==1 and abs(vals[4]-OPEN_PWM)<.1 and abs(vals[3])>=3: self.signs.add(1 if vals[3]>0 else -1)
            return
        if p[0]=='ARM':
            self.parse_arm(p)
            if p[1:2]!=['STATUS']: self.log(line)
            return
        if p[0]=='READY':
            self.arm={}
            self.identified='CART_PI_V6_MECANUM' in p; self.rows.clear(); self.info.clear(); self.token=None; self.armed=False; self.pending=False; self.fault=None; self.mode=0; self.open_test=None; self.send('STOP'); self.send('STATUS')
        elif p[0]=='SYSTEM':
            d=dict(x.split('=',1) for x in p[1:] if '=' in x); self.mode=int(d.get('mode',0)); self.fault=(self.fault or 'Fallo activo') if d.get('fault')=='1' else None
            if self.fault: self.armed=False; self.token=None; self.pending=False
        elif p[0]=='STATUS' and len(p)>2 and p[1] in WHEELS:
            d=dict(x.split('=',1) for x in p[2:] if '=' in x); self.info[p[1]]=d
        elif p[0]=='FAULT':
            self.fault=line; self.rows.clear(); self.last=0.; self.token=None; self.armed=False; self.pending=False; self.mode=0; self.open_test=None
        elif line=='OK,START':
            self.pending=False
            if self.open_test: self.open_started=True
        elif line in ('OK,STOP','OK,AUTO_STOP','OK,DECEL_STOP'):
            self.mode=0; self.pending=False; self.token=None; self.stop_at=now
        elif p[0]=='ERR':
            was_active=bool(self.token); self.pending=False; self.token=None; self.armed=False; self.open_test=None
            if was_active: self.stop()
        if p[0]!='STATUS' and p[0]!='SYSTEM': self.log(line)
    def parse_arm(self,p):
        kind=p[1] if len(p)>1 else ''
        if kind=='STATUS':
            d=dict(x.split('=',1) for x in p[2:] if '=' in x)
            try:
                pos=[float(x) for x in p[p.index('POS')+1:p.index('TGT')]] if 'POS' in p and 'TGT' in p else []
                self.arm={'ok':d.get('ok')=='1','on':d.get('on')=='1','trim':int(d.get('trim',0)),'pos':pos,'at':time.monotonic(),'error':self.arm.get('error')}
            except ValueError: pass
        elif kind=='OK':
            if len(p)>2 and p[2] in ('ON','OFF'): self.arm['on']=p[2]=='ON'
            self.arm['error']=None
        elif kind in ('ERR','FAULT'):
            self.arm['error']=','.join(p[2:]) or kind
            if kind=='FAULT': self.arm['ok']=False
    def arm_command(self,cmd):
        if not self.port: raise ValueError('Conecta el ESP32 (firmware V7) primero.')
        self.arm['error']=None; self.send(cmd); self.send('ARM,STATUS'); self.last_arm_status=time.monotonic()
    def arm_stream(self,servo):
        """Envía A,cint,homb,codo,mun,pinza a ~10 Hz. El firmware congela el brazo si deja de llegar 500 ms."""
        if not self.port or not self.arm.get('on'): return False
        now=time.monotonic()
        if now-self.last_arm_send>=.1:
            self.send('A,'+','.join(f'{x:.1f}' for x in servo)); self.last_arm_send=now
        return True
    def service(self):
        if not self.port: return
        now=time.monotonic()
        try:
            # timeout=0: read() devuelve solo lo disponible (en socket:// in_waiting solo vale 0/1, no el número de bytes)
            if self.port.in_waiting: self.rx+=self.port.read(16384)
            *lines,self.rx=self.rx.split(b'\n')
            if len(self.rx)>16384: self.rx=b''
            for l in lines:
                text=l.decode('ascii','replace').strip()
                if 'READY,' in text: text=text[text.index('READY,'):]   # el arranque del ESP32 deja basura antes de READY
                self.parse(text)
            if self.armed and not self.fresh(): self.stop(); self.log('Parada: telemetría vencida.')
            if self.token and (now-self.lease>.28 or not self.fresh()): self.stop(); self.log('Parada: permiso del navegador o telemetría vencido.')
            if self.token and now-self.last_h>=.09: self.send('H'); self.last_h=now
            if now-self.last_status>2 and not self.token: self.send('STATUS'); self.last_status=now
            if now-self.last_arm_status>1: self.send('ARM,STATUS'); self.last_arm_status=now
        except (OSError, ValueError) as e:
            self.close(); self.log('Conexión perdida: '+str(e))
    def fresh(self): return self.port is not None and self.identified and not self.fault and all(time.monotonic()-self.rows.get(w,{}).get('at',0)<.45 for w in WHEELS)
    def verified(self): return all(self.rows.get(w,{}).get('verified',False) for w in WHEELS)
    def idle(self): return self.fresh() and self.mode==0 and not self.pending and not self.token and time.monotonic()-self.stop_at>=1.5 and all(abs(self.rows.get(w,{}).get('rpm',999))<=2 for w in WHEELS)
    def action(self,a,d):
        self.service()
        if a=='status': self.send('STATUS')
        elif a=='stop': self.stop()
        elif a=='release':
            if not self.token or d.get('token')!=self.token or d.get('safe') is not True: raise ValueError('Permiso de movimiento inválido.')
            self.stop(keep_armed=True)
        elif a=='reset':
            if not self.fault or d.get('stationary') is not True: raise ValueError('Confirma motores detenidos e investiga el fallo.')
            self.stop(); self.send('RESET'); self.send('STATUS')
        elif a=='arm':
            if d.get('safe') is not True or not self.idle() or not self.verified(): raise ValueError('Banco elevado, cuatro encoders verificados y reposo requeridos.')
            self.armed=True
        elif a=='open':
            w=d.get('wheel');
            if w not in WHEELS or d.get('safe') is not True or not self.idle(): raise ValueError('Banco elevado y reposo requeridos.')
            self.armed=False; self.open_test=w; self.signs=set(); self.open_started=False; self.pending=True; self.send(f'P,{w},{OPEN_PWM}')
        elif a=='verify':
            w=d.get('wheel'); sign=d.get('sign')
            if w!=self.open_test or sign not in (-1,1) or self.signs!={sign} or not self.idle() or d.get('safe') is not True: raise ValueError('Realiza prueba individual, observa giro libre y espera reposo; signo debe coincidir con datos.')
            self.send(f'VERIFY,{w},{sign}'); self.open_test=None
        elif a=='start':
            token=d.get('token'); speed=d.get('rpm'); direction=d.get('direction')
            if not self.armed or not self.idle() or not self.verified() or d.get('safe') is not True or not isinstance(token,str) or len(token)>100 or direction not in PATTERNS or type(speed) not in (int,float) or not 25<=speed<=35: raise ValueError('Inicio rechazado: habilita banco y espera reposo; 25–35 RPM.')
            refs=[speed*x for x in PATTERNS[direction]]
            if not any(refs): raise ValueError('Sin ruedas activas.')
            self.token=token; self.lease=time.monotonic(); self.last_h=self.lease; self.pending=True; self.send('C,'+','.join(str(x) for x in refs))
        elif a=='hold':
            if not self.token or d.get('token')!=self.token or d.get('safe') is not True: raise ValueError('Permiso vencido. Suelta el control y habilita de nuevo.')
            self.lease=time.monotonic()
        else: raise ValueError('Acción desconocida.')
        return self.snapshot()
    def snapshot(self):
        self.service(); now=time.monotonic(); rows={}
        for w in WHEELS:
            r=self.rows.get(w); rows[w]=dict(r) if r and now-r['at']<.45 and not self.fault else None
        arm=dict(self.arm); arm['fresh']=bool(arm.get('at')) and now-arm['at']<2.5; arm.pop('at',None)
        return {'arm':arm,'connected':self.port is not None,'identified':self.identified,'ready':self.fresh(),'idle':self.idle(),'verified':self.verified(),'armed':self.armed,'mode':self.mode,'fault':self.fault,'active':bool(self.token),'rows':rows,'events':list(self.events),'signs':list(self.signs),'open_test':self.open_test}
    def export(self):
        f=io.StringIO(); out=csv.writer(f); out.writerow(['unix_time','wheel','mode','target_rpm','ramp_rpm','actual_rpm','raw_rpm','pwm','delta_counts','invalid','verified']); out.writerows(self.records); return f.getvalue()
