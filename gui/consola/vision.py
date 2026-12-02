"""Visión con webcam externa (cámara fija fuera del robot, topología B "Eye-to-Hand" del PDF, sección 4).

Se detectan tres ArUco:
  - víctima: en la tapa de la pieza (por defecto ID 5, 4X4_50, como pide el PDF);
  - robot:   pegado plano sobre el AGV, en una posición medida respecto a la base del brazo;
  - arena:   en el piso; fija el origen de la arena (T^cam_arena) y, una vez fijado, se puede quitar.

Marcos (mm):
  cámara  OpenCV: x a la derecha, y hacia abajo, z hacia la escena.
  base    el del brazo en modelo.py: x al frente del AGV, y a la izquierda, z arriba, z = 0 en la placa superior.
  arena   marcador de arena: x, y sobre el piso, z hacia arriba.
  marcador (cualquiera): x a la derecha del dibujo, y hacia el borde superior del dibujo, z saliendo de la cara impresa.

La posición de la víctima respecto al brazo sale de los dos marcadores vistos a la vez:
  T^base_víctima = (T^cam_robot · T^robot_base)^-1 · T^cam_víctima
Dos modos:
  - "arena" (recomendado): con el origen de la arena fijado se conoce el plano del piso. Cada marcador está a una
    altura conocida (tapa de la pieza; placa del AGV + montaje), así que su posición sale de cortar el rayo de
    cada esquina con ese plano. Es mucho más preciso que la profundidad de solvePnP con marcadores pequeños.
  - "directo": solo solvePnP de cada marcador (sin arena). Sirve para probar, pero la profundidad de un ArUco
    pequeño lejos de la cámara puede errar varios centímetros.
"""
from collections import deque
from datetime import datetime
import base64
import json
import math
import os
import subprocess
from pathlib import Path
from threading import Event, Lock, Thread
import time

import numpy as np

ROOT = Path(__file__).resolve().parent
LENS_FILE = ROOT / "camara_calibrada.json"      # intrínsecos de la webcam (K, distorsión, resolución)
CONFIG_FILE = ROOT / "vision_config.json"       # marcadores, montaje en el robot y origen de la arena
DICTIONARIES = {"4X4_50": 50, "4X4_100": 100, "4X4_250": 250, "5X5_50": 50, "5X5_100": 100,
                "6X6_50": 50, "6X6_250": 250, "ARUCO_ORIGINAL": 1024}
RESOLUTIONS = ((640, 480), (800, 600), (1280, 720), (1920, 1080))
# Hacia dónde apunta el borde superior del marcador del robot, en grados desde el frente del AGV (giro positivo a la izquierda).
FACING = {"frente": 0, "izquierda": 90, "atras": 180, "derecha": -90}
MIN_VIEWS = 8

DEFAULT = {
    "camera": 1, "width": 640, "height": 480,
    "dictionary": "4X4_50",
    # grasp: cuánto baja el agarre bajo el ArUco. reach / lateral: offsets del agarre en el plano, medidos sobre la
    # línea cintura -> pieza (reach + = más lejos de la cintura) y a su lado (lateral + = a la izquierda del brazo).
    "victim": {"id": 5, "side": 30.0, "height": 60.0, "grasp": 30.0, "reach": 0.0, "lateral": 0.0},
    "robot": {"id": 0, "side": 80.0, "x": -140.0, "y": 0.0, "z": 45.0, "facing": "frente", "floor": 60.0},
    # Dos ArUco en el piso: el origen (id) y el segundo (id2) a dx, dy mm del origen, en los ejes del origen
    # (x a la derecha del dibujo, y hacia su borde de arriba), los dos con el borde de arriba hacia el mismo lado.
    "arena": {"id": 1, "side": 150.0, "id2": 2, "dx": 500.0, "dy": 0.0},
    "board": {"cols": 9, "rows": 6, "square": 25.0},
    "T_cam_arena": None,
    "arena_info": None,     # cómo se fijó: marcadores usados, error de reproyección, distancia medida
}


# ---------------- utilidades geométricas ----------------
def inv(T):
    R, t = T[:3, :3], T[:3, 3]
    out = np.eye(4)
    out[:3, :3] = R.T
    out[:3, 3] = -R.T @ t
    return out


def rz(deg):
    a = math.radians(deg)
    T = np.eye(4)
    T[:2, :2] = [[math.cos(a), -math.sin(a)], [math.sin(a), math.cos(a)]]
    return T


def trans(x, y, z):
    T = np.eye(4)
    T[:3, 3] = (x, y, z)
    return T


def on_plane(cv, pixels, K, dist, T_cam_arena, z):
    """Corta el rayo de cada píxel con el plano horizontal z (mm) de la arena. Devuelve puntos en la arena."""
    normalized = cv.undistortPoints(np.asarray(pixels, dtype=np.float64).reshape(-1, 1, 2), K, dist).reshape(-1, 2)
    T = inv(T_cam_arena)
    rays = (T[:3, :3] @ np.c_[normalized, np.ones(len(normalized))].T).T
    origin = T[:3, 3]
    with np.errstate(divide="ignore", invalid="ignore"):
        s = (z - origin[2]) / rays[:, 2]
    if not np.all(np.isfinite(s)) or np.any(s <= 0):
        return None
    return origin + s[:, None] * rays


