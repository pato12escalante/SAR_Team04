"""Consola local. Ejecutar con python consola.py [--puerto 8765] [--origen https://mi-sitio.app] [--no-abrir].

Sirve la interfaz nueva (../interfaz/out, Next.js exportado) en http://127.0.0.1:8765/ y la clásica en /clasica.
La interfaz publicada en un hosting también puede usar este servidor: añade su dirección con --origen
(o la variable AGV_ORIGENES, separadas por comas). Solo esos orígenes y localhost:3000 pasan CORS.
"""
import argparse
import json
import mimetypes
import os
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
import time
import webbrowser
from urllib.parse import parse_qs, urlsplit

import numpy as np
import modelo as m
WORKSPACE = m.workspace()   # nube del área de trabajo para la vista 3D (se calcula una vez)
from vision import Vision, board_png, marker_png

from cartlink import Cart, TcpPort, list_ports, serial
from rclink import RcCar
WIFI_URL = "socket://192.168.4.1:3333"   # punto de acceso del ESP32 (enlace.h)
ROOT = Path(__file__).resolve().parent
UI = (ROOT.parent/"interfaz"/"out").resolve()
CLASSIC = {"/app.js":"app.js","/style.css":"style.css","/scene.js":"scene.js","/brazo_mesh.js":"brazo_mesh.js","/cart.js":"cart.js"}
ORIGINS = {"http://localhost:3000","http://127.0.0.1:3000"}
cart = Cart()      # firmware CartPI_V7_Brazo (banco V6 + brazo)
rc = RcCar()       # firmware agv_mecanum_ota (carrito a control remoto, sin encoders)
vision = Vision()   # webcam externa + ArUco (pestaña Visión)

def port_info():
    """Puertos serie detectados ahora mismo + la dirección WiFi del AGV."""
    if not list_ports:
        return {"serial_available": False, "ports": [], "port_labels": {}}
    found = list(list_ports.comports())
    labels = {p.device: (p.description if p.device in p.description else f"{p.device} · {p.description}") for p in found}
    labels[WIFI_URL] = "WiFi · CartPI-AGV (192.168.4.1)"
    return {"serial_available": True, "ports": [p.device for p in found] + [WIFI_URL], "port_labels": labels}


def armdev():
    """Dispositivo que lleva el brazo: el carrito (agv_mecanum_ota con brazo.h) o el firmware V7."""
    return rc if rc.port else cart

def close():
    cart.close()
    rc.close()


def open_device(name):
    """Abre USB o WiFi y reconoce el firmware por lo que responde: 'rc' (carrito) o 'v7' (base V6 + brazo)."""
    if not isinstance(name,str) or not name:
        raise ValueError("Elige un puerto de la lista.")
    if name.startswith("socket://"):
        try:
            port, label = TcpPort(name), "WiFi " + name[9:]
        except (OSError,ValueError) as exc:
            raise ValueError("No se pudo conectar por WiFi. Conecta la laptop a la red CartPI-AGV (clave cartpi2026) "
                             "y revisa que el AGV esté encendido. (" + str(exc) + ")")
    else:
        if serial is None:
            raise ValueError("PySerial no instalado. Ejecuta python -m pip install pyserial.")
        if name not in [p.device for p in list_ports.comports()]:
            raise ValueError("Puerto serie no detectado. Comprueba USB, actualiza la lista y cierra el Monitor Serie.")
        port, label = serial.Serial(name,115200,timeout=0,write_timeout=.3), "USB " + name
    buf, end, ask = b"", time.monotonic() + 3.5, 0.0
    try:
        while time.monotonic() < end:
            now = time.monotonic()
            if now >= ask:                       # el ESP32 puede estar reiniciándose al abrir el USB
                port.write(b"STATUS\n"); ask = now + 0.6
            if port.in_waiting:
                buf += port.read(16384)
            if any(k in buf for k in (b"AGV_RC", b"STATUS,enable=", b"TEL,en=")):
                return port, buf, "rc", label
            if any(k in buf for k in (b"CART_PI_V6", b"DATA,", b"SYSTEM,")):
                return port, buf, "v7", label
            time.sleep(0.02)
    except OSError:
        port.close(); raise
    port.close()
    raise ValueError("El ESP32 respondió pero no se reconoció el firmware (carga firmware/agv_mecanum_ota)." if buf.strip()
                     else "El ESP32 no respondió en 3 s. Revisa que tenga el firmware cargado y alimentación.")

