// Brazo de 6 servos con PCA9685 en la placa agv_arm (Freenove ESP32-WROOM, esquemático agv_arm.kicad_sch).
// Driver PCA9685 propio con Wire (no requiere librería Adafruit).
//
// Conexión:
//   PCA9685 (J3) SDA -> GPIO21   SCL -> GPIO22   VCC -> 3V3   GND -> GND común
//   OE no está conectado en la placa: ARM,OFF apaga las salidas por I2C (bit FULL_OFF).
//   PCA9685 V+  -> J4, fuente de servos 6 V (XL4016), nunca desde el ESP32.
//
// Canales PCA9685 (servos del CAD ASSY BRAZO.step):
//   0 Cintura     Servo 20kg:1
//   1 Hombro A    Servo 20kg:2  (directo al eje del hombro)
//   2 Hombro B    Servo 20kg:5  (engranado 1:1, gira en espejo de A)
//   3 Codo        Servo 20kg:3
//   4 Muñeca      Servo 20kg:4
//   5 Pinza       microservo SG90
//
// Protocolo serie (mismo puerto y 115200 baud que la base). Todas las respuestas
// empiezan con "ARM," para no confundirse con ERR/OK de la base en cartlink.py.
//   A,cint,homb,codo,mun,pinza   ángulos de servo en grados 0..180 (se recortan a límites).
//                                Sin respuesta si es válido (pensado para enviar a ~10 Hz).
//                                Si deja de llegar 500 ms, el brazo se congela donde esté.
//   ARM,ON / ARM,OFF             habilita / deshabilita salidas (OE). OFF deja servos sueltos.
//   ARM,HOME                     va a la pose HOME a velocidad limitada (no requiere streaming).
//   ARM,TRIM,us                  corrección del hombro B en µs (±150) para que A y B no se peleen.
//   ARM,SET,HOMBRO,100           prueba manual: mueve una articulación y completa el recorrido (sin watchdog).
//   ARM,STATUS                   ARM,STATUS,ok=..,on=..,trim=..,POS,..,TGT,..
//   STOP (de la base)            también congela el brazo en su posición actual.
#pragma once
#include <Wire.h>
#include <driver/gpio.h>
#include <math.h>
#include <string.h>
#include <stdlib.h>

const int ARM_SDA = 21, ARM_SCL = 22, ARM_OE = -1;  // OE sin conectar (-1). Si se cablea: activo en bajo, HIGH = apagadas
uint8_t PCA_ADDR = 0x40;  // se autodetecta en armDetect() (0x40..0x7F según puentes A0..A5)
const float PCA_OSC = 27000000.0f;  // oscilador típico; ajustar si el pulso medido no es exacto
const float SERVO_HZ = 50.0f;
const uint32_t ARM_PERIOD = 20, ARM_WATCHDOG_MS = 500;
const float ARM_SPEED = 60.0f;  // grados de servo por segundo, máximo
const int TRIM_MAX = 150;

enum { J_CINTURA, J_HOMBRO, J_CODO, J_MUNECA, J_PINZA, ARM_NJ };
struct ArmJoint { const char* name; float minDeg, maxDeg, home; };
// Servos de 180°: todos limitados a 0..180. HOME = todos en 90° (brazo vertical, cintura al frente).
ArmJoint armJ[ARM_NJ] = {
  {"CINTURA", 0, 180, 90},
  {"HOMBRO",  0, 180, 90},   // el hombro B recibe 180 - hombro, así que también queda en 0..180
  {"CODO",    0, 180, 90},
  {"MUNECA",  0, 180, 90},
  {"PINZA",   0, 180, 90},   // posición inicial de la pinza (abierta); agarre = 165°
};
struct ArmChannel { uint8_t ch; int joint; bool mirror; uint16_t minUs, maxUs; };
ArmChannel armC[6] = {
  {0, J_CINTURA, false, 500, 2500},
  {1, J_HOMBRO,  false, 500, 2500},
  {2, J_HOMBRO,  true,  500, 2500},
  {3, J_CODO,    false, 500, 2500},
  {4, J_MUNECA,  false, 500, 2500},
  {5, J_PINZA,   false, 500, 2400},
};

float armPos[ARM_NJ], armTgt[ARM_NJ], armUsPerTick = 4.88f;
uint16_t armLast[6];
int armTrim = 0;
bool armOk = false, armOn = false, armStreaming = false;
uint32_t armAt = 0, armCmdAt = 0;

