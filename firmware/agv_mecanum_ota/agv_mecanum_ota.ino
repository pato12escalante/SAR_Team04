/*
  AGV MECANUM - ESP32 WROOM Freenove 40-pin  ·  CONTROL REMOTO (SIN ENCODERS)
  4x GA25-370 + DRV8871, lazo abierto: el mando decide el PWM de cada rueda.
  Xbox -> interfaz (navegador) -> consola.py -> WiFi TCP o USB -> ESP32
  OTA via ArduinoOTA

  Orden de motores (índice 0..3):
    0 = trasera izquierda  (TI)
    1 = delantera izquierda (DI)
    2 = trasera derecha    (TD)
    3 = delantera derecha  (DD)

  Comandos (USB serie 115200 o TCP 192.168.4.1:3333, uno por línea):
    D,vx,vy,wz,enable   vx/vy en m/s, wz en rad/s (mismas unidades que antes).
                        Se normalizan con MAX_VX/MAX_VY/MAX_WZ: el máximo = PWM_MAX.
                        vx adelante+, vy derecha+, wz horario+. enable 0/1 (hombre muerto).
    J,x,y,r,enable      igual que D pero ya normalizado de -1 a 1 (joystick directo).
    A,cint,homb,codo,mun,pinza · ARM,ON/OFF/HOME/STATUS/TRIM,us/SET,art,grados  brazo (brazo.h, igual que el V7).
                        Ver brazo.h. STOP, el paro físico y la pérdida del cliente WiFi congelan el brazo.
    W,rueda,pct[,en]    mueve UNA rueda (TI, DI, TD o DD) a pct % de PWM (-100..100), las demás quietas.
                        Ej.: W,DI,40  ·  W,TD,-35. Se detiene sola a 1.5 s: reenvíalo para seguir.
    M,ti,di,td,dd[,en]  % de PWM de cada rueda por separado (-100..100), mismo tiempo límite de 1.5 s.
    T,rueda,factor      ajuste del movimiento LATERAL de una rueda (0.20..1.50, 1 = sin cambio).
                        Se guarda en la flash del ESP32. T solo = muestra los cuatro (TRIM,ti,di,td,dd).
    STOP                detiene todo
    STATUS              estado (comando, PWM por rueda, fallo, paro)
    RESET               borra el fallo si el paro físico está suelto

  Sin encoders no hay velocidad medida: la misma orden da velocidades algo
  distintas en cada rueda y con la batería. Ajusta PWM_MIN/PWM_MAX y MOTOR_SIGN.

  PUESTA EN MARCHA (ruedas en el aire):
    1. D,0.1,0,0,1 repetido (o el mando): las 4 ruedas deben girar "hacia adelante".
       La que gire al revés -> pon -1 en su MOTOR_SIGN.
    2. Prueba lateral (vy) y giro (wz): si lateral y giro salen cambiados,
       revisa el patrón de rodillos (X vs O).
    3. Sube PWM_MIN hasta que todas arranquen con el mínimo movimiento del stick.
*/

#include <Arduino.h>
#include <WiFi.h>
#include <ArduinoOTA.h>
#include <Preferences.h>
#include <math.h>

// ---------------- WIFI / OTA ----------------
// Misma red que la ESP32-CAM (CameraWebServer, IP fija 192.168.4.200) y la consola.
static const char* AP_SSID = "CartPI-AGV";
static const char* AP_PASS = "cartpi2026";
static const char* OTA_HOSTNAME = "AGV-ESP32";
static const char* OTA_PASSWORD = "AGV_OTA_2026";
static constexpr uint16_t TCP_PORT = 3333;

WiFiServer server(TCP_PORT);
WiFiClient client;
bool clientActive = false;   // en el core ESP32, if(client) ya significa "conectado"

// ---------------- BRAZO (brazo.h, el mismo módulo del firmware V7) ----------------
// brazo.h imprime con "Out": aquí Out escribe a la vez por USB y al cliente WiFi.
class SalidaDoble : public Print {
 public:
  size_t write(uint8_t c) override { return write(&c, 1); }
  size_t write(const uint8_t* b, size_t n) override {
    Serial.write(b, n);
    if (client && client.connected()) client.write(b, n);
    return n;
  }
};
SalidaDoble Out;
#include "brazo.h"

