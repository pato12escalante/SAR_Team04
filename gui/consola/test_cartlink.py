import unittest,time
from cartlink import Cart
class MockPort:
    def __init__(self): self.sent=[]; self.in_waiting=0
    def read(self,n): return b''
    def write(self,b): self.sent.append(b.decode().strip())
    def close(self): pass
class CartTests(unittest.TestCase):
    def setUp(self):
        self.c=Cart(); self.c.port=MockPort(); self.c.parse('READY,CART_PI_V6_MECANUM'); self.c.stop_at=time.monotonic()-2
        self.data()
    def data(self,mode=0):
        for w in ('DI','DD','TI','TD'): self.c.parse(f'DATA,{w},{mode},0,0,0,0,0,0,0,1')
    def start(self,d='right'):
        self.c.action('arm',{'safe':True}); self.c.action('start',{'safe':True,'token':'abc','direction':d,'rpm':30})
    def test_right(self):
        self.start(); self.assertIn('C,30,-30,-30,30',self.c.port.sent)
        self.c.last_h-=.1; self.c.service(); self.assertIn('H',self.c.port.sent)
    def test_lease_expiry(self):
        self.start(); self.c.lease-=.4; self.c.service(); self.assertEqual(self.c.port.sent[-1],'STOP'); self.assertFalse(self.c.armed)
    def test_fault(self):
        self.start(); self.c.parse('FAULT,communication watchdog'); self.assertIsNone(self.c.snapshot()['rows']['DI']); self.assertFalse(self.c.armed)
    def test_reject_without_arm(self):
        with self.assertRaises(ValueError): self.c.action('start',{'safe':True,'token':'abc','direction':'right','rpm':30})
    def test_reject_low_speed(self):
        self.c.action('arm',{'safe':True})
        with self.assertRaises(ValueError): self.c.action('start',{'safe':True,'token':'abc','direction':'right','rpm':20})
    def test_diagonal(self):
        self.start('ne'); self.assertIn('C,30,0,0,30',self.c.port.sent)
    def test_verify_requires_observed_sign(self):
        self.c.action('open',{'wheel':'DI','safe':True}); self.c.parse('OK,START'); self.c.parse('DATA,DI,1,0,0,35,35,40,55,0,0'); self.c.parse('OK,AUTO_STOP'); self.c.stop_at=time.monotonic()-2; self.data()
        with self.assertRaises(ValueError): self.c.action('verify',{'wheel':'DI','safe':True,'sign':-1})
        self.c.action('verify',{'wheel':'DI','safe':True,'sign':1}); self.assertIn('VERIFY,DI,1',self.c.port.sent)
    def test_release_keeps_arm_but_requires_rest(self):
        self.start(); self.c.action('release',{'token':'abc','safe':True}); self.assertTrue(self.c.armed); self.assertIsNone(self.c.token); self.assertEqual(self.c.port.sent[-1],'STOP')
        cmd={'safe':True,'token':'new','direction':'left','rpm':25}
        with self.assertRaises(ValueError): self.c.action('start',cmd)
        self.c.parse('OK,STOP'); self.c.stop_at=time.monotonic()-2; self.data(); self.c.action('start',cmd); self.assertIn('C,-25,25,25,-25',self.c.port.sent)
    def test_wrong_release_token(self):
        self.start()
        with self.assertRaises(ValueError): self.c.action('release',{'token':'wrong','safe':True})
    def test_explicit_stop_disarms_after_release(self):
        self.start(); self.c.action('release',{'token':'abc','safe':True}); self.c.action('stop',{}); self.assertFalse(self.c.armed)
    def test_idle_stale_disarms(self):
        self.c.action('arm',{'safe':True}); self.c.rows['DI']['at']-=1; self.c.service(); self.assertFalse(self.c.armed)
    def test_td_open_allowed(self):
        self.c.action('open',{'wheel':'TD','safe':True}); self.assertIn('P,TD,40',self.c.port.sent)
class ArmTests(unittest.TestCase):
    """Brazo V7 (PCA9685): estado, encendido y envío de la pose por el mismo puerto."""
    def setUp(self):
        self.c=Cart(); self.c.port=MockPort(); self.c.parse('READY,CART_PI_V6_MECANUM')
    def test_status_parse(self):
        self.c.parse('ARM,STATUS,ok=1,on=0,trim=-20,POS,90.0,90.0,90.0,90.0,90.0,TGT,90.0,90.0,90.0,90.0,90.0')
        a=self.c.snapshot()['arm']; self.assertTrue(a['ok']); self.assertFalse(a['on']); self.assertEqual(a['trim'],-20)
        self.assertEqual(a['pos'],[90.0]*5); self.assertTrue(a['fresh'])
    def test_no_stream_until_on(self):
        self.assertFalse(self.c.arm_stream([90,100,90,90,90])); self.assertFalse(any(x.startswith('A,') for x in self.c.port.sent))
        self.c.arm_command('ARM,ON'); self.c.parse('ARM,OK,ON')
        self.assertTrue(self.c.arm_stream([90,100,90,90,90])); self.assertIn('A,90.0,100.0,90.0,90.0,90.0',self.c.port.sent)
    def test_stream_rate_limited_and_not_logged(self):
        self.c.parse('ARM,OK,ON'); self.c.arm_stream([90]*5); self.c.arm_stream([91]*5)
        self.assertEqual(sum(x.startswith('A,') for x in self.c.port.sent),1)
        self.assertFalse(any('A,' in e for e in self.c.events))
    def test_arm_error_does_not_stop_base(self):
        self.c.parse('ARM,ERR,outputs off; send ARM,ON')
        self.assertNotIn('STOP',self.c.port.sent[-1:]); self.assertIn('outputs off',self.c.arm['error'])
    def test_fault_and_reset(self):
        self.c.parse('ARM,OK,ON'); self.c.parse('ARM,FAULT,I2C write'); self.assertFalse(self.c.arm['ok'])
        self.c.parse('READY,CART_PI_V6_MECANUM'); self.assertEqual(self.c.arm,{})
if __name__=='__main__': unittest.main()
