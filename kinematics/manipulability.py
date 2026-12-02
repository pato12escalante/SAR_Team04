"""Índices de manipulabilidad y cercanía a singularidades.

w(q) = sqrt(det(J·Jᵀ)) = |det J| (J es cuadrada) y κ(q) = σ_max / σ_min de la jacobiana escalada S·J.
"""
import numpy as np

from .jacobian import jacobian, scaled_jacobian


def manipulability(joint_angles):
    """w(q) = sqrt(det(J Jᵀ)) en mm³."""
    J = jacobian(joint_angles)
    return float(np.sqrt(max(np.linalg.det(J @ J.T), 0.0)))


def condition_number(joint_angles):
    """κ(S·J) = σ_max / σ_min; infinito en una singularidad."""
    s = np.linalg.svd(scaled_jacobian(joint_angles), compute_uv=False)
    return float(s[0] / s[-1]) if s[-1] > 1e-12 else float("inf")


def velocity_ellipsoid(joint_angles):
    """Semiejes y direcciones del elipsoide de velocidad lineal del TCP (bloque 3×4 de posición de J).

    Devuelve: (semiejes en mm/rad, matriz 3×3 con las direcciones en columnas).
    """
    Jv = jacobian(joint_angles)[:3]
    U, s, _ = np.linalg.svd(Jv)
    return s, U