// ---------------- SEGURIDAD ----------------
#define ESTOP_PIN 34                                   // activo en LOW, pull-up externo a 3.3 V
static constexpr uint32_t COMMAND_TIMEOUT_MS = 350;   // sin comandos -> paro
static constexpr uint32_t WHEEL_TEST_TIMEOUT_MS = 1500;  // W y M (prueba por rueda, también a mano por USB)
uint32_t commandTimeoutMs = COMMAND_TIMEOUT_MS;
static constexpr uint32_t CONTROL_PERIOD_US = 10000;  // 100 Hz
static constexpr uint32_t TELEMETRY_PERIOD_MS = 250;

// ---------------- PINES DE MOTOR ----------------
// Verificado en el carrito (2026-11-29, prueba por rueda): 2/0 = DI, 17/5 = TI, 33/25 = TD, 14/12 = DD.
static const uint8_t IN1[4] = {17, 2, 33, 14};   // TI, DI, TD, DD
static const uint8_t IN2[4] = {5, 0, 25, 12};
static const char* const NAME[4] = {"TI", "DI", "TD", "DD"};

// -1 si el motor gira al revés de lo esperado (ver PUESTA EN MARCHA).
static const int8_t MOTOR_SIGN[4] = {1, 1, 1, 1};

// ---------------- ENVOLVENTE DEL MANDO ----------------
// Solo sirven para normalizar D,vx,vy,wz: ese valor = stick a fondo.
static constexpr float MAX_VX_MPS = 0.25f;
static constexpr float MAX_VY_MPS = 0.20f;
static constexpr float MAX_WZ_RAD_S = 1.00f;
static constexpr float STICK_DEADZONE = 0.06f;        // por debajo de esto la rueda no recibe PWM

// ---------------- PWM ----------------
static constexpr uint32_t PWM_FREQ = 20000;
static constexpr uint8_t PWM_BITS = 8;

// Escala de PWM (%): el mínimo es lo que necesita la rueda para empezar a girar
// (banco: ~21-23 % a 25 RPM sin carga); el máximo limita la velocidad final.
static constexpr float PWM_MIN = 22.0f;
static constexpr float PWM_MAX = 100.0f;   // la velocidad máxima se limita desde la interfaz (25–100 %)

// Rampa (puntos de % por segundo): evita tirones y picos de corriente.
static constexpr float SLEW_UP_PER_SEC = 160.0f;
static constexpr float SLEW_DOWN_PER_SEC = 320.0f;

// Empujón de arranque desde reposo para vencer la fricción estática.
static constexpr float KICK_PWM = 32.0f;
static constexpr uint32_t KICK_MS = 120;

// ---------------- ESTADO ----------------
float cmd[3] = {0, 0, 0};          // x, y, r normalizados (-1..1)
// Ajuste del lateral por rueda (TI, DI, TD, DD): multiplica solo el término y de la mezcla.
// Sirve para igualar una rueda que se acelera de más al desplazarse de lado. Persistente (NVS).
float latTrim[4] = {1, 1, 1, 1};
Preferences prefs;
float targetPWM[4] = {0, 0, 0, 0};
float pwmOut[4] = {0, 0, 0, 0};
uint32_t kickUntil[4] = {0, 0, 0, 0};

bool driveEnabled = false;
bool faultLatched = false;
String faultReason = "";
uint32_t lastCommandMs = 0;
uint32_t lastControlUs = 0;
uint32_t lastTelemetryMs = 0;

String serialLine;
String tcpLine;

