"""Modelo RRRR (medido en ASSY BRAZO.step) y base Mecanum. Longitudes en mm, ángulos en rad."""
import math
from pathlib import Path
import csv
from statistics import median
import sys

import numpy as np

from brazo_dh import directa, D1, A2, A3, A4, D4

# Servos de 180°; con todos en 90° el brazo queda vertical y la cintura mira al frente del AGV.
# q1 = 0 al frente (+Y de ASSY AGV.step), q2 = 90° vertical, q3 = q4 = 0 alineados con el eslabón anterior.
LIMITS = np.radians([[-90, 90], [0, 180], [-90, 90], [-90, 90]])
RECTO = np.radians([0, 90, 0, 0])      # brazo recto: todos los servos a 90°. Pose al activar y referencia de servo_angles
HOME = np.radians([0, 135, -90, -45])  # pose HOME (botón HOME): hombro atrás, codo doblado, pinza horizontal

# Obstáculos medidos en ASSY AGV.step, en el marco del brazo (mm): x al frente, y a la izquierda,
# z = 0 en la cara inferior de la base del brazo (placa superior del chasis). Cajas: (xmin,xmax,ymin,ymax,ztop).
FLOOR_Z = -60.0
OBSTACLES = (
    ("chasis",        (-165, 85, -75, 75, 0)),
    ("bloque trasero", (-165, -115, -45, 45, 45)),
    ("rueda delantera", (31, 79, -104, -78, -12)), ("rueda delantera", (31, 79, 78, 104, -12)),
    ("rueda trasera",  (-159, -111, -104, -78, -12)), ("rueda trasera",  (-159, -111, 78, 104, -12)),
)
CLEARANCE = 10.0   # holgura por el grosor de eslabones y pinza

# q (DH) -> ángulo de servo (0..180, 90 con el brazo RECTO). El signo depende de cómo quedó montado cada servo:
# se verifica en el brazo real y se puede invertir desde la consola. El hombro B lo calcula el firmware.
SERVO_SIGN = (1, 1, -1, 1)   # q1..q4; codo (q3) montado al revés: verificado en el brazo real
GRIP_SERVO = {True: 90.0, False: 165.0}  # pinza abierta (posición inicial) / cerrada de agarre, en grados de servo


def servo_angles(q, signs=SERVO_SIGN, grip_open=True):
    """q en rad → [cintura, hombro A, codo, muñeca, pinza] en grados de servo para el comando A del firmware."""
    s = 90 + np.asarray(signs)*np.degrees(np.asarray(q) - RECTO)
    return [float(round(x, 1)) for x in np.clip(s, 0, 180)] + [GRIP_SERVO[bool(grip_open)]]
DH = (D1, A2, A3, A4, D4)   # d1, a2, a3, a4, d4 (desfase lateral de la pinza)
RADIUS = 24
HALF_LENGTH, HALF_WIDTH = 95.0, 90.875   # centros de rueda en ASSY AGV.step (frente/atrás ±95, lados ±90,9)
L = HALF_LENGTH + HALF_WIDTH
WHEELS = ("DI", "DD", "TI", "TD")
MATRIX = np.array([[1,-1,-L],[1,1,L],[1,1,-L],[1,-1,L]]) / RADIUS
INVERSE = np.linalg.pinv(MATRIX)
SCALE = np.array([1, 1, 1, 100])


def wheel_cpr():
    return {"DI":1864.69,"DD":1787.83,"TI":1903.73,"TD":1838.07}  # TD: motor idéntico, mediana de los 12 ensayos válidos DI/DD/TI


def _dh(theta, d, a, alpha):
    c, s, ca, sa = np.cos(theta), np.sin(theta), np.cos(alpha), np.sin(alpha)
    return np.array([[c,-s*ca,s*sa,a*c],[s,c*ca,-c*sa,a*s],[0,sa,ca,d],[0,0,0,1]])


