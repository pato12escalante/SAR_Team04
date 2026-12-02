"""Prueba de la IK analítica en 15 metas.

Genera 15 poses articulares aleatorias sin choque (semilla 11, la misma del reporte), toma su pose de tarea como meta,
resuelve las dos ramas (codo + / codo −) y verifica FK(IK(T)) = T.
Salida: results/analytical_ik_results.csv.
"""
import numpy as np

from _common import write_csv
from kinematics.analytical_ik import analytical_ik
from kinematics.forward_kinematics import JOINT_LIMITS_RAD, collision, tcp_pose


def main():
    rng = np.random.default_rng(11)
    rows, worst, n = [], 0.0, 0
    while n < 15:
        q = rng.uniform(JOINT_LIMITS_RAD[:, 0], JOINT_LIMITS_RAD[:, 1])
        if collision(q):
            continue
        n += 1
        goal = tcp_pose(q)
        for b in analytical_ik(goal):
            check = tcp_pose(np.radians(b["q"]))
            err = float(np.linalg.norm(check[:3] - goal[:3]))
            worst = max(worst, err)
            rows.append([n, *(f"{v:.1f}" for v in goal[:3]), f"{np.degrees(goal[3]):.1f}", b["name"],
                         *(f"{v:.2f}" for v in b["q"]), b["valid"], b["collision"] or "", f"{err:.2e}"])
    write_csv("analytical_ik_results.csv", ["target", "x_mm", "y_mm", "z_mm", "phi_deg", "branch", "q1_deg", "q2_deg",
                                            "q3_deg", "q4_deg", "within_limits_no_collision", "collision",
                                            "fk_ik_error_mm"], rows)
    assert worst < 1e-9, worst
    print(f"15 metas, {len(rows)} ramas: FK(IK(T)) = T con error máximo {worst:.1e} mm")


if __name__ == "__main__":
    main()
