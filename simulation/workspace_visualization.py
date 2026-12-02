"""Espacio de trabajo por Monte Carlo.

Muestrea 60 000 poses uniformes dentro de los límites de los servos, separa las alcanzables sin choque de las que
tocan el chasis, las ruedas o el piso, dibuja la nube 3D y las vistas superior y lateral, y marca la zona de rescate
(banda de 160–240 mm frente al AGV, a la altura de la cápsula).
Salidas: results/workspace_3d.png, results/workspace_views.png, results/workspace_points.csv.
"""
import numpy as np
from matplotlib.patches import Rectangle, Wedge

from _common import GREY, NAVY, ORANGE, plt, save, write_csv
from kinematics import CONSOLA  # noqa: F401
import modelo


def main():
    ws = modelo.workspace(samples=60000, keep_ok=9000, keep_hit=2500)
    ok, hit = np.array(ws["ok"]), np.array(ws["hit"])
    write_csv("workspace_points.csv", ["x_mm", "y_mm", "z_mm", "reachable"],
              [[*p, 1] for p in ok] + [[*p, 0] for p in hit])

    fig = plt.figure(figsize=(6, 5)); ax = fig.add_subplot(projection="3d")
    ax.scatter(*ok.T, s=1, color=NAVY, alpha=0.25, label="reachable, collision-free")
    ax.scatter(*hit.T, s=1, color=ORANGE, alpha=0.3, label="blocked (chassis, wheels, floor)")
    ax.set_xlabel("x (mm)"); ax.set_ylabel("y (mm)"); ax.set_zlabel("z (mm)")
    ax.legend(fontsize=7, markerscale=6, frameon=False); ax.set_title("Reachable TCP workspace (Monte Carlo)")
    save(fig, "workspace_3d.png")

    fig, (a, b) = plt.subplots(1, 2, figsize=(8, 3.6))
    for axis, (i, j), title in ((a, (0, 1), "Top view (x–y)"), (b, (0, 2), "Side view (x–z)")):
        axis.scatter(ok[:, i], ok[:, j], s=1, color=NAVY, alpha=0.25)
        axis.scatter(hit[:, i], hit[:, j], s=1, color=ORANGE, alpha=0.3)
        axis.set_aspect("equal"); axis.set_title(title); axis.set_xlabel("x (mm)")
    for _, (x0, x1, y0, y1, _top) in modelo.OBSTACLES:
        a.add_patch(Rectangle((x0, y0), x1 - x0, y1 - y0, fill=False, ec=GREY, lw=0.8))
    a.add_patch(Wedge((0, 0), 240, -60, 60, width=80, color="#2E7D32", alpha=0.18, label="rescue zone 160–240 mm"))
    b.add_patch(Rectangle((160, modelo.FLOOR_Z), 80, 60, color="#2E7D32", alpha=0.18))
    b.axhline(modelo.FLOOR_Z, color=GREY); b.text(-300, modelo.FLOOR_Z - 25, "floor z = −60 mm", fontsize=7)
    a.set_ylabel("y (mm)"); b.set_ylabel("z (mm)"); a.legend(fontsize=7, loc="lower left", frameon=False)
    save(fig, "workspace_views.png")
    r = np.hypot(ok[:, 0], ok[:, 1])
    print(f"alcance radial máximo {r.max():.0f} mm; {ws['fraction_hit'] * 100:.1f} % de las poses chocan")


if __name__ == "__main__":
    main()
