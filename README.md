# SAR_Team04 — 6-DOF Search & Rescue Mobile Manipulator (AGV)

IMEC4410 Industrial and Service Robotics · Universidad Anáhuac Mayab · Final Project, Team 04.

A four-wheel **Mecanum AGV** carries a 3D-printed **RRRR arm with a two-finger gripper** to locate, grasp and hoist
victim capsules in a search-and-rescue arena. A fixed external webcam (eye-to-hand) detects ArUco tags on the victim,
the AGV and the arena floor. A local Python server bridges a web-based supervisory GUI to the ESP32 on the robot over
USB or Wi-Fi. The server solves forward/inverse kinematics (analytical, Newton–Raphson, Levenberg–Marquardt) and plans
quintic and LSPB trajectories. It also runs a vision-guided grasp sequence. The safety layers are a relay-latched
E-stop, a GPIO34 stop sense, a 250 ms drive permit and firmware watchdogs. The full design and the results are in
[`docs/technical_report.pdf`](docs/technical_report.pdf).

## Team

| Member | Lead role |
|---|---|
| Giovanni Francisco Alamilla | Software & PCB Lead (supervisory console, PCB manufacturing, electronics programming) |
| Patricio Escalante Salomón | Mechanical & Software Lead (3D design and printed parts, GUI, inverse kinematics) |
| Alberto Dalí Lugo Manzanero | Electronics & Schematic Lead (electronics programming, PCB manufacturing, schematic) |
| Gaspar Fernando González Quiñones | Electronics & PCB Lead (electronics programming, PCB manufacturing, schematic) |

## Hardware requirements

- Mecanum AGV: 3D-printed PLA chassis and lid, 4× GA25-370 12 V gearmotors, 4× Ø48 mm Mecanum wheels.
- Arm: printed PETG links. Servos: 4× TD8120MG 20 kg·cm (waist, shoulder A, elbow, wrist), 1× MG996R (shoulder B, in
  tandem), 1× MG90S (gripper).
- Electronics: the `agv_arm` PCB (`pcb/`) with these parts:
  - Freenove ESP32-WROOM;
  - ESP32-C3 SuperMini emulating a PCA9685 at I²C 0x40;
  - 4× DRV8871 motor drivers;
  - XL4016 buck converter (6 V servo rail) and LM2596 buck converter (5 V logic rail);
  - 2× SRD-05VDC relays for the E-stop latch.
- Power: Ovonic LiPo 3S 11.1 V 2200 mAh, 5 A fuse, ON/OFF switch, mushroom E-stop.
- Operator station: Windows PC, Xbox controller (optional; keyboard also works), USB webcam or a phone used as a webcam
  (Camo Studio).
- Full list and costs: [`docs/bom_full.xlsx`](docs/bom_full.xlsx). PCB parts: [`pcb/bom.csv`](pcb/bom.csv).

## Software dependencies

- **Python 3.12** (tested 3.12.3). Packages are in `requirements.txt`: numpy, pyserial, opencv-python and matplotlib.
  The vision module needs OpenCV ≥ 4.8 with `cv2.aruco`.
- **Arduino IDE 2 / arduino-cli** with the **esp32 core 4.0.0** (Espressif), for the firmware.
- **Node.js ≥ 20** (only to rebuild the web GUI; the compiled GUI is already in `gui/interfaz/out`). Next.js 16, React 19
  and three.js.
- No MATLAB is required; all simulation scripts are Python.

## Installation

```bash
git clone https://github.com/pato12escalante/SAR_Team04.git
cd SAR_Team04
python -m pip install -r requirements.txt

# optional: rebuild the web GUI after changing it
cd gui/interfaz && npm install && npm run build && cd ../..
```

To flash the firmware with arduino-cli:

```bash
arduino-cli core install esp32:esp32@4.0.0
arduino-cli compile --upload -p COMxx --fqbn esp32:esp32:esp32 firmware/agv_mecanum_ota
arduino-cli compile --upload -p COMyy --fqbn esp32:esp32:esp32c3:CDCOnBoot=cdc firmware/pca_c3_supermini
```

Check the port by its USB VID before uploading: the C3 uses native USB (VID 303A).

## Usage

1. **Firmware.** Power the robot. The ESP32 creates the Wi-Fi network `CartPI-AGV` (password `cartpi2026`) and listens
   on TCP `192.168.4.1:3333`; it also accepts USB serial at 115200 baud.
2. **GUI.** Run `python gui/main.py`. It starts the local server on http://127.0.0.1:8765 and opens the browser. Pick
   *Wi-Fi · CartPI-AGV* or a COM port and press **Conectar ESP32**; the firmware is detected automatically.
   - **Operación:** joint jog, gripper and the *Recuperar pieza* (rescue) button.
   - **Manejar:** Mecanum driving with the Xbox controller (hold LB) or the keyboard.
   - **Cinemática:** Cartesian TCP targets with analytical, NR and LM solutions.
   - **Trayectorias:** quintic, LSPB and path-tracing canvas.
   - **Control:** controller mapping.
   - **PARO / Esc:** stops everything.
