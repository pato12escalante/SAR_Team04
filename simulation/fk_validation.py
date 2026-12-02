"""Validación de la cinemática directa.

Calcula el TCP con T0_4 (DH) en 12 configuraciones, carga las mediciones del brazo real
(data/fk_measurements.csv: regla y vernier desde el eje de la cintura) y genera la tabla de error y una gráfica de barras.
Salidas: results/fk_errors.csv, results/fk_errors.png.
"""
import csv

import numpy as np

from _common import DATA, NAVY, ORANGE, BLUE, plt, save, write_csv
from kinematics.forward_kinematics import forward_kinematics, tcp_pose, collision

CONFIGS_DEG = [(0, 90, 0, 0), (0, 135, -90, -45), (30, 60, -60, -30), (-45, 100, -80, -60), (60, 45, -30, -60),
               (0, 30, 20, -50), (15, 120, -60, -60), (-30, 80, -40, -40), (45, 70, -70, -20), (-60, 110, -90, -10),
               (0, 60, -30, -30), (20, 150, -90, -60)]


def load_measurements():
    """Lee las mediciones físicas: dict {configuración en grados: (x, y, z) medidos en mm}."""
    with open(DATA / "fk_measurements.csv", encoding="utf-8") as f:
        return {tuple(int(float(r[k])) for k in ("q1_deg", "q2_deg", "q3_deg", "q4_deg")):
                np.array([float(r["x_meas_mm"]), float(r["y_meas_mm"]), float(r["z_meas_mm"])]) for r in csv.DictReader(f)}


def main():
    measured = load_measurements()
    rows, labels, errors = [], [], []
    for cfg in CONFIGS_DEG:
        q = np.radians(cfg)
        T = forward_kinematics(q)
        x, y, z, phi = tcp_pose(q)
        assert np.allclose(T[:3, 3], (x, y, z))          # T0_4 y la pose de tarea coinciden
        meas = measured.get(cfg)
        if meas is None:
            rows.append([*cfg, f"{x:.2f}", f"{y:.2f}", f"{z:.2f}", f"{np.degrees(phi):.1f}", "", "", "", "",
                         collision(q) or ""])
            continue
        delta = meas - np.array([x, y, z])
        err = float(np.linalg.norm(delta))
        rows.append([*cfg, f"{x:.2f}", f"{y:.2f}", f"{z:.2f}", f"{np.degrees(phi):.1f}",
                     *(f"{v:.1f}" for v in meas), f"{err:.2f}", collision(q) or ""])
        labels.append(str(cfg)); errors.append((np.hypot(*meas[:2]) - np.hypot(x, y), delta[2], err))
    write_csv("fk_errors.csv", ["q1_deg", "q2_deg", "q3_deg", "q4_deg", "x_fk_mm", "y_fk_mm", "z_fk_mm", "phi_deg",
                                "x_meas_mm", "y_meas_mm", "z_meas_mm", "error_mm", "collision"], rows)
    E = np.array(errors)
    fig, ax = plt.subplots(figsize=(7, 3))
    idx = np.arange(len(labels)); w = 0.27
    ax.bar(idx - w, E[:, 0], w, color=NAVY, label="radial reach error (mm)")
    ax.bar(idx, E[:, 1], w, color=BLUE, label="height error z (mm)")
    ax.bar(idx + w, E[:, 2], w, color=ORANGE, label="‖error‖ (mm)")
    ax.set_xticks(idx, labels, rotation=20, fontsize=7); ax.set_ylabel("measured − FK (mm)")
    ax.axhline(0, color="k", lw=0.6); ax.legend(fontsize=7, frameon=False)
    ax.set_title("FK validation on the physical arm")
    save(fig, "fk_errors.png")
    print(f"{len(CONFIGS_DEG)} configuraciones; {len(labels)} medidas: error medio {E[:, 2].mean():.2f} mm, "
          f"máximo {E[:, 2].max():.2f} mm")


if __name__ == "__main__":
    main()
