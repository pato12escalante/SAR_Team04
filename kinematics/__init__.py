"""Biblioteca de cinemática del brazo RRRR (FK, IK analítica y numérica, jacobiano, trayectorias, manipulabilidad).

La implementación que usa el robot en operación vive en gui/consola/modelo.py y gui/consola/brazo_dh.py
(la consola la importa directamente). Estos módulos exponen esas mismas funciones con nombres y documentación
por tema, para que las pruebas de simulation/ y cualquier otro script usen exactamente el código del robot.
"""
import sys
from pathlib import Path

CONSOLA = Path(__file__).resolve().parents[1] / "gui" / "consola"
if str(CONSOLA) not in sys.path:
    sys.path.insert(0, str(CONSOLA))