def plane_pose(points):
    """Pose plana (giro en z) de un marcador a partir de sus 4 esquinas en la arena (orden ArUco: TL, TR, BR, BL)."""
    tl, tr, br, bl = points
    x = (tr - tl) + (br - bl)
    T = rz(math.degrees(math.atan2(x[1], x[0])))
    T[:3, 3] = points.mean(axis=0)
    return T


def mean_pose(poses):
    """Promedio de varias poses: traslación media y rotación media re-ortonormalizada (SVD)."""
    stack = np.array(poses)
    U, _, Vt = np.linalg.svd(stack[:, :3, :3].sum(axis=0))
    R = U @ Vt
    if np.linalg.det(R) < 0:
        U[:, -1] *= -1
        R = U @ Vt
    out = np.eye(4)
    out[:3, :3] = R
    out[:3, 3] = stack[:, :3, 3].mean(axis=0)
    return out


def robot_mount(robot):
    """T^base_marcador del robot: posición medida (mm) y borde superior del marcador hacia `facing`."""
    return trans(robot["x"], robot["y"], robot["z"]) @ rz(FACING[robot["facing"]] - 90)


def rounded(v, n=1):
    return [round(float(x), n) for x in v]


# ---------------- configuración ----------------
def _number(value, name, lo, hi):
    if type(value) not in (int, float) or not math.isfinite(value) or not lo <= value <= hi:
        raise ValueError(f"{name}: valor entre {lo} y {hi}.")
    return float(value)


def _integer(value, name, lo, hi):
    if type(value) is not int or not lo <= value <= hi:
        raise ValueError(f"{name}: entero entre {lo} y {hi}.")
    return value


def clean_config(data, previous=None):
    """Mezcla `data` sobre la configuración previa y valida todo. Lanza ValueError con un mensaje claro."""
    base = json.loads(json.dumps(previous or DEFAULT))
    if not isinstance(data, dict):
        raise ValueError("Configuración inválida.")
    for key, value in data.items():
        if key not in DEFAULT or key in ("T_cam_arena", "arena_info"):
            continue
        if isinstance(DEFAULT[key], dict):
            if not isinstance(value, dict):
                raise ValueError("Configuración inválida: " + key)
            base[key].update({k: v for k, v in value.items() if k in DEFAULT[key]})
        else:
            base[key] = value
    cfg = base
    cfg["camera"] = _integer(cfg["camera"], "Cámara", 0, 9)
    if (cfg["width"], cfg["height"]) not in RESOLUTIONS:
        raise ValueError("Resolución no soportada.")
    if cfg["dictionary"] not in DICTIONARIES:
        raise ValueError("Diccionario ArUco desconocido.")
    size = DICTIONARIES[cfg["dictionary"]]
    ids = []
    for key, label in (("victim", "Víctima"), ("robot", "Robot"), ("arena", "Arena")):
        part = cfg[key]
        part["id"] = _integer(part["id"], f"ID de {label}", 0, size - 1)
        part["side"] = _number(part["side"], f"Lado de {label} (mm)", 5, 500)
        ids.append(part["id"])
    cfg["arena"]["id2"] = _integer(cfg["arena"]["id2"], "ID del 2.º marcador de arena", 0, size - 1)
    ids.append(cfg["arena"]["id2"])
    if len(set(ids)) != 4:
        raise ValueError("Los marcadores de víctima, robot y los dos de la arena deben tener IDs distintos.")
    for axis in ("dx", "dy"):
        cfg["arena"][axis] = _number(cfg["arena"][axis], f"Separación {axis[1].upper()} de la arena (mm)", -5000, 5000)
    if math.hypot(cfg["arena"]["dx"], cfg["arena"]["dy"]) < cfg["arena"]["side"]:
        raise ValueError("Los dos marcadores de la arena deben estar separados más que su lado.")
    # negativo = la pinza se queda por encima del ArUco (compensa si el brazo baja de más)
    cfg["victim"]["grasp"] = _number(cfg["victim"]["grasp"], "Agarre bajo el ArUco (mm)", -150, 200)
    cfg["victim"]["height"] = _number(cfg["victim"]["height"], "Altura del ArUco de la víctima (mm)", 0, 500)
    cfg["victim"]["reach"] = _number(cfg["victim"]["reach"], "Offset de agarre más lejos/cerca (mm)", -100, 100)
    cfg["victim"]["lateral"] = _number(cfg["victim"]["lateral"], "Offset de agarre izquierda/derecha (mm)", -100, 100)
    cfg["robot"]["floor"] = _number(cfg["robot"]["floor"], "Altura de la base del brazo sobre el piso (mm)", 0, 500)
    for axis in "xyz":
        cfg["robot"][axis] = _number(cfg["robot"][axis], f"Marcador del robot {axis} (mm)", -500, 500)
    if cfg["robot"]["facing"] not in FACING:
        raise ValueError("Orientación del marcador del robot desconocida.")
    board = cfg["board"]
    board["cols"] = _integer(board["cols"], "Esquinas del tablero (columnas)", 3, 20)
    board["rows"] = _integer(board["rows"], "Esquinas del tablero (filas)", 3, 20)
    board["square"] = _number(board["square"], "Lado del cuadro (mm)", 3, 200)
    return cfg


