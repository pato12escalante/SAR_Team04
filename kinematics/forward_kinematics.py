"""Cinemática directa del brazo RRRR con la convención DH estándar (Craig).

Parámetros medidos en el CAD (mm): d1 = 78, a2 = 130, a3 = 95, a4 = 115.35, d4 = 22.46 (desfase lateral del TCP).
Marco del brazo: x al frente del AGV, y a la izquierda, z = 0 en la placa superior del chasis (piso en z = −60).
Ángulos en radianes.
"""
import numpy as np

from . import CONSOLA  # noqa: F401  (agrega gui/consola al path)
import modelo
from brazo_dh import directa

DH_PARAMS = dict(zip(("d1", "a2", "a3", "a4", "d4"), modelo.DH))
JOINT_LIMITS_RAD = modelo.LIMITS
STRAIGHT_POSE = modelo.RECTO   # q = (0, 90°, 0, 0): todos los servos a 90°
HOME_POSE = modelo.HOME        # q = (0, 135°, −90°, −45°): pose del botón HOME


def dh_transform(theta, d, a, alpha):
    """Matriz homogénea A_i de un eslabón DH.

    Parámetros: theta (rad), d (mm), a (mm), alpha (rad).
    Devuelve: arreglo 4×4.
    """
    return modelo._dh(theta, d, a, alpha)


def link_frames(joint_angles):
    """Marcos T0_0 … T0_4 (base, cintura, hombro, codo, TCP) para q = [q1, q2, q3, q4] en rad.

    Devuelve: lista de 5 matrices 4×4.
    """
    return modelo.frames(np.asarray(joint_angles, dtype=float))


def forward_kinematics(joint_angles):
    """T0_4 = A1·A2·A3·A4: pose del TCP respecto a la base del brazo (matriz 4×4, mm)."""
    return directa(np.asarray(joint_angles, dtype=float), *modelo.DH)


def tcp_pose(joint_angles):
    """Pose de tarea [x, y, z, φ] del TCP: posición en mm y φ = q2 + q3 + q4 (pitch de la pinza, rad)."""
    return modelo.task(np.asarray(joint_angles, dtype=float))


def collision(joint_angles):
    """Nombre del obstáculo (suelo, chasis, ruedas) que toca el brazo en la pose dada, o None."""
    return modelo.collision(np.asarray(joint_angles, dtype=float))


if __name__ == "__main__":
    for name, q in (("RECTO", STRAIGHT_POSE), ("HOME", HOME_POSE)):
        x, y, z, phi = tcp_pose(q)
        print(f"{name}: TCP = ({x:.1f}, {y:.1f}, {z:.1f}) mm, φ = {np.degrees(phi):.1f}°")
