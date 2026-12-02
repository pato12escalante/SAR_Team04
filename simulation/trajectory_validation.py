"""Validación de trayectorias: quíntica articular (misión de rescate) y perfil LSPB de la bajada recta.

Misión: HOME → aproximación → agarre → subida para una cápsula en (200, 30, −30) mm (grasp_plan). Cada tramo es
una quíntica con duración tal que el pico de velocidad quede bajo los 60 °/s del firmware. Verifica las condiciones
de frontera (q, q̇ = 0, q̈ = 0 en los extremos) y la continuidad entre tramos.
Salidas: results/trajectory_data.csv, results/trajectory_quintic.png, results/trajectory_lspb.png.
"""
import numpy as np

from _common import BLUE, GREY, NAVY, ORANGE, plt, save, write_csv
from kinematics.forward_kinematics import HOME_POSE
from kinematics.trajectory_planner import FIRMWARE_VMAX_DEG_S, grasp_plan, lspb_profile, quintic, quintic_duration

TARGET_MM = (200.0, 30.0, -30.0)


def main():
    plan = grasp_plan(TARGET_MM)
    assert plan["ok"], plan
    waypoints = [np.degrees(HOME_POSE), np.array(plan["approach"]), np.array(plan["grasp"]), np.array(plan["lift"])]
    names = ["HOME→approach", "approach→grasp", "grasp→lift"]
    T_all, Q, V, A, rows, t0, bounds = [], [], [], [], [], 0.0, [0.0]
    for name, q0, qf in zip(names, waypoints, waypoints[1:]):
        T = quintic_duration(q0, qf)
        t, q, qd, qdd = quintic(q0, qf, T)
        # condiciones de frontera
        assert np.allclose(q[0], q0) and np.allclose(q[-1], qf)
        assert np.allclose(qd[[0, -1]], 0, atol=1e-9) and np.allclose(qdd[[0, -1]], 0, atol=1e-9)
        T_all.append(t + t0); Q.append(q); V.append(qd); A.append(qdd)
        rows += [[name, f"{ti + t0:.4f}", *(f"{v:.4f}" for v in (*qi, *vi, *ai))] for ti, qi, vi, ai in zip(t, q, qd, qdd)]
        t0 += T; bounds.append(t0)
    t, Q, V, A = np.concatenate(T_all), np.vstack(Q), np.vstack(V), np.vstack(A)
    assert np.abs(V).max() <= FIRMWARE_VMAX_DEG_S
    write_csv("trajectory_data.csv", ["segment", "t_s"] + [f"{k}{j}_{u}" for k, u in (("q", "deg"), ("qd", "deg_s"),
                                                                                      ("qdd", "deg_s2")) for j in range(1, 5)], rows)
    fig, axs = plt.subplots(3, 1, figsize=(7, 5.5), sharex=True)
    colors, labels = [NAVY, BLUE, ORANGE, GREY], ["q₁ waist", "q₂ shoulder", "q₃ elbow", "q₄ wrist"]
    for j in range(4):
        for axis, data in zip(axs, (Q, V, A)):
            axis.plot(t, data[:, j], color=colors[j], lw=1.2, label=labels[j])
    for axis, label in zip(axs, ("angle (°)", "velocity (°/s)", "accel. (°/s²)")):
        axis.set_ylabel(label)
        for b in bounds:
            axis.axvline(b, color="#BBBBBB", lw=0.7, ls=":")
    axs[1].axhline(FIRMWARE_VMAX_DEG_S, color=ORANGE, ls="--", lw=0.8)
    axs[1].axhline(-FIRMWARE_VMAX_DEG_S, color=ORANGE, ls="--", lw=0.8)
    axs[0].legend(ncol=4, fontsize=7, frameon=False); axs[2].set_xlabel("time (s): HOME → approach → grasp → lift")
    save(fig, "trajectory_quintic.png")

    p = lspb_profile(60.0)                              # bajada recta de 60 mm
    assert abs(p["s"][-1] - 60.0) < 1e-6 and p["sd"][0] == 0 and abs(p["sd"][-1]) < 1e-9
    fig, ax = plt.subplots(figsize=(7, 2.6)); ax2 = ax.twinx()
    ax.plot(p["t"], p["s"], color=NAVY, label="s(t) (mm)")
    ax2.plot(p["t"], p["sd"], color=BLUE, label="ṡ(t) (mm/s)"); ax2.plot(p["t"], p["sdd"] / 2, color=ORANGE, ls="--",
                                                                         label="s̈(t)/2 (mm/s²)")
    ax.set_xlabel("time (s)"); ax.set_ylabel("s (mm)"); ax2.set_ylabel("ṡ, s̈/2")
    h1, l1 = ax.get_legend_handles_labels(); h2, l2 = ax2.get_legend_handles_labels()
    ax.legend(h1 + h2, l1 + l2, fontsize=7, frameon=False, loc="center right")
    save(fig, "trajectory_lspb.png")
    print(f"misión {t0:.2f} s, |q̇|max {np.abs(V).max():.1f} °/s, |q̈|max {np.abs(A).max():.1f} °/s²; "
          f"LSPB t_b = {p['t_blend']:.3f} s, T = {p['duration']:.3f} s; fronteras OK")


if __name__ == "__main__":
    main()