// ---------------- PWM (core 2.x y 3.x+) ----------------
#if ESP_ARDUINO_VERSION_MAJOR >= 3
static void pwmSetup(uint8_t i) {
  ledcAttach(IN1[i], PWM_FREQ, PWM_BITS);
  ledcAttach(IN2[i], PWM_FREQ, PWM_BITS);
}
static void pwmWrite(uint8_t i, uint8_t a, uint8_t b) {
  ledcWrite(IN1[i], a);
  ledcWrite(IN2[i], b);
}
#else
static void pwmSetup(uint8_t i) {
  ledcSetup(2 * i, PWM_FREQ, PWM_BITS);
  ledcSetup(2 * i + 1, PWM_FREQ, PWM_BITS);
  ledcAttachPin(IN1[i], 2 * i);
  ledcAttachPin(IN2[i], 2 * i + 1);
}
static void pwmWrite(uint8_t i, uint8_t a, uint8_t b) {
  ledcWrite(2 * i, a);
  ledcWrite(2 * i + 1, b);
}
#endif

// DRV8871 en modo freno ("slow decay"): una entrada fija en HIGH y la otra con PWM invertido.
// Así el motor alterna entre "avanza" y "frena" (no "suelto"), y la velocidad es casi proporcional
// al % incluso a 20 kHz. En modo suelto (una entrada PWM y la otra LOW) a 20 kHz la corriente se
// cae en cada ciclo y el carrito avanza muy lento aunque el % sea alto.
void writeMotor(uint8_t i, float signedPercent) {
  signedPercent = constrain(signedPercent * MOTOR_SIGN[i], -100.0f, 100.0f);
  const uint8_t off = (uint8_t)(255 - lroundf(fabsf(signedPercent) * 2.55f));   // fracción del ciclo en freno
  if (signedPercent > 0.01f) pwmWrite(i, 255, off);        // IN1 HIGH, IN2 PWM invertido -> adelante
  else if (signedPercent < -0.01f) pwmWrite(i, off, 255);  // IN2 HIGH, IN1 PWM invertido -> atrás
  else pwmWrite(i, 0, 0);                                  // detenido: libre (coast), sin frenar de golpe
}

void stopAllMotors() {
  driveEnabled = false;
  for (int k = 0; k < 3; k++) cmd[k] = 0;
  for (int i = 0; i < 4; i++) {
    targetPWM[i] = 0;
    pwmOut[i] = 0;
    kickUntil[i] = 0;
    writeMotor(i, 0);
  }
}

void broadcast(const String& s) {
  Serial.println(s);
  if (client && client.connected()) client.println(s);
}

void latchFault(const String& reason) {
  faultLatched = true;
  faultReason = reason;
  stopAllMotors();
  armStop();                                           // paro físico: el brazo se congela donde está
  broadcast("FAULT," + reason);
}

// Mezcla Mecanum normalizada. x adelante+, y derecha+, r horario+.
void setCommand(float x, float y, float r) {
  x = constrain(x, -1.0f, 1.0f);
  y = constrain(y, -1.0f, 1.0f);
  r = constrain(r, -1.0f, 1.0f);
  cmd[0] = x; cmd[1] = y; cmd[2] = r;

  float w[4] = {
    x - y * latTrim[0] + r,   // TI trasera izquierda
    x + y * latTrim[1] + r,   // DI delantera izquierda
    x + y * latTrim[2] - r,   // TD trasera derecha
    x - y * latTrim[3] - r    // DD delantera derecha
  };
  // Si alguna rueda pasa de 1, se escalan todas: se conserva la dirección del movimiento.
  float maxAbs = 1.0f;
  for (int i = 0; i < 4; i++) maxAbs = max(maxAbs, fabsf(w[i]));

  for (int i = 0; i < 4; i++) {
    const float n = w[i] / maxAbs;
    const float a = fabsf(n);
    const float pwm = (a < STICK_DEADZONE) ? 0.0f
                    : copysignf(PWM_MIN + (PWM_MAX - PWM_MIN) * (a - STICK_DEADZONE) / (1.0f - STICK_DEADZONE), n);
    targetPWM[i] = pwm;
  }
}

bool parseFour(const String& line, float& a, float& b, float& c, int& en) {
  return sscanf(line.c_str() + 2, "%f,%f,%f,%d", &a, &b, &c, &en) == 4
         && isfinite(a) && isfinite(b) && isfinite(c);
}

