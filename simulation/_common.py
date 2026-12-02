"""Utilidades compartidas por los scripts de validación: rutas relativas al repositorio, estilo de las gráficas."""
import csv
import sys
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

REPO = Path(__file__).resolve().parents[1]
if str(REPO) not in sys.path:
    sys.path.insert(0, str(REPO))
HERE = Path(__file__).resolve().parent
RESULTS = HERE / "results"
DATA = HERE / "data"
RESULTS.mkdir(exist_ok=True)

NAVY, BLUE, ORANGE, GREY = "#1B2A4A", "#4A90D9", "#C2521A", "#555555"
plt.rcParams.update({"font.size": 9, "axes.grid": True, "grid.alpha": 0.25})


def write_csv(name, header, rows):
    """Guarda `rows` en results/<name> con encabezado; devuelve la ruta."""
    path = RESULTS / name
    with open(path, "w", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        writer.writerow(header)
        writer.writerows(rows)
    return path


def save(fig, name):
    """Guarda la figura en results/<name> a 200 dpi y la cierra."""
    fig.tight_layout()
    fig.savefig(RESULTS / name, dpi=200)
    plt.close(fig)