def vision_action(name, data):
    if name == "state": pass
    elif name == "start": vision.start(data.get("config"))
    elif name == "stop": vision.stop()
    elif name == "scan": vision.start_scan()
    elif name == "config": vision.configure(data.get("config"))
    elif name == "mode": vision.set_mode(data.get("mode"))
    elif name == "lens_capture": vision.lens_capture()
    elif name == "lens_reset": vision.lens_reset()
    elif name == "lens_calibrate": vision.lens_calibrate()
    elif name == "arena_set": vision.arena_set()
    elif name == "arena_clear": vision.arena_clear()
    else: raise ValueError("Solicitud de visión desconocida.")
    return vision.state()


def vec(values, size):
    result = np.asarray(values, dtype=float)
    if result.shape != (size,) or not np.all(np.isfinite(result)):
        raise ValueError("Vector inválido.")
    return result


def calculate(data):
    action = data.get("action")
    if action == "grasp_plan":
        point = vec(data["point"], 3)
        if np.max(np.abs(point)) > 2000:
            raise ValueError("Punto fuera del intervalo de entrada.")
        extra = [float(data.get(k, d)) for k, d in (("approach", 60), ("lift", 50))]
        if not all(0 <= v <= 150 for v in extra):
            raise ValueError("Aproximación y subida entre 0 y 150 mm.")
        return m.grasp_plan(point, *extra)
    if action.startswith("vision_"):
        return vision_action(action[7:], data)
    if action == "connect":
        close()
        port, rx, kind, label = open_device(data.get("port"))
        (rc if kind == "rc" else cart).attach(port, rx, label)
        return {"connected":True, "device":kind}
    if action == "disconnect":
        close(); return {}
    if action == "stop":
        cart.stop(); rc.stop(); return {}
    if action == "rc_reset":
        rc.send("RESET"); return rc.snapshot()
    if action == "rc_trim":
        rc.set_trim(data.get("wheel"), data.get("factor")); return rc.snapshot()
    if action == "rc_status":
        rc.send("STATUS"); return rc.snapshot()
    if action == "arm_state": return {"arm": armdev().snapshot()["arm"] if armdev().port else {}}
    if action == "cart_state": return cart.snapshot()
    if action.startswith("cart_"): return cart.action(action[5:],data)
    if action in ("arm_on","arm_off","arm_home"):
        armdev().arm_command("ARM,"+action[4:].upper()); return armdev().snapshot()
    if action == "arm_trim":
        trim = data.get("trim")
        if type(trim) not in (int,float) or not -150 <= trim <= 150: raise ValueError("TRIM entre -150 y 150 µs.")
        armdev().arm_command(f"ARM,TRIM,{round(trim)}"); return armdev().snapshot()
    q = np.radians(vec(data["q"],4))
    if np.any(q<m.LIMITS[:,0]-1e-8) or np.any(q>m.LIMITS[:,1]+1e-8):
        raise ValueError("Ángulo fuera de límites nominales.")
    if action == "ik":
        goal = vec(data["goal"],4)
        if np.max(np.abs(goal[:3]))>2000 or abs(goal[3])>360:
            raise ValueError("Objetivo fuera del intervalo de entrada.")
        goal[3] = np.radians(goal[3])
        # Semilla de NR/LM: la pose actual, salvo que esté en singularidad (p. ej. HOME vertical, κ = ∞);
        # entonces una pose doblada orientada hacia el objetivo.
        seed = q
        if m.diagnostics(q)["condition"] is None or m.diagnostics(q)["condition"] > 1e4:
            seed = np.clip(np.array([np.arctan2(goal[1],goal[0]), np.radians(60), np.radians(-60), 0.0]),
                           m.LIMITS[:,0], m.LIMITS[:,1])
        out = {"branches":m.branches(goal), "nr":m.solve(goal,seed,False), "lm":m.solve(goal,seed,True)}
        if data.get("profile") == "cartesian":
            out.update(m.cartesian(q,goal))
        return out
    if action == "joint":
        end = np.radians(vec(data["end"],4))
        if np.any(end<m.LIMITS[:,0]) or np.any(end>m.LIMITS[:,1]):
            raise ValueError("Ángulo final fuera de límites nominales.")
        path = m.quintic(q,end)
        for pose in path:
            hit = m.collision(pose)
            if hit:
                raise ValueError("El movimiento articular choca con: " + hit + ".")
        duration = max(1,float(np.max(np.abs(np.degrees(end-q))))/20)
        return {"q":np.degrees(path).tolist(),"duration":duration}
    if action != "frame":
        raise ValueError("Solicitud desconocida.")
    velocity = np.clip(vec(data["v"],3),[-200,-200,-1.5],[200,200,1.5])
    wheels = m.MATRIX@velocity
    if data.get("hardware") is True:
        raise ValueError("Usa el panel Banco V6. El brazo permanece simulado.")
    if rc.port:
        drive = data.get("drive")      # cada cuadro renueva el permiso de manejo (ver rclink.RcCar.LEASE)
        if isinstance(data.get("wheels"), list):   # prueba rueda por rueda: % de PWM [TI, DI, TD, DD]
            rc.wheels(data["wheels"], True)
        elif isinstance(drive, dict):
            rc.drive(drive.get("x",0), drive.get("y",0), drive.get("r",0), drive.get("enable") is True)
    servo, arm_note = None, None
    if data.get("arm_live") is True:
        # Pose que se envía al brazo real (la de "Mover a pose"), independiente de los deslizadores.
        arm_q = np.radians(vec(data.get("arm_q"),4))
        if np.any(arm_q<m.LIMITS[:,0]-1e-8) or np.any(arm_q>m.LIMITS[:,1]+1e-8):
            raise ValueError("Pose del brazo fuera de límites.")
        signs = data.get("arm_signs", list(m.SERVO_SIGN))
        if not (isinstance(signs,list) and len(signs)==4 and all(s in (1,-1) for s in signs)):
            raise ValueError("Signos de servo inválidos.")
        servo = m.servo_angles(arm_q, signs, data.get("gripper_open", True) is not False)
        grip = data.get("arm_grip")   # [abierta, cerrada] en grados de servo, ajustables desde la consola
        if grip is not None:
            if not (isinstance(grip,list) and len(grip)==2 and all(type(g) in (int,float) and 0 <= g <= 180 for g in grip)):
                raise ValueError("Ángulos de pinza entre 0 y 180°.")
            servo[4] = float(grip[0] if data.get("gripper_open", True) is not False else grip[1])
        hit = m.collision(arm_q)
        if hit:
            arm_note = "Pose en choque con " + hit + ": no se envía; el brazo se queda en la última pose válida."
        elif not armdev().port:
            arm_note = "Conecta el ESP32 para enviar la pose."
        elif not armdev().arm_stream(servo):
            arm_note = "Enciende los servos para enviar la pose."
    return {**m.diagnostics(q),"wheel":wheels.tolist(),"body":(m.INVERSE@wheels).tolist(),
            "servo":servo,"arm_note":arm_note,"arm":armdev().snapshot()["arm"] if armdev().port else {},
            "connected":cart.port is not None or rc.port is not None,
            "device":"rc" if rc.port else "v7" if cart.port else None,
            "rc":rc.snapshot() if rc.port else None,"ready":False,"telemetry":None,
            "observed_tcp":None,"observed_points":None}