static bool pcaWrite(uint8_t reg, const uint8_t* d, uint8_t n) {
  Wire.beginTransmission(PCA_ADDR); Wire.write(reg); Wire.write(d, n);
  return Wire.endTransmission() == 0;
}
static bool pcaWrite8(uint8_t reg, uint8_t v) { return pcaWrite(reg, &v, 1); }

static bool pcaInit() {
  long pre = lroundf(PCA_OSC / (4096.0f * SERVO_HZ)) - 1;  // 27 MHz, 50 Hz -> 131
  armUsPerTick = 1e6f * (pre + 1) / PCA_OSC;
  if (!pcaWrite8(0x00, 0x10)) return false;            // MODE1: SLEEP (requerido para cambiar prescaler)
  if (!pcaWrite8(0xFE, (uint8_t)pre)) return false;    // PRE_SCALE
  if (!pcaWrite8(0x01, 0x04)) return false;            // MODE2: salida totem-pole
  if (!pcaWrite8(0xFD, 0x10)) return false;            // ALL_LED_OFF_H: todas apagadas
  if (!pcaWrite8(0x00, 0x20)) return false;            // despertar con auto-incremento
  delayMicroseconds(600);
  return pcaWrite8(0x00, 0xA0);                        // RESTART | AI
}

static uint16_t armTicks(int c) {
  const ArmChannel& k = armC[c];
  float deg = armPos[k.joint];
  if (k.mirror) deg = 180.0f - deg;
  float us = k.minUs + deg * (k.maxUs - k.minUs) / 180.0f + (k.mirror ? armTrim : 0);
  us = constrain(us, (float)k.minUs, (float)k.maxUs);
  return (uint16_t)lroundf(us / armUsPerTick);
}

static bool armWriteAll(bool force);
// Enciende o apaga las salidas. Sin OE se apagan con ALL_LED_OFF_H = FULL_OFF (servos sueltos).
static bool armOutputs(bool on) {
  if (!on) {
    if (ARM_OE >= 0) digitalWrite(ARM_OE, HIGH);
    for (int c = 0; c < 6; c++) armLast[c] = 0xFFFF;  // forzar reescritura al volver a encender
    return pcaWrite8(0xFD, 0x10);
  }
  if (!armWriteAll(true)) return false;
  if (ARM_OE >= 0) digitalWrite(ARM_OE, LOW);
  return true;
}

static bool armWriteAll(bool force) {
  for (int c = 0; c < 6; c++) {
    uint16_t t = armTicks(c);
    if (!force && t == armLast[c]) continue;
    uint8_t d[4] = {0, 0, (uint8_t)(t & 0xFF), (uint8_t)(t >> 8)};
    if (!pcaWrite(0x06 + 4 * armC[c].ch, d, 4)) return false;
    armLast[c] = t;
  }
  return true;
}

// Diagnóstico de una línea del bus (I2C suelto): lecturas con pull-up, pull-down y empujándola a HIGH
// unos microsegundos. drive_hi=0 => corto duro a GND (o pin dañado); pullup=0 y drive_hi=1 => una
// resistencia externa la jala a GND (p. ej. pull-ups del módulo hacia un VCC en 0 V).
static void armProbePin(int pin, const char* name) {
  pinMode(pin, INPUT);          delayMicroseconds(200); int fl = digitalRead(pin);
  pinMode(pin, INPUT_PULLUP);   delayMicroseconds(200); int pu = digitalRead(pin);
  pinMode(pin, INPUT_PULLDOWN); delayMicroseconds(200); int pd = digitalRead(pin);
  pinMode(pin, INPUT_PULLUP);   delayMicroseconds(50);
  gpio_set_direction((gpio_num_t)pin, GPIO_MODE_INPUT_OUTPUT);
  gpio_set_level((gpio_num_t)pin, 1); delayMicroseconds(20);
  int hi = gpio_get_level((gpio_num_t)pin);
  gpio_set_level((gpio_num_t)pin, 0);
  pinMode(pin, INPUT_PULLUP);
  Out.printf("ARM,PROBE,%s=GPIO%d,float=%d,pullup=%d,pulldown=%d,drive_hi=%d,%s\n", name, pin, fl, pu, pd, hi,
             !hi ? "CORTO a GND o pin danado" : !pu ? "jalada a GND por resistencia (VCC del modulo en 0 V?)" : "OK");
}

