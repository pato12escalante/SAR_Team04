"""Jacobiano geométrico del brazo para la tarea [x, y, z, φ].

Columnas lineales: J_vi = z_{i−1} × (p_TCP − p_{i−1}) con los marcos DH; fila angular: φ = q2 + q3 + q4,
por lo que la última fila es [0, 1, 1, 1]. Es cuadrado (4×4), así que det(J) indica las singularidades.
"""
import numpy as np

from . import CONSOLA  # noqa: F401
import modelo

TASK_SCALE = modelo.SCALE   # [1, 1, 1, 100]: pondera el error angular frente al de posición


def jacobian(joint_angles):
    """J(q) 4×4: filas [ẋ, ẏ, ż, φ̇] en mm/rad y rad/rad."""
    return modelo.jacobian(np.asarray(joint_angles, dtype=float))


def scaled_jacobian(joint_angles):
    """S·J(q) con S = diag(1, 1, 1, 100), la que usan los solucionadores numéricos."""
    return TASK_SCALE[:, None] * jacobian(joint_angles)