class Handler(BaseHTTPRequestHandler):
    def reply(self, data, status=200):
        self.content(json.dumps(data,allow_nan=False).encode(),"application/json",status)

    def content(self, payload, kind, status=200, cache=False, extra=()):
        self.send_response(status)
        self.send_header("Content-Type",kind)
        self.send_header("Content-Length",str(len(payload)))
        self.send_header("Cache-Control","public, max-age=31536000, immutable" if cache else "no-store")
        for key,value in extra:
            self.send_header(key,value)
        self.cors()
        self.end_headers()
        self.wfile.write(payload)

    def own(self):
        port = self.server.server_port
        return {f"http://127.0.0.1:{port}", f"http://localhost:{port}"}

    def cors(self):
        origin = self.headers.get("Origin")
        if origin and origin in ORIGINS:
            self.send_header("Access-Control-Allow-Origin",origin)
            self.send_header("Vary","Origin")
            self.send_header("Access-Control-Expose-Headers","X-Vision")

    def valid(self):
        """Host local (contra DNS rebinding) y, si el navegador manda Origin, esta consola o uno permitido."""
        port = self.server.server_port
        origin = self.headers.get("Origin")
        return (self.headers.get("Host") in (f"127.0.0.1:{port}", f"localhost:{port}")
                and (origin is None or origin in ORIGINS or origin in self.own()))

    def do_OPTIONS(self):
        if not self.valid() or self.headers.get("Origin") not in ORIGINS:
            return self.reply({"error":"Origen no permitido."},403)
        self.send_response(204)
        self.cors()
        self.send_header("Access-Control-Allow-Methods","GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers","Content-Type, X-AGV")
        self.send_header("Access-Control-Max-Age","600")
        if self.headers.get("Access-Control-Request-Private-Network") == "true":
            self.send_header("Access-Control-Allow-Private-Network","true")
        self.send_header("Content-Length","0")
        self.end_headers()

    def static(self, path):
        """Archivo de la interfaz exportada (interfaz/out), sin salir de esa carpeta."""
        if not UI.is_dir():
            return False
        target = (UI/path.lstrip("/")).resolve()
        if not target.is_relative_to(UI):
            return False
        for candidate in (target, target/"index.html", target.with_suffix(".html")):
            if candidate.is_file():
                kind = mimetypes.guess_type(candidate.name)[0] or "application/octet-stream"
                if kind.startswith("text/") or kind in ("application/javascript","application/json"):
                    kind += "; charset=utf-8"
                self.content(candidate.read_bytes(), kind, cache="/_next/static/" in path)
                return True
        return False

    def do_GET(self):
        if not self.valid():
            return self.reply({"error":"Host incorrecto."},403)
        path = self.path.split("?",1)[0]
        if path in ("/clasica","/clasica/") or (path == "/" and not (UI/"index.html").is_file()):
            return self.content((ROOT/"index.html").read_bytes(),"text/html; charset=utf-8")
        if path in CLASSIC:
            kind = "text/javascript" if path.endswith(".js") else "text/css"
            return self.content((ROOT/CLASSIC[path]).read_bytes(),kind+"; charset=utf-8")
        if self.path == "/cart.csv":
            return self.content(cart.export().encode(),"text/csv; charset=utf-8",
                                extra=[("Content-Disposition",'attachment; filename="CartPI_V6_telemetry.csv"')])
        if path == "/vision":
            return self.reply(vision.state())
        if path == "/vision.jpg":
            # Último cuadro de la webcam; 204 si no hay uno nuevo desde ?after=N. Las detecciones van en X-Vision.
            query = parse_qs(urlsplit(self.path).query)
            after = query.get("after", ["-1"])[0]
            frame, head = vision.frame, vision.header()
            extra = [("X-Vision", json.dumps(head, allow_nan=False))]
            if frame is None or str(head["seq"]) == after:
                return self.content(b"", "image/jpeg", 204, extra=extra)
            return self.content(frame, "image/jpeg", extra=extra)
        if path in ("/vision/marcador.png", "/vision/tablero.png"):
            query = parse_qs(urlsplit(self.path).query)
            try:
                cfg = vision.cfg
                if path.endswith("marcador.png"):
                    marker = int(query.get("id", ["0"])[0])
                    png, name = marker_png(cfg["dictionary"], marker), f"aruco_{cfg['dictionary']}_id{marker}.png"
                else:
                    b = cfg["board"]
                    png, name = board_png(b["cols"], b["rows"]), f"tablero_{b['cols']}x{b['rows']}.png"
            except ValueError as exc:
                return self.reply({"error":str(exc)},400)
            return self.content(png, "image/png", extra=[("Content-Disposition", f'inline; filename="{name}"')])
        if self.path == "/ports":
            return self.reply(port_info())
        if self.path == "/config":
            return self.reply({"dh":m.DH,"home":np.degrees(m.HOME).tolist(),"straight":np.degrees(m.RECTO).tolist(),
                               "limits":np.degrees(m.LIMITS).tolist(),"cpr":m.wheel_cpr(),
                               "matrix":m.MATRIX.tolist(),"inverse":m.INVERSE.tolist(),
                               "workspace":WORKSPACE,"servo_sign":list(m.SERVO_SIGN),"grip_servo":[m.GRIP_SERVO[True],m.GRIP_SERVO[False]],
                               **port_info()})
        if self.static(path):
            return
        self.reply({"error":"Ruta desconocida."},404)

    def do_POST(self):
        if not self.valid() or self.path!="/api" or self.headers.get("X-AGV")!="1":
            return self.reply({"error":"Solicitud rechazada."},403)
        try:
            size = int(self.headers.get("Content-Length","0"))
            if not 0<size<=8192:
                raise ValueError("Solicitud inválida.")
            self.reply(calculate(json.loads(self.rfile.read(size))))
        except OSError as exc:
            close()
            self.reply({"error":str(exc)},400)
        except (ValueError,KeyError,TypeError,AttributeError) as exc:
            self.reply({"error":str(exc)},400)

    def log_message(self,*args):
        pass


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Consola AGV SAR (servidor local)")
    parser.add_argument("--puerto", type=int, default=int(os.environ.get("AGV_PUERTO", 8765)),
                        help="puerto local (0 = cualquiera libre)")
    parser.add_argument("--origen", action="append", default=[],
                        help="URL de la interfaz publicada que puede usar este servidor, p. ej. https://agv.vercel.app")
    parser.add_argument("--no-abrir", action="store_true", help="no abrir el navegador")
    args = parser.parse_args()
    ORIGINS.update(o.strip().rstrip("/") for o in args.origen + os.environ.get("AGV_ORIGENES","").split(",") if o.strip())
    # En Windows SO_REUSEADDR deja que dos consolas compartan el puerto en silencio: se desactiva.
    HTTPServer.allow_reuse_address = os.name != "nt"
    try:
        server = HTTPServer(("127.0.0.1",args.puerto),Handler)
    except OSError:
        print(f"El puerto {args.puerto} está ocupado (¿otra consola abierta?). Uso uno libre.",flush=True)
        server = HTTPServer(("127.0.0.1",0),Handler)
    with server:
        url = f"http://127.0.0.1:{server.server_port}/"
        print(f"Consola AGV: {url}",flush=True)
        if (UI/"index.html").is_file():
            print(f"Interfaz clásica: {url}clasica",flush=True)
        else:
            print("Interfaz nueva sin compilar (cd ../interfaz && npm run build); se sirve la clásica.",flush=True)
        if len(ORIGINS) > 2:
            print("Orígenes permitidos: " + ", ".join(sorted(ORIGINS)),flush=True)
        if not args.no_abrir:
            webbrowser.open(url)
        try:
            server.timeout = .025
            while True:
                cart.service()
                rc.service()
                server.handle_request()
        except KeyboardInterrupt:
            pass
        finally:
            vision.stop()
            close()







