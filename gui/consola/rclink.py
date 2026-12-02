"""Enlace con el firmware del carrito a control remoto (firmware/agv_mecanum_ota, sin encoders).

Protocolo de texto, una línea por comando, por USB (115200) o TCP (192.168.4.1:3333):
  J,x,y,r,en   joystick normalizado -1..1 (x adelante+, y derecha+, r horario+), en = hombre muerto
  M,ti,di,td,dd,en   % de PWM por rueda (-100..100), para probar cada rueda
  STOP · STATUS · RESET
El firmware responde READY,AGV_RC y manda TEL,en=,f=,e=,x=,y=,r=,pwm=TI,DI,TD,DD a 4 Hz.

Seguridad: el navegador renueva un permiso con cada cuadro (~60 ms). Si deja de llegar 250 ms,
aquí se manda un paro; además el firmware se detiene solo a los 350 ms sin comandos.
"""
import math
import time
from collections import deque

WHEELS = ("TI", "DI", "TD", "DD")   # orden del firmware: trasera izq., delantera izq., trasera der., delantera der.


class RcCar:
    LEASE = 0.25     # s sin renovar el permiso desde el navegador -> paro
    PERIOD = 0.05    # s entre comandos J mientras se maneja (20 Hz)

    def __init__(self):
        self.port = None
        self.events = deque(maxlen=150)
        self._reset()

    def _reset(self):
        self.rx = b""
        self.identified = False
        self.tel = None
        self.tel_at = 0.0
        self.fault = None
        self.estop = False
        self.cmd = (0.0, 0.0, 0.0, 0)
        self.wheel_cmd = None          # [TI, DI, TD, DD] en % cuando se prueba rueda por rueda
        self.trim = None               # ajuste del lateral por rueda [TI, DI, TD, DD], guardado en el ESP32
        self.arm = {}                  # brazo (brazo.h): ok, on, trim, pos, at, error — igual que cartlink.Cart
        self.last_arm_status = 0.0
        self.last_arm_send = 0.0
        self.lease = 0.0
        self.last_send = 0.0
        self.idle_sent = True
        self.label = ""

    def log(self, s):
        self.events.append(time.strftime("%H:%M:%S") + " " + s)

    def send(self, s):
        if not self.port:
            raise ValueError("Carrito desconectado.")
        self.port.write((s + "\n").encode("ascii"))
        if not s.startswith(("J,", "A,")) and s != "ARM,STATUS":
            self.log("> " + s)

    # ---- Brazo: mismo protocolo y lógica que cartlink.Cart (firmware V7) ----
    def parse_arm(self, p):
        kind = p[1] if len(p) > 1 else ""
        if kind == "STATUS":
            d = dict(x.split("=", 1) for x in p[2:] if "=" in x)
            try:
                pos = [float(x) for x in p[p.index("POS") + 1:p.index("TGT")]] if "POS" in p and "TGT" in p else []
                self.arm = {"ok": d.get("ok") == "1", "on": d.get("on") == "1", "trim": int(d.get("trim", 0)),
                            "pos": pos, "at": time.monotonic(), "error": self.arm.get("error")}
            except ValueError:
                pass
        elif kind == "OK":
            if len(p) > 2 and p[2] in ("ON", "OFF"):
                self.arm["on"] = p[2] == "ON"
            self.arm["error"] = None
        elif kind in ("ERR", "FAULT"):
            self.arm["error"] = ",".join(p[2:]) or kind
            if kind == "FAULT":
                self.arm["ok"] = False

    def arm_command(self, cmd):
        if not self.port:
            raise ValueError("Conecta el ESP32 primero.")
        self.arm["error"] = None
        self.send(cmd)
        self.send("ARM,STATUS")
        self.last_arm_status = time.monotonic()

    def arm_stream(self, servo):
        """Envía A,cint,homb,codo,mun,pinza a ~10 Hz. El firmware congela el brazo si deja de llegar 500 ms."""
        if not self.port or not self.arm.get("on"):
            return False
        now = time.monotonic()
        if now - self.last_arm_send >= 0.1:
            self.send("A," + ",".join(f"{x:.1f}" for x in servo))
            self.last_arm_send = now
        return True

    def attach(self, port, rx=b"", label=""):
        """Toma un puerto ya abierto (serie o TCP) y lo que ya se leyó durante la detección."""
        self.close()
        self.port, self.rx, self.label = port, rx, label
        self.log("Conectado al carrito por " + label)
        self.send("STOP")
        self.send("STATUS")
        self.service()

    def close(self):
        if self.port:
            try:
                self.send("STOP")
            except OSError:
                pass
            try:
                self.port.close()
            except OSError:
                pass
            self.port = None
            self.log("Desconectado")
        self._reset()

    def drive(self, x, y, r, enable):
        vals = []
        for v in (x, y, r):
            if type(v) not in (int, float) or not math.isfinite(v):
                raise ValueError("Comando de manejo inválido.")
            vals.append(max(-1.0, min(1.0, float(v))))
        self.cmd = (*vals, 1 if enable is True else 0)
        self.wheel_cmd = None
        self.lease = time.monotonic()

    def wheels(self, pct, enable):
        """Prueba por rueda: pct = [TI, DI, TD, DD] en % de PWM (-100..100)."""
        if not isinstance(pct, list) or len(pct) != 4 or any(type(v) not in (int, float) or not math.isfinite(v) for v in pct):
            raise ValueError("Comando de ruedas inválido.")
        self.wheel_cmd = [max(-100.0, min(100.0, float(v))) for v in pct]
        self.cmd = (0.0, 0.0, 0.0, 1 if enable is True else 0)
        self.lease = time.monotonic()

    def set_trim(self, wheel, factor):
        """Ajuste del movimiento lateral de una rueda (0.20..1.50); el ESP32 lo guarda en flash."""
        if wheel not in WHEELS or type(factor) not in (int, float) or not 0.2 <= factor <= 1.5:
            raise ValueError("Ajuste inválido: rueda TI, DI, TD o DD y factor entre 0.20 y 1.50.")
        self.send(f"T,{wheel},{factor:.2f}")

    def stop(self):
        self.cmd = (0.0, 0.0, 0.0, 0)
        self.wheel_cmd = None
        self.lease = 0.0
        self.idle_sent = True
        if self.port:
            self.send("STOP")

    def parse(self, line):
        p = line.split(",")
        now = time.monotonic()
        if p[0] == "READY":
            self.identified = "AGV_RC" in line
            self.arm = {}
            self.log(line)
        elif p[0] == "ARM":
            self.parse_arm(p)
            if p[1:2] != ["STATUS"]:
                self.log(line)
        elif p[0] == "TEL":
            # TEL,en=1,f=0,e=0,x=..,y=..,r=..,pwm=TI,DI,TD,DD  (los 3 últimos PWM van sin "clave=")
            d = dict(x.split("=", 1) for x in p[1:] if "=" in x)
            try:
                i = next(k for k, x in enumerate(p) if x.startswith("pwm="))
                pwm = [float(p[i][4:])] + [float(v) for v in p[i + 1:i + 4]]
                if len(pwm) != 4 or not all(map(math.isfinite, pwm)):
                    return
                self.tel = {"en": d.get("en") == "1", "x": float(d.get("x", 0)), "y": float(d.get("y", 0)),
                            "r": float(d.get("r", 0)), "pwm": pwm}
            except (ValueError, StopIteration):
                return
            self.tel_at = now
            self.identified = True
            self.estop = d.get("e") == "1"
            if d.get("f") == "1":
                self.fault = self.fault or "Fallo activo"
            else:
                self.fault = None
        elif p[0] == "STATUS":
            d = dict(x.split("=", 1) for x in p[1:] if "=" in x)
            self.identified = True
            self.estop = d.get("estop") == "1"
            if d.get("fault") == "0":
                self.fault = None
        elif p[0] == "FAULT":
            self.fault = ",".join(p[1:]) or "Fallo activo"
            self.log(line)
        elif line == "OK,RESET":
            self.fault = None
            self.log(line)
        elif p[0] == "TRIM":
            try:
                vals = [float(v) for v in p[1:5]]
                if len(vals) == 4 and all(map(math.isfinite, vals)):
                    self.trim = vals
            except ValueError:
                pass
        elif p[0] in ("CMD", "PWM"):
            pass
        elif line:
            self.log(line)

    def service(self):
        if not self.port:
            return
        now = time.monotonic()
        try:
            if self.port.in_waiting:
                self.rx += self.port.read(16384)
            *lines, self.rx = self.rx.split(b"\n")
            if len(self.rx) > 4096:
                self.rx = b""
            for raw in lines:
                self.parse(raw.decode("ascii", "replace").strip())
            if now - self.last_arm_status > 1.0:      # estado del brazo cada segundo (como el V7)
                self.port.write(b"ARM,STATUS\n")
                self.last_arm_status = now
            x, y, r, en = self.cmd
            if en and now - self.lease < self.LEASE:
                if now - self.last_send >= self.PERIOD:
                    line = ("M," + ",".join(f"{v:.0f}" for v in self.wheel_cmd) + ",1" if self.wheel_cmd
                            else f"J,{x:.3f},{y:.3f},{r:.3f},1")
                    self.port.write((line + "\n").encode("ascii"))
                    self.last_send = now
                    self.idle_sent = False
            elif not self.idle_sent:
                if en:
                    self.log("Paro: el navegador dejó de renovar el permiso de manejo.")
                self.cmd = (0.0, 0.0, 0.0, 0)
                self.wheel_cmd = None
                self.port.write(b"J,0,0,0,0\n")
                self.idle_sent = True
        except (OSError, ValueError) as e:
            self.log("Conexión perdida: " + str(e))
            try:
                self.port.close()
            except OSError:
                pass
            self.port = None
            self._reset()

    def snapshot(self):
        self.service()
        now = time.monotonic()
        fresh = self.port is not None and now - self.tel_at < 1.0
        arm = dict(self.arm)
        arm["fresh"] = bool(arm.get("at")) and now - arm["at"] < 2.5
        arm.pop("at", None)
        return {"connected": self.port is not None, "identified": self.identified, "fresh": fresh,
                "tel": self.tel if fresh else None, "fault": self.fault, "estop": self.estop,
                "driving": bool(self.cmd[3]) and now - self.lease < self.LEASE,
                "wheel_test": self.wheel_cmd, "trim": self.trim, "arm": arm,
                "label": self.label, "events": list(self.events), "wheels": list(WHEELS)}
