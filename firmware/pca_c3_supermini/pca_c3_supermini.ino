// ESP32-C3 SuperMini como reemplazo del PCA9685 del brazo (el PCA9685 se descompuso).
//
// Se hace pasar por un PCA9685 en el bus I2C: misma dirección (0x40) y mismos registros. El ESP32 principal
// del AGV (firmware agv_mecanum_ota + brazo.h) no cambia nada: escribe MODE1, PRE_SCALE, LEDn_ON/OFF y
// ALL_LED_OFF como siempre, y este C3 genera los pulsos de servo de 50 Hz en sus propios pines (LEDC).
//
// Conexión:
//   ESP32 principal GPIO21 (SDA) -> C3 GPIO8  (I2C_SDA)
//   ESP32 principal GPIO22 (SCL) -> C3 GPIO9  (I2C_SCL)
//   GND común: ESP32 principal, C3 y la fuente de los servos (6 V).
//   Pull-ups de 4.7 kΩ a 3V3 en SDA y SCL (el módulo PCA9685 las traía; sin él, hay que ponerlas).
//   Los servos se alimentan de la fuente de 6 V, nunca del pin 5V/3V3 del C3. Solo la señal sale del C3.
//
// Canal del PCA9685 (como en brazo.h) -> pin del C3:
//   0 Cintura   -> GPIO10
//   1 Hombro A  -> GPIO7    (hombro 1)
//   2 Hombro B  -> GPIO0    (hombro 2, en espejo; el espejo y el TRIM los calcula el ESP32 principal)
//   3 Codo      -> GPIO1
//   4 Muñeca    -> GPIO3
//   5 Pinza     -> GPIO4
//
// Arduino IDE: placa "ESP32C3 Dev Module", USB CDC On Boot = Enabled (para ver el Monitor Serie por USB).
// Monitor Serie a 115200: escribe STATUS para ver los pulsos actuales.

#include <Arduino.h>
#include <Wire.h>

const uint8_t PCA_ADDR = 0x40;
const int I2C_SDA = 8, I2C_SCL = 9;
const uint32_t I2C_HZ = 100000;

const int NCH = 6;
const int SERVO_PIN[NCH] = {10, 7, 0, 1, 3, 4};
const char* SERVO_NAME[NCH] = {"CINTURA", "HOMBRO_A", "HOMBRO_B", "CODO", "MUNECA", "PINZA"};

const float PCA_OSC = 27000000.0f;        // el mismo valor que usa brazo.h para convertir µs -> ticks
const uint32_t SERVO_HZ = 50;
const uint8_t PWM_BITS = 14;              // 20 ms / 16384 = 1.22 µs de resolución
const float PERIOD_US = 1e6f / SERVO_HZ;
const uint16_t MIN_US = 400, MAX_US = 2600;  // fuera de esto no se manda pulso (protección)

// Registros del PCA9685
enum : uint8_t { MODE1 = 0x00, MODE2 = 0x01, LED0 = 0x06, ALL_LED_ON_L = 0xFA, ALL_LED_OFF_H = 0xFD, PRE_SCALE = 0xFE };
const uint8_t MODE1_SLEEP = 0x10, FULL_BIT = 0x10;

volatile uint8_t regs[256];
volatile bool dirty = true;
volatile uint32_t writes = 0;
volatile uint8_t pointer = 0;
portMUX_TYPE regLock = portMUX_INITIALIZER_UNLOCKED;
uint16_t current[NCH];                    // µs aplicados (0 = sin pulso)
uint32_t lastWriteAt = 0;

// Escritura de un byte en un registro con el mismo efecto que en el chip real.
static void writeReg(uint8_t r, uint8_t v) {
  if (r >= ALL_LED_ON_L && r <= ALL_LED_OFF_H) {        // ALL_LED_*: se copia a los 16 canales
    for (int c = 0; c < 16; c++) regs[LED0 + 4 * c + (r - ALL_LED_ON_L)] = v;
    return;
  }
  regs[r] = v;
}

// El maestro manda: [registro][datos...]. Con auto-incremento el puntero avanza en cada byte.
void onReceive(int n) {
  if (n <= 0) return;
  uint8_t data[40]; int len = 0;
  while (Wire.available() && len < (int)sizeof(data)) data[len++] = Wire.read();
  while (Wire.available()) Wire.read();
  if (!len) return;
  portENTER_CRITICAL(&regLock);
  pointer = data[0];
  for (int i = 1; i < len; i++) {
    writeReg(pointer, data[i]);
    if (pointer == ALL_LED_OFF_H) pointer = ALL_LED_ON_L;   // como el chip: el bloque ALL_LED se repite
    else pointer++;
  }
  dirty = true;
  writes++;
  portEXIT_CRITICAL(&regLock);
}