def load_config():
    try:
        saved = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
        cfg = clean_config(saved)
        if isinstance(saved.get("arena_info"), dict):
            cfg["arena_info"] = saved["arena_info"]
        T = saved.get("T_cam_arena")
        if T is not None:
            T = np.asarray(T, dtype=float)
            cfg["T_cam_arena"] = T.tolist() if T.shape == (4, 4) and np.isfinite(T).all() else None
        return cfg
    except (OSError, ValueError, TypeError, KeyError):
        return json.loads(json.dumps(DEFAULT))


def load_lens():
    """Intrínsecos guardados por la calibración (mismo formato que usaba la consola: K, distorsion, resolucion_px)."""
    try:
        data = json.loads(LENS_FILE.read_text(encoding="utf-8-sig"))
        K = np.asarray(data["K"], dtype=float)
        dist = np.asarray(data["distorsion"], dtype=float).ravel()
        size = tuple(int(v) for v in data["resolucion_px"])
        if K.shape != (3, 3) or not np.isfinite(K).all() or len(size) != 2:
            return None
        return {"K": K, "dist": dist, "size": size, "rms": data.get("rms"), "views": data.get("vistas"),
                "date": data.get("fecha")}
    except (OSError, ValueError, KeyError, TypeError):
        return None


def lens_info(lens):
    if not lens:
        return None
    return {"size": list(lens["size"]), "rms": lens["rms"], "views": lens["views"], "date": lens["date"],
            "fx": round(float(lens["K"][0, 0]), 1), "fy": round(float(lens["K"][1, 1]), 1)}


def scaled_K(lens, width, height):
    """K para otra resolución con la misma proporción; None si la proporción cambia (hay que recalibrar)."""
    w0, h0 = lens["size"]
    if (width, height) == (w0, h0):
        return lens["K"]
    if abs(width / height - w0 / h0) > 0.01:
        return None
    K = lens["K"].copy()
    K[0] *= width / w0
    K[1] *= height / h0
    return K


# ---------------- selector de webcam ----------------
def open_camera(cv, index):
    """Abre la webcam. En Windows se usa Media Foundation (MSMF): con DirectShow algunas webcams
    (probado 2026-11-29) entregan 1 cuadro por segundo. DirectShow queda solo como respaldo."""
    backends = (cv.CAP_MSMF, cv.CAP_DSHOW) if os.name == "nt" else (cv.CAP_ANY,)
    for backend in backends:
        cap = cv.VideoCapture(index, backend)
        if cap.isOpened():
            return cap
        cap.release()
    return None

def thumbnail(cv, image):
    if image is None:
        return None
    small = cv.resize(image, (160, int(160 * image.shape[0] / image.shape[1])))
    ok, jpeg = cv.imencode(".jpg", small, [cv.IMWRITE_JPEG_QUALITY, 70])
    return "data:image/jpeg;base64," + base64.b64encode(jpeg.tobytes()).decode() if ok else None