void printTrim(Print& out) {
  out.printf("TRIM,%.2f,%.2f,%.2f,%.2f\n", latTrim[0], latTrim[1], latTrim[2], latTrim[3]);
}

void printStatus(Print& out) {
  out.printf("STATUS,enable=%d,fault=%d,estop=%d,client=%d\n",
             driveEnabled, faultLatched, digitalRead(ESTOP_PIN) == LOW, (bool)(client && client.connected()));
  if (faultLatched) out.printf("FAULT,%s\n", faultReason.c_str());
  printTrim(out);
  out.printf("CMD,x=%.2f,y=%.2f,r=%.2f\n", cmd[0], cmd[1], cmd[2]);
  for (int i = 0; i < 4; i++) out.printf("PWM,%s,%.1f,%.1f\n", NAME[i], targetPWM[i], pwmOut[i]);
}

// Prueba por rueda: % de PWM directo, sin mezcla Mecanum (W y M).
void setWheels(const float p[4]) {
  for (int k = 0; k < 3; k++) cmd[k] = 0;
  for (int i = 0; i < 4; i++) {
    const float v = constrain(p[i], -100.0f, 100.0f);
    targetPWM[i] = fabsf(v) < 1.0f ? 0.0f : v;
  }
}

int wheelIndex(const char* n) {
  for (int i = 0; i < 4; i++) if (!strcasecmp(n, NAME[i])) return i;
  return -1;
}

void handleLine(String line, Print& from) {
  line.trim();
  if (!line.length()) return;

  // Brazo: A,cint,homb,codo,mun,pinza y ARM,... (mismo protocolo que el V7). No toca la base.
  if (line.startsWith("A,") || line.startsWith("a,") || (line.length() >= 4 && line.substring(0, 4).equalsIgnoreCase("ARM,"))) {
    char buf[100]; size_t j = 0;
    for (size_t i = 0; i < line.length() && j < sizeof buf - 1; i++)
      if (!isspace((unsigned char)line[i])) buf[j++] = toupper((unsigned char)line[i]);
    buf[j] = 0;
    armCommand(buf);
    return;
  }
  if (line.equalsIgnoreCase("STOP")) armStop();         // STOP también congela el brazo (como en el V7)

  if (line.equalsIgnoreCase("STOP")) { stopAllMotors(); lastCommandMs = millis(); return; }
  if (line.equalsIgnoreCase("STATUS")) { printStatus(from); return; }
  if (line.equalsIgnoreCase("T")) { printTrim(from); return; }
  if (line.startsWith("T,") || line.startsWith("t,")) {
    char name[4] = {0}; float f = 1;
    const int i = sscanf(line.c_str() + 2, "%3[^,],%f", name, &f) == 2 ? wheelIndex(name) : -1;
    if (i < 0 || !isfinite(f) || f < 0.2f || f > 1.5f) { from.println("ERR,usa T,DI,0.7 (0.20 a 1.50)"); return; }
    latTrim[i] = f;
    char key[4] = {'l', 't', (char)('0' + i), 0};
    prefs.putFloat(key, f);
    printTrim(Serial);
    if (client && client.connected()) printTrim(client);
    return;
  }
  if (line.equalsIgnoreCase("RESET")) {
    if (digitalRead(ESTOP_PIN) == LOW) { from.println("ERR,suelta el paro fisico antes de RESET"); return; }
    faultLatched = false;
    faultReason = "";
    stopAllMotors();
    broadcast("OK,RESET");
    return;
  }

  if (line.startsWith("W,") || line.startsWith("w,") || line.startsWith("M,") || line.startsWith("m,")) {
    float p[4] = {0, 0, 0, 0}; int en = 1;
    if (toupper(line[0]) == 'W') {
      char name[4] = {0}; float pct = 0;
      const int n = sscanf(line.c_str() + 2, "%3[^,],%f,%d", name, &pct, &en);
      const int i = wheelIndex(name);
      if (n < 2 || i < 0 || !isfinite(pct)) { from.println("ERR,usa W,DI,40 (rueda TI DI TD DD, -100..100)"); return; }
      p[i] = pct;
    } else {
      const int n = sscanf(line.c_str() + 2, "%f,%f,%f,%f,%d", &p[0], &p[1], &p[2], &p[3], &en);
      if (n < 4 || !isfinite(p[0]) || !isfinite(p[1]) || !isfinite(p[2]) || !isfinite(p[3])) { from.println("ERR,usa M,ti,di,td,dd"); return; }
    }
    lastCommandMs = millis();
    commandTimeoutMs = WHEEL_TEST_TIMEOUT_MS;
    if (faultLatched || digitalRead(ESTOP_PIN) == LOW || en == 0) { stopAllMotors(); return; }
    driveEnabled = true;
    setWheels(p);
    return;
  }

  const bool isD = line.startsWith("D,"), isJ = line.startsWith("J,");
  if (!isD && !isJ) { from.println("ERR,usa D,vx,vy,wz,en  J,x,y,r,en  W,rueda,pct  M,ti,di,td,dd  STOP  STATUS  RESET"); return; }

  float a, b, c; int en;
  if (!parseFour(line, a, b, c, en)) { from.println("ERR,formato"); return; }
  lastCommandMs = millis();
  commandTimeoutMs = COMMAND_TIMEOUT_MS;

  if (faultLatched || digitalRead(ESTOP_PIN) == LOW || en == 0) { stopAllMotors(); return; }
  driveEnabled = true;
  if (isD) setCommand(a / MAX_VX_MPS, b / MAX_VY_MPS, c / MAX_WZ_RAD_S);
  else setCommand(a, b, c);
}

