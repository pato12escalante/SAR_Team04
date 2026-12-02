"""Transformaciones cámara → arena → base del brazo.

1. T_cam_arena se resuelve con solvePnP sobre las 8 esquinas de los marcadores de piso ID 1 e ID 2
   (Vision.arena_set en gui/consola/vision.py).
2. Cada píxel se convierte en un rayo (undistortPoints + K) y se corta con el plano de altura conocida z = h
   del marcador: p_arena = o + s·r. Es más preciso que la profundidad de solvePnP de un marcador pequeño.
3. La pose del AGV en la arena (marcador ID 0) y su montaje T_base_marcador dan p_brazo = (T_arena_AGV·T_montaje)⁻¹·p_arena.
"""
import numpy as np

from . import live

# utilidades geométricas de la consola, re-exportadas
inv, rz, trans = live.inv, live.rz, live.trans
on_plane, plane_pose, mean_pose, robot_mount = live.on_plane, live.plane_pose, live.mean_pose, live.robot_mount


def arena_to_arm(point_arena, T_arena_marker, T_arm_marker):
    """Convierte un punto de la arena (mm) al marco del brazo.

    Parámetros: T_arena_marker = pose del marcador del AGV en la arena; T_arm_marker = montaje del marcador
    respecto a la base del brazo (robot_mount). Devuelve: punto 3D en mm, marco del brazo.
    """
    T_arena_arm = T_arena_marker @ inv(T_arm_marker)
    return (inv(T_arena_arm) @ np.r_[np.asarray(point_arena, dtype=float), 1.0])[:3]
