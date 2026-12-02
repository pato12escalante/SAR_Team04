"""Visión eye-to-hand con ArUco (webcam fija). La implementación en vivo es gui/consola/vision.py.

Ese archivo se carga aquí como `live` (con otro nombre de módulo, porque este paquete también se llama vision).
"""
import importlib.util
from pathlib import Path

CONSOLA = Path(__file__).resolve().parents[1] / "gui" / "consola"
CALIBRATION_DATA = Path(__file__).resolve().parent / "calibration_data"

_spec = importlib.util.spec_from_file_location("consola_vision", CONSOLA / "vision.py")
live = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(live)
