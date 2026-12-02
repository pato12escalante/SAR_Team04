"""Planeación de trayectorias: quíntica en espacio articular y recta cartesiana con perfil LSPB.

Quíntica: q(τ) = q0 + (10τ³ − 15τ⁴ + 6τ⁵)(qf − q0), τ = t/T, con velocidad y aceleración nulas en los extremos.
LSPB (trapecio): aceleración constante a_max durante t_b = min(v_max/a_max, sqrt(D/a_max)), crucero y frenado.
"""
import math

import numpy as np

from . import CONSOLA  # noqa: F401
import modelo

FIRMWARE_VMAX_DEG_S = 60.0   # velocidad máxima de servo que limita el firmware


def quintic(q0, qf, duration, samples=200):
    """Quíntica de q0 a qf (cualquier unidad) en `duration` s.

    Devuelve: (t, q, qd, qdd) con q de forma samples×n.
    """
    q0, qf = np.asarray(q0, dtype=float), np.asarray(qf, dtype=float)
    t = np.linspace(0, duration, samples)
    tau = t / duration
    s = 10 * tau**3 - 15 * tau**4 + 6 * tau**5
    sd = (30 * tau**2 - 60 * tau**3 + 30 * tau**4) / duration
    sdd = (60 * tau - 180 * tau**2 + 120 * tau**3) / duration**2
    dq = qf - q0
    return t, q0 + s[:, None] * dq, sd[:, None] * dq, sdd[:, None] * dq


def quintic_duration(q0_deg, qf_deg, vmax=FIRMWARE_VMAX_DEG_S):
    """Duración mínima (s) para que el pico de velocidad (1.875·Δq/T) quede en el 90 % de vmax; al menos 1 s."""
    dq = float(np.abs(np.asarray(qf_deg) - np.asarray(q0_deg)).max())
    return max(1.0, 1.875 * dq / (0.9 * vmax))


def lspb_profile(distance, vmax=75.0, amax=120.0, samples=300):
    """Perfil trapezoidal s(t) para recorrer `distance` mm.

    Devuelve: dict con t, s, sd, sdd (arreglos), t_blend y duración.
    """
    tb = min(vmax / amax, math.sqrt(distance / amax))
    T = distance / (amax * tb) + tb
    t = np.linspace(0, T, samples)
    s = np.where(t < tb, amax * t**2 / 2,
                 np.where(t > T - tb, distance - amax * (T - t)**2 / 2, amax * tb * (t - tb / 2)))
    sd = np.where(t < tb, amax * t, np.where(t > T - tb, amax * (T - t), amax * tb))
    sdd = np.where(t < tb, amax, np.where(t > T - tb, -amax, 0.0))
    return {"t": t, "s": s, "sd": sd, "sdd": sdd, "t_blend": tb, "duration": T}


def cartesian_line(start, goal, vmax=75.0, amax=120.0):
    """Recta del TCP desde la pose articular `start` (rad) a la meta [x, y, z, φ] con perfil LSPB,
    resuelta punto a punto con la IK analítica (rama más cercana). Lanza ValueError si choca o sale de límites."""
    return modelo.cartesian(np.asarray(start, dtype=float), np.asarray(goal, dtype=float), vmax, amax)


def grasp_plan(point, approach=60.0, lift=50.0):
    """Poses de aproximación, agarre y subida (grados) para recoger una pieza en `point` (mm, marco del brazo)."""
    return modelo.grasp_plan(point, approach, lift)