def frames(q):
    """Marcos 0..4 (base, cintura, hombro, codo, TCP)."""
    d1, a2, a3, a4, d4 = DH
    result = [np.eye(4)]
    for theta, row in zip(q, ((d1,0,np.pi/2),(0,a2,0),(0,a3,0),(d4,a4,0))):
        result.append(result[-1] @ _dh(theta, *row))
    return result


def collision(q):
    """Devuelve el nombre del obstáculo que toca el brazo en la pose q, o None.
    Revisa puntos a lo largo de hombro→codo→muñeca→TCP contra el suelo, el chasis y las ruedas."""
    points = [t[:3,3] for t in frames(q)[1:]]
    for a, b in zip(points, points[1:]):
        for t in np.linspace(0, 1, 12):
            x, y, z = a + t*(b-a)
            if z < FLOOR_Z + CLEARANCE:
                return "suelo"
            for name, (x0, x1, y0, y1, top) in OBSTACLES:
                if (x0-CLEARANCE <= x <= x1+CLEARANCE and y0-CLEARANCE <= y <= y1+CLEARANCE
                        and z < top + CLEARANCE):
                    return name
    return None


def _chain(Q):
    """Hombro, codo, muñeca y TCP para un arreglo de poses Q (N×4, rad), en el marco del brazo."""
    q1, q2, q3, q4 = Q.T
    d1, a2, a3, a4, d4 = DH
    c1, s1 = np.cos(q1), np.sin(q1)
    t2, t23, t234 = q2, q2+q3, q2+q3+q4
    def at(r, z):
        return np.stack([r*c1, r*s1, z], axis=1)
    shoulder = at(np.zeros_like(q1), np.full_like(q1, d1))
    elbow = at(a2*np.cos(t2), d1 + a2*np.sin(t2))
    rw, zw = a2*np.cos(t2) + a3*np.cos(t23), d1 + a2*np.sin(t2) + a3*np.sin(t23)
    wrist = at(rw, zw)
    tcp = at(rw + a4*np.cos(t234), zw + a4*np.sin(t234)) + d4*np.stack([s1, -c1, np.zeros_like(q1)], axis=1)
    return [shoulder, elbow, wrist, tcp]


def collides(Q):
    """Versión vectorizada de collision(): True donde la pose choca con suelo, chasis o ruedas."""
    chain = _chain(np.atleast_2d(Q))
    hit = np.zeros(len(chain[0]), bool)
    for a, b in zip(chain, chain[1:]):
        for t in np.linspace(0, 1, 12):
            x, y, z = (a + t*(b-a)).T
            hit |= z < FLOOR_Z + CLEARANCE
            for _, (x0, x1, y0, y1, top) in OBSTACLES:
                hit |= ((x >= x0-CLEARANCE) & (x <= x1+CLEARANCE) & (y >= y0-CLEARANCE)
                        & (y <= y1+CLEARANCE) & (z < top+CLEARANCE))
    return hit


def workspace(samples=40000, keep_ok=6000, keep_hit=2500, seed=0):
    """Nube de posiciones del TCP (mm, marco del brazo) dentro de los límites articulares:
    'ok' alcanzables sin choque y 'hit' que chocarían. Muestreo uniforme de las articulaciones."""
    rng = np.random.default_rng(seed)
    Q = rng.uniform(LIMITS[:,0], LIMITS[:,1], (samples, 4))
    tcp = _chain(Q)[3]
    hit = collides(Q)
    pick = lambda pts, n: pts[rng.permutation(len(pts))[:n]]
    return {"ok": np.round(pick(tcp[~hit], keep_ok)).astype(int).tolist(),
            "hit": np.round(pick(tcp[hit], keep_hit)).astype(int).tolist(),
            "fraction_hit": float(hit.mean())}


def task(q):
    return np.r_[directa(q, *DH)[:3,3], sum(q[1:])]


def error(goal, actual):
    delta = goal - actual
    delta[3] = (delta[3] + np.pi) % (2*np.pi) - np.pi
    return delta