// Escanea el bus I2C, imprime lo encontrado y elige la dirección del PCA9685.
// Imprime: ARM,I2C,sda=21,scl=22,found=0x40 0x70   (0x70 es la dirección "all-call" del mismo PCA9685)
bool armDetect() {
  uint8_t pick = 0;
  // Bus pegado en 0 (PCA9685 dañado o corto): no escanear, cada intento tardaría el timeout
  // y 126 direcciones frenarían el control de motores más de 1 s.
  // En el core ESP32 3.x/4.x, digitalRead() sobre un pin que ya usa el I2C da un valor
  // "inconsistente" (casi siempre 0) y el bus parecía en corto aunque estuviera bien.
  // Se mide de verdad: se suelta el I2C, se leen los pines como entradas con pull-up y se reinicia.
  Wire.end();
  pinMode(ARM_SDA, INPUT_PULLUP); pinMode(ARM_SCL, INPUT_PULLUP);
  delayMicroseconds(200);
  int sda = digitalRead(ARM_SDA), scl = digitalRead(ARM_SCL);
  Wire.begin(ARM_SDA, ARM_SCL, 100000);
  Wire.setTimeOut(10);
  if (!sda || !scl) {
    Wire.end();
    armProbePin(ARM_SDA, "SDA");
    armProbePin(ARM_SCL, "SCL");
    Wire.begin(ARM_SDA, ARM_SCL, 100000);
    Wire.setTimeOut(10);
    for (int c = 0; c < 6; c++) armLast[c] = 0xFFFF;
    armOk = false;
    Out.printf("ARM,I2C,sda=%d,scl=%d,bus stuck low (SDA=%d SCL=%d): revisa PCA9685\n", ARM_SDA, ARM_SCL, sda, scl);
    Out.printf("ARM,DETECT,FAIL,addr=0x%02X\n", PCA_ADDR);
    return false;
  }
  Out.printf("ARM,I2C,sda=%d,scl=%d,found=", ARM_SDA, ARM_SCL);
  int n = 0;
  for (uint8_t a = 1; a < 127; a++) {
    Wire.beginTransmission(a);
    if (Wire.endTransmission() != 0) continue;
    Out.printf("%s0x%02X", n++ ? " " : "", a);
    if (a >= 0x40 && a <= 0x7F && a != 0x70 && !pick) pick = a;
  }
  if (!pick) {  // solo responde el all-call: también sirve para escribir
    Wire.beginTransmission(0x70);
    if (Wire.endTransmission() == 0) pick = 0x70;
  }
  Out.println(n ? "" : "none");
  if (pick) PCA_ADDR = pick;
  for (int c = 0; c < 6; c++) armLast[c] = 0xFFFF;
  armOk = pick && pcaInit();  // pcaInit deja todas las salidas apagadas
  Out.printf("ARM,DETECT,%s,addr=0x%02X\n", armOk ? "OK" : "FAIL", PCA_ADDR);
  return armOk;
}

void armSetup() {
  if (ARM_OE >= 0) { pinMode(ARM_OE, OUTPUT); digitalWrite(ARM_OE, HIGH); }  // salidas apagadas hasta ARM,ON
  for (int j = 0; j < ARM_NJ; j++) armPos[j] = armTgt[j] = armJ[j].home;
  Wire.begin(ARM_SDA, ARM_SCL, 100000);  // 100 kHz: más tolerante a cables largos y pull-ups débiles
  Wire.setTimeOut(10);
  armDetect();
  armAt = millis();
}

void armReport() {
  Out.printf("ARM,STATUS,ok=%d,on=%d,trim=%d,POS", armOk, armOn, armTrim);
  for (int j = 0; j < ARM_NJ; j++) Out.printf(",%.1f", armPos[j]);
  Out.print(",TGT");
  for (int j = 0; j < ARM_NJ; j++) Out.printf(",%.1f", armTgt[j]);
  Out.println();
}

void armStop() {
  for (int j = 0; j < ARM_NJ; j++) armTgt[j] = armPos[j];
  armStreaming = false;
}

static void armFault(const char* why) {
  armOk = false; armStreaming = false;
  Out.printf("ARM,FAULT,%s\n", why);  // el PCA9685 mantiene el último pulso
}

void armUpdate() {
  if (!armOk) return;
  uint32_t now = millis();
  if (!armOn) { armAt = now; return; }  // sin OE: no escribir pulsos mientras está apagado
  if (now - armAt < ARM_PERIOD) return;
  float sec = fminf(0.1f, (now - armAt) / 1000.0f);
  armAt = now;
  if (armStreaming && now - armCmdAt > ARM_WATCHDOG_MS) armStop();  // pérdida de comunicación: congelar
  float step = ARM_SPEED * sec;
  for (int j = 0; j < ARM_NJ; j++) {
    float d = armTgt[j] - armPos[j];
    armPos[j] += fabsf(d) > step ? copysignf(step, d) : d;
  }
  if (!armWriteAll(false)) armFault("I2C write");
}