def windows_camera_names():
    """Nombres de las cámaras que ve Windows (solo informativo: el orden no siempre coincide con el número)."""
    if os.name != "nt":
        return []
    try:
        out = subprocess.run(
            ["powershell", "-NoProfile", "-Command",
             "Get-CimInstance Win32_PnPEntity | Where-Object { $_.PNPClass -in 'Camera','Image' -and $_.Status -eq 'OK' }"
             " | ForEach-Object { $_.Name }"],
            capture_output=True, text=True, timeout=8, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        return [line.strip() for line in out.stdout.splitlines() if line.strip()]
    except (OSError, subprocess.SubprocessError):
        return []


# ---------------- imágenes para imprimir ----------------
def _cv():
    try:
        import cv2
    except ImportError:
        raise ValueError("Falta OpenCV. Instálalo con: python -m pip install -r requirements.txt") from None
    return cv2


def marker_png(dictionary, marker_id, pixels=600):
    cv = _cv()
    if dictionary not in DICTIONARIES or not 0 <= marker_id < DICTIONARIES[dictionary]:
        raise ValueError("ID fuera del diccionario.")
    d = cv.aruco.getPredefinedDictionary(getattr(cv.aruco, "DICT_" + dictionary))
    img = cv.aruco.generateImageMarker(d, marker_id, pixels)
    margin = pixels // 6
    page = cv.copyMakeBorder(img, margin, margin + 40, margin, margin, cv.BORDER_CONSTANT, value=255)
    cv.putText(page, f"{dictionary}  ID {marker_id}  - mide el lado negro impreso", (margin, page.shape[0] - margin // 2 - 10),
               cv.FONT_HERSHEY_SIMPLEX, 0.6, 0, 1, cv.LINE_AA)
    return cv.imencode(".png", page)[1].tobytes()


def board_png(cols, rows, square_px=100):
    """Tablero de ajedrez con cols × rows esquinas interiores (cuadros = esquinas + 1)."""
    cv = _cv()
    if not (3 <= cols <= 20 and 3 <= rows <= 20):
        raise ValueError("Tablero entre 3 y 20 esquinas.")
    sq = (np.indices((rows + 1, cols + 1)).sum(axis=0) % 2 * 255).astype(np.uint8)
    img = np.kron(sq, np.ones((square_px, square_px), dtype=np.uint8))
    margin = square_px // 2
    page = cv.copyMakeBorder(img, margin, margin, margin, margin, cv.BORDER_CONSTANT, value=255)
    return cv.imencode(".png", page)[1].tobytes()


# ---------------- webcam + detección ----------------
class Vision:
    def __init__(self):
        self.cfg = load_config()
        self.lens = load_lens()
        self.stop_event = Event()
        self.worker = None
        self.lock = Lock()
        self.mode = "aruco"             # "aruco" | "lente" (tablero de calibración)
        self.frame = None               # último JPEG
        self.seq = 0
        self.status = "Webcam cerrada."
        self.data = None                # detecciones del último cuadro (para la interfaz)
        self.fps = 0.0
        self.views = []                 # esquinas del tablero capturadas para calibrar
        self.view_size = None
        self.board_last = None          # (esquinas, tiempo, patrón, (ancho, alto)) del último tablero visto
        self.board_busy = False         # la búsqueda del tablero corre en otro hilo para no frenar el video
        self.other_busy = False         # búsqueda de marcadores de otros diccionarios (aviso de diccionario equivocado)
        self.other_at = 0.0
        self.other_found = None         # (texto, tiempo)
        self.arena_samples = deque(maxlen=30)
        self.scan = {"busy": False, "cams": [], "names": [], "done": False}

    # ----- control -----
    @property
    def running(self):
        return bool(self.worker and self.worker.is_alive())

    def start(self, changes=None):
        if changes:
            self.configure(changes)
        if self.running:
            self.stop()
        cv = _cv()
        self.stop_event.clear()
        self.status = f"Abriendo la webcam {self.cfg['camera']}…"
        self.worker = Thread(target=self.loop, args=(cv,), daemon=True)
        self.worker.start()

    def stop(self):
        self.stop_event.set()
        if self.worker:
            self.worker.join(timeout=2)
        self.worker = None
        self.frame = None
        self.data = None
        self.status = "Webcam cerrada."

    def configure(self, changes):
        cfg = clean_config(changes, self.cfg)
        cfg["T_cam_arena"] = self.cfg.get("T_cam_arena")
        cfg["arena_info"] = self.cfg.get("arena_info")
        reopen = self.running and any(cfg[k] != self.cfg[k] for k in ("camera", "width", "height"))
        self.cfg = cfg
        self.save()
        if reopen:
            self.start()
        return cfg

    def save(self):
        try:
            CONFIG_FILE.write_text(json.dumps(self.cfg, indent=2, ensure_ascii=False), encoding="utf-8")
        except OSError as exc:     # ValueError: que consola.py no lo trate como fallo del puerto serie
            raise ValueError("No se pudo guardar vision_config.json: " + str(exc)) from None

    def set_mode(self, mode):
        if mode not in ("aruco", "lente"):
            raise ValueError("Modo desconocido.")
        self.mode = mode

    # ----- selector de webcam -----
    def start_scan(self):
        """Busca webcams en segundo plano (abrirlas tarda) para no frenar el manejo del AGV."""
        if self.scan["busy"]:
            return
        cv = _cv()
        self.scan = {"busy": True, "cams": [], "names": self.scan.get("names", []), "done": False}
        Thread(target=self.scan_worker, args=(cv,), daemon=True).start()

    def scan_worker(self, cv):
        cams, names = [], []
        try:
            names = windows_camera_names()
            in_use = self.cfg["camera"] if self.running else None
            misses = 0
            for index in range(8):
                if index == in_use:            # la que ya está abierta: se usa el último cuadro
                    cams.append({"index": index, "size": self.data.get("size") if self.data else None, "in_use": True,
                                 "thumb": thumbnail(cv, cv.imdecode(np.frombuffer(self.frame, np.uint8), cv.IMREAD_COLOR))
                                 if self.frame else None})
                    continue
                cap = open_camera(cv, index)
                ok, image = cap.read() if cap is not None else (False, None)
                for _ in range(3):             # los primeros cuadros suelen salir negros
                    if ok:
                        ok2, image2 = cap.read()
                        if ok2:
                            image = image2
                if cap is not None:
                    cap.release()
                if ok and image is not None:
                    misses = 0
                    cams.append({"index": index, "size": [image.shape[1], image.shape[0]], "in_use": False,
                                 "thumb": thumbnail(cv, image)})
                else:
                    misses += 1
                    if misses >= 2 and cams:
                        break
        finally:
            self.scan = {"busy": False, "cams": cams, "names": names, "done": True}

    # ----- calibración de la lente -----
    def lens_capture(self):
        if self.mode != "lente":
            raise ValueError("Cambia a modo Tablero para capturar vistas.")
        last = self.board_last
        b = self.cfg["board"]
        if not last or time.monotonic() - last[1] > 1.0 or last[2] != (b["cols"], b["rows"]):
            raise ValueError("No se ve el tablero completo. Que se vean todas las esquinas, sin reflejos.")
        with self.lock:
            size = last[3]              # la resolución que de verdad entrega la cámara
            if self.view_size != size:
                self.views, self.view_size = [], size
            self.views.append(last[0])
        return len(self.views)

    def lens_reset(self):
        with self.lock:
            self.views = []

    def lens_calibrate(self):
        cv = _cv()
        with self.lock:
            views, size = list(self.views), self.view_size
        if len(views) < MIN_VIEWS:
            raise ValueError(f"Captura al menos {MIN_VIEWS} vistas del tablero (llevas {len(views)}).")
        b = self.cfg["board"]
        grid = np.zeros((b["rows"] * b["cols"], 3), np.float32)
        grid[:, :2] = np.mgrid[0:b["cols"], 0:b["rows"]].T.reshape(-1, 2) * b["square"]
        if any(len(v) != len(grid) for v in views):
            raise ValueError("Cambiaste el tablero a media captura. Borra las vistas y vuelve a capturar.")
        rms, K, dist, _, _ = cv.calibrateCamera([grid] * len(views), views, size, None, None)
        data = {"K": K.tolist(), "distorsion": dist.ravel().tolist(), "resolucion_px": list(size),
                "rms": round(float(rms), 3), "vistas": len(views), "fecha": datetime.now().isoformat(timespec="seconds"),
                "tablero": b}
        try:
            LENS_FILE.write_text(json.dumps(data, indent=2), encoding="utf-8")
        except OSError as exc:
            raise ValueError("No se pudo guardar camara_calibrada.json: " + str(exc)) from None
        self.lens = load_lens()
        return lens_info(self.lens)

    # ----- origen de la arena -----
    def arena_set(self):
        """Fija T^cam_arena. Con los dos marcadores del piso: solvePnP con las 8 esquinas de varios cuadros
        (la cámara está quieta); con solo el origen: promedio de sus poses."""
        cv = _cv()
        now = time.monotonic()
        samples = [s for s in self.arena_samples if now - s["at"] < 1.5]
        if len(samples) < 5:
            raise ValueError("No se ve el marcador de origen de la arena. Ponlo en el piso, a la vista, y espera un segundo.")
        a = self.cfg["arena"]
        pairs = [s for s in samples if s["q2"] is not None]
        T0 = mean_pose([s["T"] for s in samples])
        info = {"markers": 1, "rms": None, "measured": None, "expected": [a["dx"], a["dy"]]}
        if len(pairs) >= 5:
            h = a["side"] / 2
            square = np.array([[-h, h, 0], [h, h, 0], [h, -h, 0], [-h, -h, 0]], dtype=np.float64)
            second = square + [a["dx"], a["dy"], 0]
            obj = np.vstack([np.vstack([square, second]) for _ in pairs])
            img = np.vstack([np.vstack([s["q1"], s["q2"]]) for s in pairs]).astype(np.float64)
            K, dist = pairs[-1]["K"], pairs[-1]["dist"]
            rvec0 = cv.Rodrigues(T0[:3, :3])[0]
            ok, rvec, tvec = cv.solvePnP(obj, img, K, dist, rvec0, T0[:3, 3].reshape(3, 1).copy(),
                                         useExtrinsicGuess=True, flags=cv.SOLVEPNP_ITERATIVE)
            if not ok:
                raise ValueError("No se pudo resolver la arena con los dos marcadores.")
            proj, _ = cv.projectPoints(obj, rvec, tvec, K, dist)
            rms = float(np.sqrt(np.mean(np.sum((proj.reshape(-1, 2) - img) ** 2, axis=1))))
            T0 = np.eye(4)
            T0[:3, :3] = cv.Rodrigues(rvec)[0]
            T0[:3, 3] = tvec.ravel()
            measured = np.mean([s["pair"] for s in pairs if s["pair"] is not None], axis=0) if any(
                s["pair"] is not None for s in pairs) else None
            info.update(markers=2, rms=round(rms, 2), measured=rounded(measured) if measured is not None else None)
        self.cfg["T_cam_arena"] = T0.tolist()
        self.cfg["arena_info"] = info
        self.save()
        return info

    def arena_clear(self):
        self.cfg["T_cam_arena"] = None
        self.cfg["arena_info"] = None
        self.save()

    # ----- estado para la interfaz -----
    def header(self):
        return {"seq": self.seq, "running": self.running, "status": self.status, "fps": round(self.fps, 1),
                "mode": self.mode, "views": len(self.views), "data": self.data}

    def state(self):
        return {**self.header(), "config": self.cfg, "scan": self.scan, "lens": lens_info(self.lens), "min_views": MIN_VIEWS,
                "facing": list(FACING), "dictionaries": list(DICTIONARIES), "resolutions": [list(r) for r in RESOLUTIONS]}

    # ----- hilo de captura -----
    def open(self, cv):
        cfg = self.cfg
        cap = open_camera(cv, cfg["camera"])
        if cap is None:
            return None
        cap.set(cv.CAP_PROP_FRAME_WIDTH, cfg["width"])     # si la cámara no la soporta, entrega la suya y se usa esa
        cap.set(cv.CAP_PROP_FRAME_HEIGHT, cfg["height"])
        return cap

    def loop(self, cv):
        cap = self.open(cv)
        if cap is None:
            self.status = (f"No se pudo abrir la webcam {self.cfg['camera']}. Revisa el cable USB o prueba otro número "
                           "(0 suele ser la cámara de la laptop).")
            return
        detector = None
        dict_name = None
        history = deque(maxlen=15)      # ¿se vio la víctima en los últimos cuadros? (confianza)
        smooth = {}
        stamps = deque(maxlen=30)
        fails = 0
        try:
            while not self.stop_event.is_set():
                ok, image = cap.read()
                if not ok or image is None:
                    fails += 1
                    if fails > 30:
                        self.status = "La webcam dejó de enviar imagen."
                        break
                    time.sleep(0.03)
                    continue
                fails = 0
                now = time.monotonic()
                stamps.append(now)
                self.fps = (len(stamps) - 1) / (stamps[-1] - stamps[0]) if len(stamps) > 1 and stamps[-1] > stamps[0] else 0.0
                h, w = image.shape[:2]
                cfg = self.cfg
                if cfg["dictionary"] != dict_name:
                    params = cv.aruco.DetectorParameters()
                    params.cornerRefinementMethod = cv.aruco.CORNER_REFINE_SUBPIX
                    detector = cv.aruco.ArucoDetector(
                        cv.aruco.getPredefinedDictionary(getattr(cv.aruco, "DICT_" + cfg["dictionary"])), params)
                    dict_name = cfg["dictionary"]
                if self.mode == "lente":
                    data, status = self.board_frame(cv, image)
                else:
                    data, status = self.aruco_frame(cv, detector, image, cfg, now, history, smooth)
                if (w, h) != (cfg["width"], cfg["height"]):
                    status += f" · la webcam entrega {w}×{h} (no soporta {cfg['width']}×{cfg['height']})"
                ok, jpeg = cv.imencode(".jpg", image, [cv.IMWRITE_JPEG_QUALITY, 80])
                if ok:
                    data["size"] = [w, h]
                    self.frame, self.data, self.status = jpeg.tobytes(), data, status
                    self.seq += 1
        except Exception as exc:          # el hilo no debe morir en silencio: se informa en la interfaz
            self.status = "Visión: " + str(exc)
        finally:
            cap.release()
            self.frame = None
            if self.stop_event.is_set():
                self.status = "Webcam cerrada."

    def board_frame(self, cv, image):
        """Modo Tablero: el video sigue a toda velocidad y la búsqueda corre en otro hilo con la imagen reducida."""
        b = self.cfg["board"]
        pattern = (b["cols"], b["rows"])
        if not self.board_busy:
            self.board_busy = True
            Thread(target=self.board_detect, args=(cv, image.copy(), pattern), daemon=True).start()
        last = self.board_last
        found = bool(last and time.monotonic() - last[1] < 0.5 and last[2] == pattern)
        if found:
            cv.drawChessboardCorners(image, pattern, last[0], True)
        for c in self.views[-40:]:      # lo ya capturado, para cubrir toda la imagen
            x, y, ww, hh = cv.boundingRect(c)
            cv.rectangle(image, (x, y), (x + ww, y + hh), (140, 140, 140), 1)
        n = len(self.views)
        squares = f"{b['cols'] + 1}×{b['rows'] + 1} cuadros"
        status = f"Tablero de {squares} detectado" if found else f"Buscando tablero de {squares}…"
        return {"board": found}, status + f" · {n} vistas"

    def board_detect(self, cv, image, pattern):
        """Busca el tablero en una copia a ≤640 px de ancho (a 720p puede tardar segundos) y afina en resolución completa."""
        try:
            gray = cv.cvtColor(image, cv.COLOR_BGR2GRAY)
            h, w = gray.shape
            scale = min(1.0, 640 / w)
            small = cv.resize(gray, None, fx=scale, fy=scale, interpolation=cv.INTER_AREA) if scale < 1 else gray
            found, corners = cv.findChessboardCorners(
                small, pattern, flags=cv.CALIB_CB_ADAPTIVE_THRESH | cv.CALIB_CB_NORMALIZE_IMAGE | cv.CALIB_CB_FAST_CHECK)
            if not found:               # más robusto con desenfoque o luz dispareja
                found, corners = cv.findChessboardCornersSB(small, pattern, flags=cv.CALIB_CB_NORMALIZE_IMAGE)
            if found:
                corners = (corners.reshape(-1, 1, 2) / scale).astype(np.float32)
                corners = cv.cornerSubPix(gray, corners, (11, 11), (-1, -1),
                                          (cv.TERM_CRITERIA_EPS + cv.TERM_CRITERIA_MAX_ITER, 30, 0.01))
                self.board_last = (corners, time.monotonic(), pattern, (w, h))
        except cv.error:
            pass
        finally:
            self.board_busy = False

    def aruco_frame(self, cv, detector, image, cfg, now, history, smooth):
        gray = cv.cvtColor(image, cv.COLOR_BGR2GRAY)
        corners, ids, _ = detector.detectMarkers(gray)
        h, w = gray.shape
        K = scaled_K(self.lens, w, h) if self.lens else None
        dist = self.lens["dist"] if self.lens else None
        roles = {cfg["victim"]["id"]: "victim", cfg["robot"]["id"]: "robot", cfg["arena"]["id"]: "arena",
                 cfg["arena"]["id2"]: "arena2"}
        labels = {"victim": "VICTIMA", "robot": "ROBOT", "arena": "ARENA 1", "arena2": "ARENA 2"}
        colors = {"victim": (60, 150, 255), "robot": (217, 176, 143), "arena": (200, 200, 200), "arena2": (200, 200, 200)}
        seen, poses, centers, quads = [], {}, {}, {}
        if ids is not None:
            cv.aruco.drawDetectedMarkers(image, corners, ids, (120, 120, 120))
            for c, tag in zip(corners, ids.ravel()):
                tag = int(tag)
                seen.append(tag)
                role = roles.get(tag)
                if not role or role in centers:
                    continue
                pts = c.reshape(4, 2)
                centers[role] = pts.mean(axis=0)
                quads[role] = pts
                cv.polylines(image, [pts.astype(np.int32)], True, colors[role], 2, cv.LINE_AA)
                top = pts[:, 1].argmin()
                cv.putText(image, labels[role], (int(pts[top][0]) - 20, int(pts[top][1]) - 8),
                           cv.FONT_HERSHEY_SIMPLEX, 0.5, colors[role], 1, cv.LINE_AA)
                if K is None:
                    continue
                half = cfg["arena" if role == "arena2" else role]["side"] / 2
                obj = np.array([[-half, half, 0], [half, half, 0], [half, -half, 0], [-half, -half, 0]], dtype=float)
                ok, rvec, tvec = cv.solvePnP(obj, pts, K, dist, flags=cv.SOLVEPNP_IPPE_SQUARE)
                if ok and np.isfinite(tvec).all() and tvec.ravel()[2] > 0:
                    T = np.eye(4)
                    T[:3, :3] = cv.Rodrigues(rvec)[0]
                    T[:3, 3] = tvec.ravel()
                    poses[role] = T
                    cv.drawFrameAxes(image, K, dist, rvec, tvec, half)

        pair = None      # dónde ve la cámara el 2.º marcador respecto al origen (para comprobar las medidas)
        if "arena" in poses and "arena2" in poses:
            rel = inv(poses["arena"]) @ poses["arena2"]
            pair = rel[:2, 3]
        if "arena" in poses:
            self.arena_samples.append({"T": poses["arena"], "q1": quads["arena"], "q2": quads.get("arena2"),
                                       "pair": pair, "K": K, "dist": dist, "at": now})
        T_arena = np.asarray(cfg["T_cam_arena"]) if cfg.get("T_cam_arena") is not None else None
        if T_arena is not None and K is not None:   # ejes del origen fijado, aunque ya no esté el marcador
            rvec = cv.Rodrigues(T_arena[:3, :3])[0]
            cv.drawFrameAxes(image, K, dist, rvec, T_arena[:3, 3], 60, 2)

        out = {"seen": sorted(set(seen)), "lens": K is not None, "arena_set": T_arena is not None,
               "arena_live": "arena" in poses, "arena2_live": "arena2" in quads,
               "arena_pair": rounded(pair) if pair is not None else None, "victim": None, "robot": None}
        mount = robot_mount(cfg["robot"])

        # Robot: con arena, esquinas proyectadas al plano del marcador (altura = base sobre el piso + montaje).
        T_cam_base = None
        if "robot" in quads and K is not None:
            T_cam_marker = poses.get("robot")
            robot = {"cam": None, "arena": None}
            if T_arena is not None:
                pts = on_plane(cv, quads["robot"], K, dist, T_arena, cfg["robot"]["floor"] + cfg["robot"]["z"])
                if pts is not None:
                    T_cam_marker = T_arena @ plane_pose(pts)
                    T_arena_base = plane_pose(pts) @ inv(mount)
                    heading = math.degrees(math.atan2(T_arena_base[1, 0], T_arena_base[0, 0]))
                    robot["arena"] = rounded([*T_arena_base[:2, 3], heading])
            if T_cam_marker is not None:
                robot["cam"] = rounded(T_cam_marker[:3, 3])
                T_cam_base = T_cam_marker @ inv(mount)
                out["robot"] = robot

        history.append("victim" in centers)
        if "victim" in centers:
            u, v = centers["victim"]
            cv.drawMarker(image, (int(u), int(v)), colors["victim"], cv.MARKER_CROSS, 26, 2, cv.LINE_AA)
            victim = {"px": rounded(centers["victim"], 0), "conf": round(sum(history) / len(history), 2),
                      "cam": None, "base": None, "grasp": None, "arena": None, "via": None}
            T_cam_victim = poses.get("victim")
            if T_arena is not None and K is not None:    # centro del tag cortado con el plano de la tapa
                pts = on_plane(cv, [centers["victim"]], K, dist, T_arena, cfg["victim"]["height"])
                if pts is not None:
                    victim["arena"] = rounded(pts[0])
                    T_cam_victim = T_arena @ trans(*pts[0])
            if T_cam_victim is not None:
                tag = T_cam_victim[:, 3]
                victim["cam"] = self.smoothed(smooth, "cam", tag[:3], now)
                if T_cam_base is not None:
                    to_base = inv(T_cam_base)
                    top = (to_base @ tag)[:3]
                    victim["base"] = self.smoothed(smooth, "base", top, now)
                    # Agarre: bajar en vertical (z del brazo), no sobre la normal del ArUco, que en un marcador
                    # pequeño sale inclinada y corría el agarre de lado. Luego, los offsets en el plano.
                    g = top - np.array([0.0, 0.0, cfg["victim"]["grasp"]])
                    r = math.hypot(g[0], g[1])
                    if r > 1e-6:    # offsets de agarre en la dirección cintura -> pieza y a su izquierda
                        u = np.array([g[0] / r, g[1] / r, 0.0])
                        g = g + cfg["victim"]["reach"] * u + cfg["victim"]["lateral"] * np.array([-u[1], u[0], 0.0])
                    victim["grasp"] = self.smoothed(smooth, "grasp", g, now)
                    victim["reach"] = round(float(math.hypot(*victim["grasp"][:2])), 1)
                    victim["via"] = "arena" if T_arena is not None else "directo"
            out["victim"] = victim

        if not seen and not self.other_busy and now - self.other_at > 1.5:
            self.other_busy, self.other_at = True, now
            Thread(target=self.probe_dictionaries, args=(cv, gray.copy(), cfg["dictionary"]), daemon=True).start()
        other = self.other_found if self.other_found and now - self.other_found[1] < 3 and not seen else None
        out["other"] = other[0] if other else None
        if other:
            status = other[0]
        elif K is None:
            status = "Sin calibración de lente: se detectan los ArUco, pero no hay coordenadas en mm."
        elif not seen:
            status = "Sin marcadores a la vista."
        else:
            names = [labels[roles[t]].capitalize() for t in sorted(set(seen)) if t in roles]
            status = "Detectados: " + (", ".join(names) if names else "ningún ID configurado")
            others = [str(t) for t in sorted(set(seen)) if t not in roles]
            if others:
                status += " · otros IDs: " + ", ".join(others)
            if out["victim"] and out["victim"]["cam"] and not out["robot"]:
                status += " · falta ver el robot para la posición respecto al brazo"
        if self.lens and K is None:
            status = (f"La lente se calibró a {self.lens['size'][0]}×{self.lens['size'][1]}; esta resolución tiene otra "
                      "proporción. Vuelve a esa resolución o recalibra.")
        return out, status

    def probe_dictionaries(self, cv, gray, current):
        """Si no se ve nada con el diccionario elegido, busca en los demás para avisar del error de impresión."""
        try:
            found = []
            for name in ("4X4_50", "5X5_50", "6X6_50", "7X7_50", "ARUCO_ORIGINAL", "APRILTAG_36h11"):
                if name == current:
                    continue
                d = cv.aruco.getPredefinedDictionary(getattr(cv.aruco, "DICT_" + name))
                _, ids, _ = cv.aruco.ArucoDetector(d, cv.aruco.DetectorParameters()).detectMarkers(gray)
                if ids is not None:
                    found.append(f"{name.split('_')[0]} (ID {', '.join(str(int(i)) for i in sorted(set(ids.ravel())))})")
            if found:
                self.other_found = ("Hay marcadores de otro diccionario: " + "; ".join(found)
                                    + f". La consola busca {current}: imprime el marcador desde Visión o cambia el diccionario.",
                                    time.monotonic())
        except cv.error:
            pass
        finally:
            self.other_busy = False

    @staticmethod
    def smoothed(store, key, xyz, now):
        prev = store.get(key)
        xyz = np.asarray(xyz, dtype=float)
        if prev is not None and now - prev[1] <= 0.4:
            xyz = 0.4 * xyz + 0.6 * prev[0]
        store[key] = (xyz, now)
        return rounded(xyz)
