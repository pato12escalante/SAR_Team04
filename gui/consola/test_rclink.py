"""Pruebas del enlace con el carrito (rclink.RcCar) con un puerto simulado, sin hardware.
Ejecutar: python -m unittest -v test_rclink"""
import time
import unittest

from rclink import RcCar


class FakePort:
    def __init__(self, incoming=b""):
        self.buf, self.sent, self.closed = incoming, [], False

    @property
    def in_waiting(self):
        return len(self.buf)

    def read(self, n):
        d, self.buf = self.buf[:n], self.buf[n:]
        return d

    def write(self, b):
        self.sent.append(b.decode())
        return len(b)

    def close(self):
        self.closed = True


class RcCarTest(unittest.TestCase):
    def setUp(self):
        self.car = RcCar()
        self.port = FakePort(b"READY,AGV_RC\n")
        self.car.attach(self.port, b"", "prueba")

    def test_identifica_y_lee_telemetria(self):
        self.port.buf += b"TEL,en=1,f=0,e=0,x=0.50,y=-0.25,r=0.00,pwm=30,40,-22,0\n"
        s = self.car.snapshot()
        self.assertTrue(s["identified"])
        self.assertTrue(s["fresh"])
        self.assertEqual(s["tel"]["pwm"], [30.0, 40.0, -22.0, 0.0])
        self.assertFalse(s["estop"])

    def test_paro_fisico_y_fallo(self):
        self.port.buf += b"FAULT,paro de emergencia\nTEL,en=0,f=1,e=1,x=0,y=0,r=0,pwm=0,0,0,0\n"
        s = self.car.snapshot()
        self.assertTrue(s["estop"])
        self.assertEqual(s["fault"], "paro de emergencia")
        self.port.buf += b"OK,RESET\nTEL,en=0,f=0,e=0,x=0,y=0,r=0,pwm=0,0,0,0\n"
        self.assertIsNone(self.car.snapshot()["fault"])

    def test_manda_j_mientras_el_permiso_esta_vigente(self):
        self.car.drive(0.5, 0.0, -0.2, True)
        self.car.service()
        self.assertIn("J,0.500,0.000,-0.200,1\n", self.port.sent)

    def test_permiso_vencido_detiene(self):
        self.car.drive(1.0, 0.0, 0.0, True)
        self.car.service()
        self.car.lease -= RcCar.LEASE + 0.01
        self.car.service()
        self.assertEqual(self.port.sent[-1], "J,0,0,0,0\n")
        self.assertFalse(self.car.snapshot()["driving"])

    def test_sin_hombre_muerto_no_mueve(self):
        self.car.drive(1.0, 1.0, 1.0, False)
        self.car.service()
        self.assertFalse(any(s.startswith("J,") and s.endswith(",1\n") for s in self.port.sent))

    def test_limita_y_rechaza_valores(self):
        self.car.drive(5, -5, 0.3, True)
        self.assertEqual(self.car.cmd, (1.0, -1.0, 0.3, 1))
        with self.assertRaises(ValueError):
            self.car.drive(float("nan"), 0, 0, True)

    def test_prueba_por_rueda(self):
        self.car.wheels([0, 40, 0, -150], True)
        self.car.service()
        self.assertIn("M,0,40,0,-100,1\n", self.port.sent)
        self.assertEqual(self.car.snapshot()["wheel_test"], [0.0, 40.0, 0.0, -100.0])
        self.car.drive(0, 0, 0, False)       # soltar el botón: vuelve al modo normal y se detiene
        self.car.service()
        self.assertEqual(self.port.sent[-1], "J,0,0,0,0\n")
        self.assertIsNone(self.car.snapshot()["wheel_test"])
        with self.assertRaises(ValueError):
            self.car.wheels([1, 2, 3], True)

    def test_ajuste_lateral(self):
        self.port.buf += b"TRIM,1.00,0.70,1.00,1.00\n"
        self.assertEqual(self.car.snapshot()["trim"], [1.0, 0.7, 1.0, 1.0])
        self.car.set_trim("DI", 0.65)
        self.assertEqual(self.port.sent[-1], "T,DI,0.65\n")
        with self.assertRaises(ValueError):
            self.car.set_trim("XX", 0.5)
        with self.assertRaises(ValueError):
            self.car.set_trim("DI", 3)

    def test_brazo(self):
        self.port.buf += b"ARM,DETECT,OK,addr=0x40\nARM,STATUS,ok=1,on=0,trim=0,POS,90.0,90.0,90.0,90.0,90.0,TGT,90.0,90.0,90.0,90.0,90.0\n"
        arm = self.car.snapshot()["arm"]
        self.assertTrue(arm["ok"] and arm["fresh"])
        self.assertFalse(arm["on"])
        self.assertEqual(arm["pos"], [90.0] * 5)
        self.assertFalse(self.car.arm_stream([90, 90, 90, 90, 90]))     # apagado: no manda poses
        self.car.arm_command("ARM,ON")
        self.assertIn("ARM,ON\n", self.port.sent)
        self.port.buf += b"ARM,OK,ON\n"
        self.car.service()
        self.assertTrue(self.car.arm_stream([90, 100, 80, 90, 165]))
        self.assertIn("A,90.0,100.0,80.0,90.0,165.0\n", self.port.sent)
        self.port.buf += b"ARM,ERR,PCA9685 not ready\n"
        self.assertEqual(self.car.snapshot()["arm"]["error"], "PCA9685 not ready")

    def test_stop_y_cierre(self):
        self.car.drive(1, 0, 0, True)
        self.car.stop()
        self.assertEqual(self.port.sent[-1], "STOP\n")
        self.car.close()
        self.assertTrue(self.port.closed)
        self.assertFalse(self.car.snapshot()["connected"])


if __name__ == "__main__":
    unittest.main()
