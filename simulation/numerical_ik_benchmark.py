"""Benchmark de los solucionadores numéricos: Newton–Raphson vs. Levenberg–Marquardt (y la analítica como referencia).

12 poses de rescate (semilla 7, las mismas del reporte: 150–300 mm de radio, φ entre −90° y 0°), ambos métodos
arrancan desde HOME. Registra la convergencia por iteración, el error final, las iteraciones y el tiempo.
Salidas: results/ik_benchmark_results.csv, results/ik_convergence.csv, results/ik_error_histogram.png.
"""
import time

import numpy as np

from _common import BLUE, GREY, NAVY, ORANGE, plt, save, write_csv
from kinematics.analytical_ik import analytical_ik
from kinematics.forward_kinematics import HOME_POSE, JOINT_LIMITS_RAD, collision, tcp_pose
from kinematics.numerical_ik import levenberg_marquardt, newton_raphson


def rescue_poses(count=12, seed=7):
    """Poses articulares aleatorias dentro de la zona de rescate (frente al AGV, cerca del piso)."""
    rng = np.random.default_rng(seed)
    poses = []
    while len(poses) < count:
        q = rng.uniform(JOINT_LIMITS_RAD[:, 0], JOINT_LIMITS_RAD[:, 1])
        x, y, z, phi = tcp_pose(q)
        if collision(q) or not 150 <= np.hypot(x, y) <= 300 or x < 40 or not -90 <= np.degrees(phi) <= 0 or z > 200:
            continue
        poses.append(q)
    return poses


def main():
    rows, conv, finals = [], [], {"NR": [], "LM": [], "AN": []}
    for k, q in enumerate(rescue_poses(), start=1):
        goal = tcp_pose(q)
        t0 = time.perf_counter(); br = [b for b in analytical_ik(goal) if b["valid"]]
        t_an = (time.perf_counter() - t0) * 1e3
        finals["AN"].append(min(b["error"] for b in br))
        row = [k, *(f"{v:.1f}" for v in goal[:3]), f"{np.degrees(goal[3]):.1f}", f"{finals['AN'][-1]:.1e}", f"{t_an:.2f}"]
        for name, solver in (("NR", newton_raphson), ("LM", levenberg_marquardt)):
            t0 = time.perf_counter(); s = solver(goal, HOME_POSE); ms = (time.perf_counter() - t0) * 1e3
            finals[name].append(s["error"])
            row += [len(s["history"]), f"{s['error']:.4f}", f"{s['pitch_error']:.4f}", s["error"] < 2.0, f"{ms:.2f}"]
            conv += [[k, name, i, f"{e:.5f}"] for i, e in enumerate(s["history"])]
        rows.append(row)
    write_csv("ik_benchmark_results.csv",
              ["pose", "x_mm", "y_mm", "z_mm", "phi_deg", "analytical_error_mm", "analytical_ms",
               "nr_iterations", "nr_error_mm", "nr_pitch_error_deg", "nr_converged", "nr_ms",
               "lm_iterations", "lm_error_mm", "lm_pitch_error_deg", "lm_converged", "lm_ms"], rows)
    write_csv("ik_convergence.csv", ["pose", "method", "iteration", "position_error_mm"], conv)

    fig, (a1, a2) = plt.subplots(1, 2, figsize=(7.5, 3))
    bins = np.logspace(-4, 3, 15)
    a1.hist([finals["NR"], finals["LM"]], bins=bins, color=[NAVY, BLUE], label=["Newton–Raphson", "Levenberg–Marquardt"])
    a1.set_xscale("log"); a1.axvline(2.0, color=ORANGE, ls="--"); a1.set_xlabel("final ‖e‖ (mm)"); a1.set_ylabel("poses")
    a1.legend(fontsize=7, frameon=False); a1.set_title("Final error distribution (12 poses)")
    x = np.arange(1, 13)
    a2.semilogy(x, np.maximum(finals["AN"], 1e-15), "s", color=GREY, label="Analytical")
    a2.semilogy(x, finals["NR"], "o", color=NAVY, label="NR"); a2.semilogy(x, finals["LM"], "^", color=BLUE, label="LM")
    a2.axhline(2.0, color=ORANGE, ls="--"); a2.set_xlabel("pose #"); a2.set_ylabel("‖e‖ (mm)"); a2.set_xticks(x)
    a2.legend(fontsize=7, frameon=False, ncol=3); a2.set_title("Error per pose")
    save(fig, "ik_error_histogram.png")
    for name in ("NR", "LM"):
        ok = sum(e < 2.0 for e in finals[name])
        it = [r[7 if name == "NR" else 12] for r in rows]
        print(f"{name}: {ok}/12 convergen (< 2 mm), iteraciones media {np.mean(it):.1f}")


if __name__ == "__main__":
    main()