void readStream(Stream& stream, String& buffer) {
  while (stream.available()) {
    const char ch = (char)stream.read();
    if (ch == '\n') { handleLine(buffer, stream); buffer = ""; }
    else if (ch != '\r') {
      if (buffer.length() < 120) buffer += ch;
      else buffer = "";                                // línea demasiado larga: se descarta
    }
  }
}

// Rampa hacia el objetivo, con empujón de arranque. Llamada a 100 Hz.
void updateMotors(float dt) {
  const uint32_t now = millis();
  for (int i = 0; i < 4; i++) {
    float target = driveEnabled && !faultLatched ? targetPWM[i] : 0.0f;
    // Empujón al salir del reposo (también después de pasar por cero al invertir).
    if (target != 0.0f && pwmOut[i] == 0.0f) kickUntil[i] = now + KICK_MS;
    if (target != 0.0f && (int32_t)(kickUntil[i] - now) > 0)
      target = copysignf(max(fabsf(target), KICK_PWM), target);

    // Al invertir el sentido se pasa primero por cero.
    float goal = target;
    if (pwmOut[i] != 0.0f && target != 0.0f && (pwmOut[i] > 0) != (target > 0)) goal = 0.0f;

    const bool rising = fabsf(goal) > fabsf(pwmOut[i]);
    const float step = (rising ? SLEW_UP_PER_SEC : SLEW_DOWN_PER_SEC) * dt;
    const float diff = goal - pwmOut[i];
    pwmOut[i] = fabsf(diff) <= step ? goal : pwmOut[i] + copysignf(step, diff);
    // Desde reposo se salta directo al mínimo útil (por debajo no gira, solo calienta).
    if (pwmOut[i] != 0.0f && fabsf(pwmOut[i]) < PWM_MIN && fabsf(goal) >= PWM_MIN)
      pwmOut[i] = copysignf(PWM_MIN, goal);
    writeMotor(i, pwmOut[i]);
  }
}

