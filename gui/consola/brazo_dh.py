"""Cinemática directa. Ángulos en radianes y longitudes en milímetros.

Parámetros medidos en ASSY BRAZO.step (brazo fabricado):
  d1 = 78     base → eje de hombro (sobre el eje de cintura)
  a2 = 130    hombro → codo
  a3 = 95     codo → muñeca
  a4 = 115.35 muñeca → punto medio entre las puntas de los dedos (TCP)
  d4 = 22.46  desfase lateral del TCP a lo largo del eje de la muñeca (la pinza está montada a un lado)

Marco 0: q1 = 0 al frente del AGV (+Y de ASSY AGV.step); es el marco de ASSY BRAZO.step girado 180° en z.
Con todos los servos en 90° el brazo queda vertical: q = (0, 90, 0, 0).
"""
import numpy as np

D1, A2, A3, A4, D4 = 78., 130., 95., 115.35, 22.46


def directa(q, d1=D1, a2=A2, a3=A3, a4=A4, d4=D4):
    """Devuelve T base-TCP por DH estándar."""
    cintura, hombro, codo, muneca = q
    filas = [(cintura, d1, 0, np.pi/2), (hombro, 0, a2, 0),
             (codo, 0, a3, 0), (muneca, d4, a4, 0)]
    T = np.eye(4)
    for theta, d, a, alpha in filas:
        c, s = np.cos(theta), np.sin(theta)
        ca, sa = np.cos(alpha), np.sin(alpha)
        T = T @ np.array([[c, -s*ca, s*sa, a*c], [s, c*ca, -c*sa, a*s],
                          [0, sa, ca, d], [0, 0, 0, 1]])
    return T


if __name__ == "__main__":
    for pose in [(0, 0, 0, 0), (0, 90, 0, 0), (35, 60, -80, 15), (111.32, 58.99, -104.11, -26.02)]:
        q = np.deg2rad(pose)
        longitudes = np.array([A2, A3, A4])
        angulos = np.cumsum(q[1:])
        radio = longitudes @ np.cos(angulos)
        xyz = [radio*np.cos(q[0]) + D4*np.sin(q[0]), radio*np.sin(q[0]) - D4*np.cos(q[0]),
               D1 + longitudes @ np.sin(angulos)]
        tcp = directa(q)[:3, 3]
        np.testing.assert_allclose(tcp, xyz, atol=1e-10)
        print(pose, tcp.round(3))
    # Última pose = pose de ASSY BRAZO.step; TCP medido en el STEP (41.35, -167.73, 12.94) girado 180° en z
    np.testing.assert_allclose(directa(np.deg2rad([111.32, 58.99, -104.11, -26.02]))[:3, 3],
                               [-41.35, 167.73, 12.94], atol=0.2)