def jacobian(q):
    transforms = frames(q)
    tcp = transforms[-1][:3,3]
    linear = [np.cross(t[:3,2], tcp-t[:3,3]) for t in transforms[:-1]]
    return np.vstack([np.array(linear).T, [0,1,1,1]])


def branches(goal):
    x,y,z,pitch = goal
    d,a,b,c,offset = DH
    # El TCP está desplazado `offset` mm a lo largo del eje de muñeca: el radio en el plano del brazo es
    # sqrt(rho² - offset²) y la cintura gira atan2(offset, radio) adicional.
    rho = math.hypot(x,y)
    if rho < abs(offset) - 1e-9:
        return []
    planar = math.sqrt(max(0.0, rho*rho - offset*offset))
    heading = math.atan2(y,x)
    wrap = lambda angle: (angle + np.pi) % (2*np.pi) - np.pi
    options = [(wrap(heading + math.atan2(offset, planar)), planar)]
    if planar > 1e-9:
        options.append((wrap(heading + math.atan2(offset, -planar)), -planar))
    solutions = []
    for yaw, radius in options:
        if not LIMITS[0,0] - 1e-8 <= yaw <= LIMITS[0,1] + 1e-8:
            continue
        u,v = radius-c*np.cos(pitch), z-d-c*np.sin(pitch)
        cosine = (u*u+v*v-a*a-b*b)/(2*a*b)
        if abs(cosine) > 1+1e-10:
            continue
        bend = np.arccos(np.clip(cosine,-1,1))
        for name, elbow in (("Codo +",bend),("Codo −",-bend)):
            shoulder = np.arctan2(v,u)-np.arctan2(b*np.sin(elbow),a+b*np.cos(elbow))
            wrist = (pitch-shoulder-elbow+np.pi)%(2*np.pi)-np.pi
            q = np.array([yaw,shoulder,elbow,wrist])
            valid = bool(np.all((q >= LIMITS[:,0]-1e-8) & (q <= LIMITS[:,1]+1e-8)))
            hit = collision(q) if valid else None
            solutions.append({"name":name,"q":np.degrees(q).tolist(),"valid":valid and hit is None,"collision":hit,
                              "error":float(np.linalg.norm(error(goal,task(q))[:3]))})
    return solutions


def solve(goal, seed, damped):
    q = seed.copy()
    history = []
    damping = 4.0
    for _ in range(80):
        residual = error(goal,task(q))
        history.append(float(np.linalg.norm(residual[:3])))
        if history[-1] < 0.15 and abs(residual[3]) < 0.002:
            break
        j = SCALE[:,None]*jacobian(q)
        e = SCALE*residual
        if damped:
            step = np.linalg.solve(j.T@j+damping**2*np.eye(4),j.T@e)
        else:
            try:
                step = np.linalg.solve(j,e)
            except np.linalg.LinAlgError:
                break
        step *= min(1,0.35/max(np.linalg.norm(step),1e-12))
        candidate = np.clip(q+step,LIMITS[:,0],LIMITS[:,1])
        if np.linalg.norm(candidate-q) < 1e-9:
            break
        if damped:
            trial = SCALE*error(goal,task(candidate))
            if np.linalg.norm(trial) >= np.linalg.norm(e):
                damping = min(200.0,damping*2)
                continue
            damping = max(0.5,damping/1.7)
        q = candidate
    delta = error(goal,task(q))
    mm = float(np.linalg.norm(delta[:3]))
    deg = abs(float(np.degrees(delta[3])))
    hit = collision(q)
    return {"q":np.degrees(q).tolist(),"history":history,"error":mm,"pitch_error":deg,
            "collision":hit, "valid":mm < 2 and deg < 0.5 and hit is None}