static bool armNum(const char* s, float& v) {
  char* end; v = strtof(s, &end);
  return end != s && !*end && isfinite(v);
}

// Recibe la línea ya en mayúsculas y sin espacios. Devuelve true si era del brazo.
bool armCommand(char* s) {
  bool isA = s[0] == 'A' && s[1] == ',';
  if (!isA && strncmp(s, "ARM,", 4)) return false;
  char tmp[100]; strncpy(tmp, s, sizeof(tmp) - 1); tmp[sizeof(tmp) - 1] = 0;
  char* f[8]; int n = 0; f[n++] = tmp;
  for (char* p = tmp; *p; p++) if (*p == ',') { *p = 0; if (n == 8) { Out.println("ARM,ERR,fields"); return true; } f[n++] = p + 1; }

  if (isA) {
    if (!armOk) { Out.println("ARM,ERR,PCA9685 not ready"); return true; }
    if (!armOn) { Out.println("ARM,ERR,outputs off; send ARM,ON"); return true; }
    if (n != ARM_NJ + 1) { Out.println("ARM,ERR,use A,cint,homb,codo,mun,pinza"); return true; }
    float v[ARM_NJ];
    for (int j = 0; j < ARM_NJ; j++) if (!armNum(f[j + 1], v[j])) { Out.println("ARM,ERR,number"); return true; }
    for (int j = 0; j < ARM_NJ; j++) armTgt[j] = constrain(v[j], armJ[j].minDeg, armJ[j].maxDeg);
    armStreaming = true; armCmdAt = millis();
    return true;
  }

  const char* c = n > 1 ? f[1] : "";
  if (!strcmp(c, "STATUS") && n == 2) { armReport(); return true; }
  if (!strcmp(c, "OFF") && n == 2) {
    armOn = false; armStop();
    if (armOk && !armOutputs(false)) { armFault("I2C write"); return true; }
    Out.println("ARM,OK,OFF"); return true;
  }
  if (!strcmp(c, "SCAN") && n == 2) { armDetect(); armReport(); return true; }
  if (!armOk && !strcmp(c, "ON") && n == 2) armDetect();  // reintentar antes de rendirse
  if (!armOk) { Out.printf("ARM,ERR,PCA9685 not ready (SDA=%d SCL=%d); send ARM,SCAN\n", ARM_SDA, ARM_SCL); return true; }
  if (!strcmp(c, "ON") && n == 2) {
    armStop();
    if (!armOutputs(true)) { armFault("I2C write"); return true; }
    armOn = true; Out.println("ARM,OK,ON"); return true;
  }
  if (!strcmp(c, "HOME") && n == 2) {
    if (!armOn) { Out.println("ARM,ERR,outputs off; send ARM,ON"); return true; }
    for (int j = 0; j < ARM_NJ; j++) armTgt[j] = armJ[j].home;
    armStreaming = false; Out.println("ARM,OK,HOME"); return true;
  }
  float v;
  if (!strcmp(c, "TRIM") && n == 3 && armNum(f[2], v) && fabsf(v) <= TRIM_MAX) {
    armTrim = (int)lroundf(v);
    if (!armWriteAll(false)) { armFault("I2C write"); return true; }
    Out.printf("ARM,OK,TRIM,%d\n", armTrim); return true;
  }
  // Prueba manual desde el Monitor Serie: mueve una articulación y termina el recorrido (sin watchdog).
  if (!strcmp(c, "SET") && n == 4 && armNum(f[3], v)) {
    if (!armOn) { Out.println("ARM,ERR,outputs off; send ARM,ON"); return true; }
    for (int j = 0; j < ARM_NJ; j++) if (!strcmp(f[2], armJ[j].name)) {
      armStreaming = false;
      armTgt[j] = constrain(v, armJ[j].minDeg, armJ[j].maxDeg);
      Out.printf("ARM,OK,SET,%s,%.1f\n", armJ[j].name, armTgt[j]); return true;
    }
    Out.println("ARM,ERR,joint: CINTURA|HOMBRO|CODO|MUNECA|PINZA"); return true;
  }
  Out.println("ARM,ERR,use ARM,ON|OFF|HOME|STATUS|SCAN|TRIM,us|SET,joint,deg");
  return true;
}