// Lecturas (el maestro casi no las usa, pero el chip real las permite).
void onRequest() {
  uint8_t r = pointer;
  Wire.write((const uint8_t*)&regs[r], r <= 0xF0 ? 16 : 256 - r);
}

static uint16_t pulseUs(int c, uint8_t prescale, bool sleeping) {
  uint8_t onL, onH, offL, offH;
  portENTER_CRITICAL(&regLock);
  onL = regs[LED0 + 4 * c]; onH = regs[LED0 + 4 * c + 1];
  offL = regs[LED0 + 4 * c + 2]; offH = regs[LED0 + 4 * c + 3];
  portEXIT_CRITICAL(&regLock);
  if (sleeping || (offH & FULL_BIT)) return 0;          // FULL_OFF o dormido: sin pulso (servo suelto)
  if (onH & FULL_BIT) return 0;                         // FULL_ON sería 100 % de ciclo: no tiene sentido en un servo
  uint16_t on = onL | (onH & 0x0F) << 8, off = offL | (offH & 0x0F) << 8;
  uint16_t ticks = (off - on) & 0x0FFF;
  float us = ticks * 1e6f * (prescale + 1) / PCA_OSC;
  return (us >= MIN_US && us <= MAX_US) ? (uint16_t)lroundf(us) : 0;
}

static void applyOutputs() {
  uint8_t mode1, prescale;
  portENTER_CRITICAL(&regLock);
  dirty = false;
  mode1 = regs[MODE1]; prescale = regs[PRE_SCALE];
  portEXIT_CRITICAL(&regLock);
  bool sleeping = mode1 & MODE1_SLEEP;
  for (int c = 0; c < NCH; c++) {
    uint16_t us = pulseUs(c, prescale, sleeping);
    if (us == current[c]) continue;
    current[c] = us;
    uint32_t duty = us ? (uint32_t)lroundf(us / PERIOD_US * ((1 << PWM_BITS) - 1)) : 0;
    ledcWrite(SERVO_PIN[c], duty);
  }
}

static void report() {
  Serial.printf("PCA_C3,addr=0x%02X,sda=%d,scl=%d,writes=%lu,mode1=0x%02X,prescale=%d,us", PCA_ADDR, I2C_SDA, I2C_SCL,
                (unsigned long)writes, regs[MODE1], regs[PRE_SCALE]);
  for (int c = 0; c < NCH; c++) Serial.printf(",%s=%u", SERVO_NAME[c], current[c]);
  Serial.println();
}

void setup() {
  Serial.begin(115200);
  // Estado de encendido del PCA9685: dormido, todas las salidas apagadas.
  for (int i = 0; i < 256; i++) regs[i] = 0;
  regs[MODE1] = 0x11; regs[MODE2] = 0x04; regs[PRE_SCALE] = 0x1E;
  for (int c = 0; c < 16; c++) regs[LED0 + 4 * c + 3] = FULL_BIT;
  for (int c = 0; c < NCH; c++) {
    ledcAttach(SERVO_PIN[c], SERVO_HZ, PWM_BITS);      // núcleo Arduino-ESP32 3.x/4.x; el C3 tiene justo 6 canales
    ledcWrite(SERVO_PIN[c], 0);                         // sin pulso hasta que el ESP32 principal mande ARM,ON
    current[c] = 0;
  }
  pinMode(I2C_SDA, INPUT_PULLUP); pinMode(I2C_SCL, INPUT_PULLUP);  // ayuda, pero pon pull-ups externas de 4.7 kΩ
  Wire.onReceive(onReceive);
  Wire.onRequest(onRequest);
  bool ok = Wire.begin(PCA_ADDR, I2C_SDA, I2C_SCL, I2C_HZ);
  delay(300);
  Serial.printf("PCA_C3,READY,%s,emulando PCA9685 en 0x%02X (SDA=%d SCL=%d)\n", ok ? "OK" : "I2C_FAIL", PCA_ADDR, I2C_SDA, I2C_SCL);
}

void loop() {
  if (dirty) {
    applyOutputs();
    lastWriteAt = millis();
  }
  // Diagnóstico por USB: STATUS imprime los pulsos aplicados.
  static char line[32]; static uint8_t len = 0;
  while (Serial.available()) {
    char ch = toupper(Serial.read());
    if (ch == '\n' || ch == '\r') {
      line[len] = 0;
      if (!strcmp(line, "STATUS")) report();
      len = 0;
    } else if (len < sizeof(line) - 1) line[len++] = ch;
  }
  delay(1);
}