def diagnostics(q):
    ts = frames(q)
    j = jacobian(q)
    singular = np.linalg.svd(SCALE[:,None]*j,compute_uv=False)
    return {"tcp":np.r_[ts[-1][:3,3],np.degrees(sum(q[1:]))].tolist(),
            "points":[t[:3,3].tolist() for t in ts], "transform":ts[-1].tolist(),
            "jacobian":j.tolist(),
            "condition":float(singular[0]/singular[-1]) if singular[-1]>1e-9 else None,
            "manipulability":float(abs(np.linalg.det(j)))}


def quintic(start, end, steps=80):
    t = np.linspace(0,1,steps)
    blend = t**3*(10-15*t+6*t*t)
    return start + blend[:,None]*(end-start)


def cartesian(start, goal, vmax=75, amax=120):
    origin = task(start)
    delta = error(goal,origin)
    distance = float(np.linalg.norm(SCALE*delta))
    if distance < 1e-8:
        return {"duration":0.1,"q":[np.degrees(start).tolist()]*2}
    acceleration_time = min(vmax/amax,np.sqrt(distance/amax))
    duration = distance/(amax*acceleration_time)+acceleration_time
    count = max(2,int(np.ceil(duration*30))+1)
    q_path = [np.degrees(start).tolist()]
    for t in np.linspace(0,duration,count)[1:]:
        if t < acceleration_time:
            traveled = amax*t*t/2
        elif t > duration-acceleration_time:
            traveled = distance-amax*(duration-t)**2/2
        else:
            traveled = amax*acceleration_time*(t-acceleration_time/2)
        options = branches(origin+delta*(traveled/distance))
        choices = [b["q"] for b in options if b["valid"]]
        if not choices:
            hits = {b["collision"] for b in options if b.get("collision")}
            if hits:
                raise ValueError("La recta choca con: " + ", ".join(sorted(hits)) + ".")
            raise ValueError("La recta pasa por puntos que el brazo no alcanza con los servos de 0 a 180° "
                             "(codo y muñeca ±90°). Prueba una recta más corta o parte de una pose doblada, no de la vertical.")
        q = min(choices,key=lambda item: np.linalg.norm(np.array(item)-q_path[-1]))
        if np.linalg.norm(np.array(q)-q_path[-1]) > 20:
            raise ValueError("La trayectoria requiere un salto de rama o pasa por una singularidad.")
        q_path.append(q)
    return {"duration":duration,"q":q_path}


def _path_hit(a, b):
    for pose in quintic(a, b, 30):
        hit = collision(pose)
        if hit:
            return hit
    return None


def grasp_plan(point, approach=60.0, lift=50.0):
    """Plan de recuperación de una pieza en `point` (mm, marco del brazo): poses de aproximación (arriba),
    agarre y subida, con la pinza lo más vertical posible (φ = −90°, −85°, … 0°), dentro de límites y sin choques
    en las bajadas/subidas. Devuelve {"ok": True, "approach", "grasp", "lift", "phi"} en grados o {"ok": False, "reason"}."""
    point = np.asarray(point, dtype=float)
    reach = float(math.hypot(point[0], point[1]))
    for phi_deg in range(-90, 1, 5):
        phi = math.radians(phi_deg)
        sols = {}
        for key, dz in (("approach", approach), ("grasp", 0.0), ("lift", lift)):
            sols[key] = {b["name"]: np.radians(b["q"]) for b in branches(np.r_[point[:2], point[2] + dz, phi]) if b["valid"]}
        for name, q_grasp in sols["grasp"].items():
            q_app, q_lift = sols["approach"].get(name), sols["lift"].get(name)
            if q_app is None or q_lift is None or _path_hit(q_app, q_grasp) or _path_hit(q_grasp, q_lift):
                continue
            return {"ok": True, "phi": phi_deg, "branch": name, "reach": reach,
                    **{k: np.degrees(v).tolist() for k, v in (("approach", q_app), ("grasp", q_grasp), ("lift", q_lift))}}
    return {"ok": False, "reach": reach,
            "reason": f"Fuera del alcance del brazo (a {reach:.0f} mm de la cintura). "
                      + ("Aleja un poco el AGV." if reach < 175 else "Acerca el AGV.")}
