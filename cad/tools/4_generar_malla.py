"""Build brazo_mesh.js from solids.json: decimated meshes per DH link, in each link's DH frame at the CAD pose."""
import json, sys, numpy as np

S = json.load(open('solids.json')); names = json.load(open('names.json'))
u, n, P2, P3, P4 = np.load('frame.npy')
CELL = float(sys.argv[1]) if len(sys.argv) > 1 else 2.0

# ---- DH measured from the STEP (mm) ----
D1, A2, A3 = 78.0, float(np.linalg.norm(P3-P2)), float(np.linalg.norm(P4-P3))
LINK_OF = {
    'Base:1': 0, 'Servo 20kg:1': 0,
    'ACOPLE SERVO:1': 1, 'HOMBRO:1': 1, 'Servo 20kg:2': 1, 'Servo 20kg:5': 1, 'ACOPLE SERVO:6': 1, 'Componente1:1': 1,
    'ESLABON HOMBRO-CODO V2:1': 2, 'ACOPLE SERVO:5': 2, 'Componente2:1': 2, 'Servo 20kg:3': 2,
    'ANTEBRAZO:1': 3, 'ACOPLE SERVO:3': 3, 'Servo 20kg:4': 3,
    'ACOPLE SERVO:4': 4, 'gear:1': 4, 'microservoSG90:1': 4, 'gear 2.1:1': 4, 'servo horn 1 v2:1': 4,
    'base 2.0 upload:1': 4, 'Gear Ring:1': 4,
    'gripper:1': 5, 'lever:1': 5, 'gripper:2': 6, 'lever:2': 6,
}
COLOR = lambda nm: ('servo' if 'Servo 20kg' in nm or 'SG90' in nm else 'gear' if 'gear' in nm.lower() or 'Componente' in nm
                    else 'metal' if 'ACOPLE' in nm or 'horn' in nm else 'finger' if 'gripper' in nm or 'lever' in nm else 'body')

# Gripper TCP: midpoint between the fingertips (in-plane) and between the jaws (lateral).
W2 = np.array([P4@u, P4[2]])
def pts(nm): return np.array(S[names.index(nm)]).reshape(-1, 3)
F = np.vstack([pts('gripper:1'), pts('gripper:2')]); rz = np.c_[F@u, F[:, 2]]
d = np.linalg.norm(rz-W2, axis=1); tip = rz[d > d.max()-3].mean(0)
g1, g2 = pts('gripper:1'), pts('gripper:2')
def inner(g, other):
    dd = np.linalg.norm(np.c_[g@u, g[:, 2]]-W2, axis=1); far = g[dd > dd.max()-15]@n
    return far.min() if (other@n).mean() < (g@n).mean() else far.max()
lat = (inner(g1, g2)+inner(g2, g1))/2
gap = abs(inner(g1, g2)-inner(g2, g1))
A4 = float(np.linalg.norm(tip-W2)); D4 = float(-lat)   # z1..z3 = -n at the CAD pose
yaw = np.arctan2(u[1], u[0])
q2 = np.arctan2(P3[2]-P2[2], (P3-P2)@u); q3 = np.arctan2(P4[2]-P3[2], (P4-P3)@u)-q2
q4 = np.arctan2(tip[1]-W2[1], tip[0]-W2[0])-q2-q3
# Marco 0 girado 180° respecto al CAD del brazo para que q1 = 0 sea el frente del AGV (ASSY AGV.step, +Y).
BASE = np.diag([-1., -1., 1., 1.])
QCAD = np.array([(yaw+2*np.pi) % (2*np.pi) - np.pi, q2, q3, q4])

def dh(theta, dd, a, alpha):
    c, s, ca, sa = np.cos(theta), np.sin(theta), np.cos(alpha), np.sin(alpha)
    return np.array([[c, -s*ca, s*sa, a*c], [s, c*ca, -c*sa, a*s], [0, sa, ca, dd], [0, 0, 0, 1]])
ROWS = [(D1, 0, np.pi/2), (0, A2, 0), (0, A3, 0), (D4, A4, 0)]
def frames(q):
    T = [BASE]
    for qi, (dd, a, al) in zip(q, ROWS): T.append(T[-1] @ dh(qi, dd, a, al))
    return T
Fc = frames(QCAD)
# sanity: FK reproduces the CAD joint axes and TCP
assert np.allclose(Fc[2][:3, 3], P3, atol=.05), (Fc[2][:3, 3], P3)
assert np.allclose(Fc[3][:3, 3], P4, atol=.05)
tcp_cad = Fc[4][:3, 3]
print('DH d1=%.2f a2=%.2f a3=%.2f a4=%.2f d4=%.2f' % (D1, A2, A3, A4, D4))
print('q_cad deg', np.degrees(QCAD).round(2), 'tcp', tcp_cad.round(2), 'jaw gap %.1f' % gap)

def decimate(tris, cell):
    V = np.array(tris).reshape(-1, 3); key = np.floor(V/cell).astype(np.int64)
    _, inv = np.unique(key, axis=0, return_inverse=True); inv = inv.ravel()
    cent = np.zeros((inv.max()+1, 3)); np.add.at(cent, inv, V); cent /= np.bincount(inv)[:, None]
    I = inv.reshape(-1, 3); ok = (I[:, 0] != I[:, 1]) & (I[:, 1] != I[:, 2]) & (I[:, 0] != I[:, 2])
    I = np.unique(I[ok], axis=0)
    return cent[I]

links = {}
for tris, nm in zip(S, names):
    if nm not in LINK_OF: continue          # screws
    k = LINK_OF[nm]; frame = Fc[min(k, 4)]
    cell = CELL*(1.6 if 'Servo 20kg' in nm else 1.0)
    T = decimate(tris, cell).reshape(-1, 3)
    loc = (np.linalg.inv(frame) @ np.c_[T, np.ones(len(T))].T).T[:, :3]
    links.setdefault(k, []).append({'part': nm, 'color': COLOR(nm), 'v': np.round(loc*10).astype(int).ravel().tolist()})
total = sum(len(p['v'])//9 for L in links.values() for p in L)
print('triangles', total)
out = {'source': 'ASSY BRAZO.step', 'units': 'mm', 'scale': 0.1,
       'dh': {'d1': round(D1, 2), 'a2': round(A2, 2), 'a3': round(A3, 2), 'a4': round(A4, 2), 'd4': round(D4, 2)},
       'q_cad_deg': np.degrees(QCAD).round(2).tolist(), 'jaw_gap_mm': round(float(gap), 1),
       'finger_axis': [0, 0, 1],
       'links': [links[k] for k in range(7)]}
open('brazo_mesh.js', 'w').write('"use strict";\n// Generated from ASSY BRAZO.step by build_mesh.py. Links 0-4 in DH frames 0-4; 5-6 fingers in frame 4.\nwindow.ARM_MESH=' + json.dumps(out, separators=(',', ':')) + ';\n')
