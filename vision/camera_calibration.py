"""Calibración de intrínsecos con un tablero de ajedrez (por defecto 9×6 esquinas internas, cuadro de 21 mm).

En la consola se hace en vivo desde la pestaña Visión (Vision.lens_capture / lens_calibrate). Este script hace lo
mismo con una carpeta de fotos y guarda el resultado en el formato que lee la consola (camara_calibrada.json):

    python -m vision.camera_calibration carpeta_fotos [--cols 9 --rows 6 --square 21]
"""
import argparse
import json
from datetime import datetime
from pathlib import Path

import numpy as np

from . import CALIBRATION_DATA


def calibrate(images, cols=9, rows=6, square=21.0):
    """Calibra la cámara con imágenes BGR del tablero.

    Devuelve: dict {"K", "distorsion", "resolucion_px", "rms", "vistas"} (K en px, distorsión k1 k2 p1 p2 k3).
    """
    import cv2
    grid = np.zeros((rows * cols, 3), np.float32)
    grid[:, :2] = np.mgrid[0:cols, 0:rows].T.reshape(-1, 2) * square
    views, size = [], None
    for image in images:
        gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
        size = gray.shape[::-1]
        found, corners = cv2.findChessboardCornersSB(gray, (cols, rows), flags=cv2.CALIB_CB_NORMALIZE_IMAGE)
        if found:
            views.append(corners.astype(np.float32))
    if len(views) < 8:
        raise ValueError(f"Se necesitan al menos 8 vistas válidas del tablero; hay {len(views)}.")
    rms, K, dist, _, _ = cv2.calibrateCamera([grid] * len(views), views, size, None, None)
    return {"K": K.tolist(), "distorsion": dist.ravel().tolist(), "resolucion_px": list(size),
            "rms": round(float(rms), 3), "vistas": len(views), "fecha": datetime.now().isoformat(timespec="seconds"),
            "tablero": {"cols": cols, "rows": rows, "square": square}}


if __name__ == "__main__":
    import cv2
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("carpeta")
    parser.add_argument("--cols", type=int, default=9)
    parser.add_argument("--rows", type=int, default=6)
    parser.add_argument("--square", type=float, default=21.0)
    parser.add_argument("--salida", default=str(CALIBRATION_DATA / "camara_calibrada.json"))
    args = parser.parse_args()
    files = sorted(p for p in Path(args.carpeta).iterdir() if p.suffix.lower() in (".jpg", ".jpeg", ".png"))
    result = calibrate([cv2.imread(str(p)) for p in files], args.cols, args.rows, args.square)
    Path(args.salida).write_text(json.dumps(result, indent=2), encoding="utf-8")
    print(f"RMS {result['rms']} px con {result['vistas']} vistas → {args.salida}")
