"""Jacobiano y manipulabilidad a lo largo de la trayectoria de rescate.

Calcula J(q), det(J), w(q) = sqrt(det(J Jᵀ)) y κ(S·J) en cada muestra de la misión de trajectory_validation.py,
y dibuja los elipsoides de velocidad del TCP en HOME, aproximación, agarre y subida.
Salidas: results/manipulability.csv, results/manipulability.png, results/manipulability_ellipsoids.png.
"""
import numpy as np

from _common import BLUE, NAVY, ORANGE, plt, save, write_csv
from kinematics.forward_kinematics import HOME_POSE, tcp_pose
from kinematics.jacobian import jacobian
from kinematics.manipulability import condition_number, manipulability, velocity_ellipsoid
from kinematics.trajectory_planner import grasp_plan, quintic, quintic_duration

TARGET_MM = (200.0, 30.0, -30.0)


def main():
    plan = grasp_plan(TARGET_MM)
    keys = ["HOME", "approach", "grasp", "lift"]
    waypoints = [np.degrees(HOME_POSE)] + [np.array(plan[k]) for k in keys[1:]]
    rows, t_all, w_all, k_all, t0 = [], [], [], [], 0.0
    for q0, qf in zip(waypoints, waypoints[1:]):
        T = quintic_duration(q0, qf)
        t, Q, _, _ = quintic(q0, qf, T)
        for ti, qd in zip(t + t0, Q):
            q = np.radians(qd)
            det = float(np.linalg.det(jacobian(q))); w = manipulability(q); kappa = condition_number(q)
            rows.append([f"{ti:.3f}", *(f"{v:.2f}" for v in qd), f"{det:.4e}", f"{w:.4e}", f"{kappa:.2f}"])
            t_all.append(ti); w_all.append(w / 1e6); k_all.append(kappa)
        t0 += T
    write_csv("manipulability.csv", ["t_s", "q1_deg", "q2_deg", "q3_deg", "q4_deg", "det_J", "w_mm3", "kappa"], rows)
    fig, ax = plt.subplots(figsize=(7, 2.6)); ax2 = ax.twinx()
    ax.plot(t_all, w_all, color=NAVY, label="w(q) = sqrt(det(J Jᵀ)) (×10⁶ mm³)")
    ax2.plot(t_all, k_all, color=ORANGE, label="κ(S·J)")
    ax.set_xlabel("time (s)"); ax.set_ylabel("w (×10⁶)"); ax2.set_ylabel("κ")
    h1, l1 = ax.get_legend_handles_labels(); h2, l2 = ax2.get_legend_handles_labels()
    ax.legend(h1 + h2, l1 + l2, fontsize=7, frameon=False, loc="lower right")
    save(fig, "manipulability.png")

    fig, axs = plt.subplots(1, 4, figsize=(9, 2.6))
    th = np.linspace(0, 2 * np.pi, 100)
    for axis, key, qd in zip(axs, keys, waypoints):
        q = np.radians(qd)
        s, U = velocity_ellipsoid(q)
        # proyección del elipsoide en el plano vertical del brazo (radial–z)
        radial = np.array([np.cos(q[0]), np.sin(q[0]), 0.0])
        P = np.vstack([radial, [0, 0, 1]]) @ U @ np.diag(s)
        pts = P @ np.vstack([np.cos(th), np.sin(th), np.zeros_like(th)])
        pts2 = P @ np.vstack([np.zeros_like(th), np.cos(th), np.sin(th)])
        x, y, z, _ = tcp_pose(q); r0 = np.hypot(x, y)
        scale = 0.15
        axis.plot(r0 + scale * pts[0], z + scale * pts[1], color=NAVY, lw=1)
        axis.plot(r0 + scale * pts2[0], z + scale * pts2[1], color=BLUE, lw=1)
        axis.plot(r0, z, "o", color=ORANGE, ms=3)
        axis.set_title(f"{key}\nw={manipulability(q) / 1e6:.2f}e6, κ={condition_number(q):.1f}", fontsize=8)
        axis.set_aspect("equal"); axis.set_xlabel("radial (mm)")
    axs[0].set_ylabel("z (mm)")
    save(fig, "manipulability_ellipsoids.png")
    print(f"w: {min(w_all):.3f}–{max(w_all):.3f} ×10⁶ mm³, κ: {min(k_all):.1f}–{max(k_all):.1f} (sin singularidades)")


if __name__ == "__main__":
    main()
