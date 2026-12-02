"""Detector ArUco (diccionario 4X4_50): víctima ID 5, AGV ID 0, arena ID 1 (origen) e ID 2.

En operación, la clase Vision de gui/consola/vision.py corre la captura (MSMF) en un hilo, detecta los marcadores,
los proyecta a la arena y publica las detecciones a la interfaz. Esta función es la detección mínima para usarla
sobre imágenes sueltas:

    python -m vision.aruco_detector foto.jpg
"""
import sys

import numpy as np

from . import live

Vision = live.Vision   # clase completa de la consola (captura, detección, arena), re-exportada

ROLES = {5: "victim", 0: "robot", 1: "arena_origin", 2: "arena_second"}


def detect_markers(image, dictionary="DICT_4X4_50"):
    """Detecta marcadores ArUco en una imagen BGR.

    Devuelve: lista de dicts {"id", "role", "corners" (4×2 px, orden TL, TR, BR, BL), "center" (px)}.
    """
    import cv2
    detector = cv2.aruco.ArucoDetector(cv2.aruco.getPredefinedDictionary(getattr(cv2.aruco, dictionary)),
                                       cv2.aruco.DetectorParameters())
    corners, ids, _ = detector.detectMarkers(cv2.cvtColor(image, cv2.COLOR_BGR2GRAY))
    found = []
    for quad, tag in zip(corners, [] if ids is None else ids.ravel()):
        pts = quad.reshape(4, 2)
        found.append({"id": int(tag), "role": ROLES.get(int(tag)), "corners": pts, "center": pts.mean(axis=0)})
    return found


if __name__ == "__main__":
    import cv2
    for marker in detect_markers(cv2.imread(sys.argv[1])):
        print(marker["id"], marker["role"], np.round(marker["center"], 1))