3. **Vision.** In the **Visión** tab, choose the webcam and do the following:
   1. Calibrate the lens with the 9×6 chessboard (or run `python -m vision.camera_calibration <photos>`).
   2. Place the floor markers ID 1 and ID 2 and press *Fijar arena*.
   3. The victim (ID 5) and the AGV (ID 0) are then tracked live. The rescue button is enabled when both are seen,
      a grasp plan exists and the AGV has been still for 1 s.
4. **Simulation and validation** (no hardware needed):
   ```bash
   cd simulation
   python fk_validation.py && python analytical_ik_test.py && python numerical_ik_benchmark.py
   python workspace_visualization.py && python trajectory_validation.py && python jacobian_manipulability.py
   ```
   CSV files and plots are written to `simulation/results/`.
5. **Unit tests** of the serial and TCP links (simulated ports): `cd gui/consola && python -m unittest -v test_rclink test_cartlink`.

## Repository structure

| Folder | Contents |
|---|---|
| `firmware/` | Firmware for the two boards (details below). |
| `gui/` | Supervisory GUI (module map below). |
| `vision/` | ArUco tools (details below). |
| `kinematics/` | Kinematics library (details below). |
| `simulation/` | Validation scripts required by package 3.D; `data/` holds the physical FK measurements and `results/` the CSV files and plots. |
| `cad/` | Fusion 360 assemblies (`assembly/ASSY AGV.f3z` opens the full robot; `.f3d` and STEP copies), part files (`parts/*.f3d`, purchased components in `parts/purchased/`), one STL per printed part (`stl/`), 2D drawings (`drawings/drawings.pdf`), exploded view, stability analysis and the STEP→mesh/DH tools (`tools/`). |
| `pcb/` | KiCad 10 project: `schematic/` (.kicad_sch and PDF), `layout/` (.kicad_pcb, PDF, DRC report), `gerbers/` (Gerber and drill zip), `bom.csv`, `power_budget.xlsx` and photos of the populated board. |
| `docs/` | `technical_report.pdf`, `bom_full.xlsx`, `wiring_diagram.pdf`. |

**`firmware/`** contains:
- `agv_mecanum_ota/`, the main ESP32:
  - Mecanum drive (open loop) and the line protocol `J`/`D`/`W`/`M`/`A`/`ARM`/`STOP` over serial and TCP;
  - arm driver (`brazo.h`) and the watchdogs.
- `pca_c3_supermini/`, the ESP32-C3 that emulates the PCA9685 servo driver as an I²C slave.

Each sketch is in a folder with the same name, as Arduino requires.

**`gui/`** contains:
- `main.py`, the entry point;
- `consola/`, the local HTTP server and hardware bridge (`consola.py`), the serial/TCP links (`rclink.py`, `cartlink.py`)
  and the kinematic model (`modelo.py`, `brazo_dh.py`);
- `interfaz/`, the Next.js web GUI. Its tabs are in `components/View*.js`, and the compiled GUI is in `out/`.

**`vision/`** contains:
- `aruco_detector.py`, the marker detection and the live `Vision` class;
- `camera_calibration.py`, the chessboard calibration of the lens intrinsics;
- `coordinate_transform.py`, the conversion camera → arena → arm frame;
- `calibration_data/`, the intrinsics, marker settings and `T_cam_arena`.

**`kinematics/`** contains:
- `forward_kinematics.py`, `analytical_ik.py`, `numerical_ik.py` (NR and LM), `jacobian.py`, `trajectory_planner.py`
  (quintic and LSPB) and `manipulability.py`;
- these modules expose the exact code the robot runs (`gui/consola/modelo.py`).

### GUI module map

The GUI is a web application, so the guide's module names map to these files:

| Guide module | Implementation |
|---|---|
| `main.py` | `gui/main.py` → `gui/consola/consola.py` (server, `POST /api` dispatcher, 60 ms frame loop) |
| `camera_module.py` | `gui/consola/vision.py` + `gui/interfaz/components/ViewVision.js` |
| `teleop_module.py` | `gui/interfaz/components/ViewOperacion.js`, `ViewManejar.js`, `lib/engine.js` |
| `kinematics_monitor.py` | `gui/interfaz/components/ViewCinematica.js` + `kinematics/` |
| `path_tracing.py` | `gui/interfaz/components/ViewTrayectorias.js` |
| `xbox_controller.py` | Gamepad API in `gui/interfaz/lib/engine.js` + `ViewControl.js` |
| `ui/` (Qt Designer) | Not applicable: React components in `gui/interfaz/components/` |

## Safety

The safety mechanisms work in layers:
- The hardware E-stop opens the K1 relay latch, which cuts the motor and servo rails; the logic rail stays on.
- GPIO34 senses the E-stop.
- The server drive permit expires after 250 ms and the firmware drive watchdog after 350 ms.
- The arm freezes if no `A,...` command arrives for 500 ms.
- PARO / Esc in the GUI stops everything.

## License

MIT, see [`LICENSE`](LICENSE).