void setup() {
  // Primero: entradas del DRV8871 en LOW (GPIO0/2/5/12 son pines de arranque).
  for (int i = 0; i < 4; i++) {
    digitalWrite(IN1[i], LOW); digitalWrite(IN2[i], LOW);
    pinMode(IN1[i], OUTPUT); pinMode(IN2[i], OUTPUT);
  }
  Serial.begin(115200);
  delay(300);

  pinMode(ESTOP_PIN, INPUT);                           // GPIO34 no tiene pull-up interno
  for (int i = 0; i < 4; i++) { pwmSetup(i); writeMotor(i, 0); }

  WiFi.mode(WIFI_AP);
  WiFi.softAP(AP_SSID, AP_PASS);
  delay(200);

  ArduinoOTA.setHostname(OTA_HOSTNAME);
  ArduinoOTA.setPassword(OTA_PASSWORD);
  ArduinoOTA.onStart([]() { stopAllMotors(); Serial.println("OTA START"); });
  ArduinoOTA.begin();

  server.begin();
  server.setNoDelay(true);

  lastCommandMs = millis();
  lastControlUs = micros();
  prefs.begin("agv", false);
  for (int i = 0; i < 4; i++) {
    char key[4] = {'l', 't', (char)('0' + i), 0};
    const float f = prefs.getFloat(key, 1.0f);
    latTrim[i] = (isfinite(f) && f >= 0.2f && f <= 1.5f) ? f : 1.0f;
  }
  armSetup();                                          // brazo: PCA9685 en GPIO21/22, salidas apagadas hasta ARM,ON
  Serial.printf("READY,AGV_RC,ip=%s,port=%u\n", WiFi.softAPIP().toString().c_str(), TCP_PORT);
  Serial.println("Red CartPI-AGV (clave cartpi2026), TCP 192.168.4.1:3333. Manten LB para mover.");
}

void loop() {
  ArduinoOTA.handle();

  if (digitalRead(ESTOP_PIN) == LOW && !faultLatched) latchFault("paro de emergencia");

  // Un cliente nuevo reemplaza al anterior; al perder el cliente, la base se detiene.
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  WiFiClient incoming = server.accept();
#else
  WiFiClient incoming = server.available();
#endif
  if (incoming) {
    if (client) client.stop();
    client = incoming;
    client.setNoDelay(true);
    clientActive = true;
    tcpLine = "";
    stopAllMotors();
    client.println("READY,AGV_RC");
    printTrim(client);
    armReport();                                       // estado del brazo para el cliente nuevo
    Serial.println("TCP: cliente conectado");
  }
  if (clientActive && !client.connected()) {
    clientActive = false;
    client.stop();
    Serial.println("TCP: cliente desconectado");
    armStop();                                         // sin cliente, el brazo se congela donde está
    if (driveEnabled) { stopAllMotors(); Serial.println("PARO: cliente WiFi desconectado"); }
  }

  if (client && client.connected()) readStream(client, tcpLine);
  readStream(Serial, serialLine);

  const uint32_t nowMs = millis();
  if (driveEnabled && nowMs - lastCommandMs > commandTimeoutMs) {
    stopAllMotors();
    broadcast("WATCHDOG,sin comandos");
  }

  const uint32_t nowUs = micros();
  if ((uint32_t)(nowUs - lastControlUs) >= CONTROL_PERIOD_US) {
    const float dt = (nowUs - lastControlUs) * 1e-6f;
    lastControlUs = nowUs;
    updateMotors(dt);
  }

  armUpdate();                                         // brazo: rampa de servos a 50 Hz (independiente de la base)

  if (nowMs - lastTelemetryMs >= TELEMETRY_PERIOD_MS) {
    lastTelemetryMs = nowMs;
    // Telemetría a 4 Hz por USB y WiFi: habilitado, fallo, paro físico, comando y PWM aplicado (TI, DI, TD, DD).
    char tel[128];
    snprintf(tel, sizeof tel, "TEL,en=%d,f=%d,e=%d,x=%.2f,y=%.2f,r=%.2f,pwm=%.0f,%.0f,%.0f,%.0f",
             driveEnabled, faultLatched, digitalRead(ESTOP_PIN) == LOW, cmd[0], cmd[1], cmd[2],
             pwmOut[0], pwmOut[1], pwmOut[2], pwmOut[3]);
    broadcast(tel);
  }
}
