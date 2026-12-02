"""Punto de entrada de la GUI de supervisión.

Arranca el servidor local gui/consola/consola.py (HTTP en 127.0.0.1:8765), que sirve la interfaz web ya compilada
(gui/interfaz/out) y es el único que habla con el ESP32 del AGV (USB o TCP 192.168.4.1:3333).

    python gui/main.py [--puerto 8765] [--no-abrir]
"""
import runpy
import sys
from pathlib import Path

CONSOLA = Path(__file__).resolve().parent / "consola"

if __name__ == "__main__":
    sys.path.insert(0, str(CONSOLA))
    sys.argv[0] = str(CONSOLA / "consola.py")
    runpy.run_path(str(CONSOLA / "consola.py"), run_name="__main__")
