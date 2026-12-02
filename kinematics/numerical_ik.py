"""Cinemática inversa numérica: Newton–Raphson y Levenberg–Marquardt (mínimos cuadrados amortiguados).

Ambos iteran q_{k+1} = q_k + Δq sobre el error de tarea e = [x, y, z, φ]_meta − f(q_k):
- Newton–Raphson: Δq = J⁻¹ e.
- Levenberg–Marquardt: Δq = (JᵀJ + λ²I)⁻¹ Jᵀ e, con λ adaptativo (se duplica si el paso empeora el error,
  se divide entre 1.7 si mejora).
El error angular se escala ×100 para que 1° pese como ≈1.7 mm, el paso se limita a 0.35 rad y q se recorta a los
límites de los servos. Criterio de paro: ‖e_pos‖ < 0.15 mm y |e_φ| < 0.002 rad, o 80 iteraciones.
"""
import numpy as np

from . import CONSOLA  # noqa: F401
import modelo


def newton_raphson(goal, seed):
    """IK por Newton–Raphson desde `seed` (rad).

    Devuelve: dict {"q" (grados), "history" (‖e‖ por iteración, mm), "error" (mm), "pitch_error" (grados),
    "collision", "valid"}.
    """
    return modelo.solve(np.asarray(goal, dtype=float), np.asarray(seed, dtype=float).copy(), False)


def levenberg_marquardt(goal, seed):
    """IK por Levenberg–Marquardt desde `seed` (rad). Mismo formato de salida que newton_raphson()."""
    return modelo.solve(np.asarray(goal, dtype=float), np.asarray(seed, dtype=float).copy(), True)
