"""Cinemática inversa analítica (cerrada) del brazo RRRR.

Para una meta [x, y, z, φ]:
1. La cintura q1 sale de atan2(y, x) corregido por el desfase lateral d4 (radio plano sqrt(ρ² − d4²)).
2. Se resta el último eslabón a4 en la dirección φ para obtener el centro de la muñeca (u, v).
3. Ley de cosenos para el codo: cos q3 = (u² + v² − a2² − a3²) / (2·a2·a3), con las ramas codo + y codo −.
4. Hombro: q2 = atan2(v, u) − atan2(a3·sin q3, a2 + a3·cos q3); muñeca: q4 = φ − q2 − q3.
Cada rama se marca como válida si está dentro de los límites de los servos y no choca con el AGV ni el piso.
"""
import numpy as np

from . import CONSOLA  # noqa: F401
import modelo


def analytical_ik(goal):
    """Todas las ramas analíticas para goal = [x, y, z, φ] (mm, rad).

    Devuelve: lista de dicts {"name", "q" (grados), "valid", "collision", "error" (mm, FK(IK) − meta)}.
    """
    return modelo.branches(np.asarray(goal, dtype=float))


def best_solution(goal, current=None):
    """Rama válida más cercana a la pose actual (rad); None si la meta no es alcanzable."""
    valid = [np.radians(b["q"]) for b in analytical_ik(goal) if b["valid"]]
    if not valid:
        return None
    if current is None:
        return valid[0]
    return min(valid, key=lambda q: np.linalg.norm(q - np.asarray(current)))
