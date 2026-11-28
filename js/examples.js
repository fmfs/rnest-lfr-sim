/* rNest LFR Sim — example programs */
(function (LFR) {
  'use strict';

  const PID_INO = `/*
 * PID line follower — Arduino Uno + L298N + 5-channel IR array
 * Sensors S0..S4 on A0..A4 (left -> right).
 * analogRead: black line ~900, white mat ~80.
 */
#define ENA 5
#define IN1 7
#define IN2 8
#define ENB 6
#define IN3 9
#define IN4 10

const int N = 5;
const int sensorPins[N] = {A0, A1, A2, A3, A4};

float Kp = 0.05;
float Ki = 0.0;
float Kd = 0.6;
int baseSpeed = 170;

float lastError = 0;
float integral = 0;

void setup() {
  Serial.begin(115200);
  pinMode(ENA, OUTPUT); pinMode(IN1, OUTPUT); pinMode(IN2, OUTPUT);
  pinMode(ENB, OUTPUT); pinMode(IN3, OUTPUT); pinMode(IN4, OUTPUT);
  Serial.println("PID line follower ready");
}

void loop() {
  float error = readLine();
  integral = constrain(integral + error, -20000, 20000);
  float derivative = error - lastError;
  lastError = error;

  float turn = Kp * error + Ki * integral + Kd * derivative;
  setMotors(baseSpeed + turn, baseSpeed - turn);
  delay(5);
}

// Line position: -2000 (far left) .. 0 (centre) .. +2000 (far right)
float readLine() {
  long weighted = 0;
  long sum = 0;
  bool seen = false;
  for (int i = 0; i < N; i++) {
    int v = analogRead(sensorPins[i]);
    if (v > 500) seen = true;
    weighted += (long)v * i * 1000;
    sum += v;
  }
  if (!seen) return lastError > 0 ? 2600 : -2600;  // lost: steer hard to the last side
  return (float)weighted / sum - 2000;
}

void setMotors(int left, int right) {
  left = constrain(left, -255, 255);
  right = constrain(right, -255, 255);
  digitalWrite(IN1, left >= 0 ? HIGH : LOW);
  digitalWrite(IN2, left >= 0 ? LOW : HIGH);
  analogWrite(ENA, abs(left));
  digitalWrite(IN3, right >= 0 ? HIGH : LOW);
  digitalWrite(IN4, right >= 0 ? LOW : HIGH);
  analogWrite(ENB, abs(right));
}
`;

  const BANG_INO = `/*
 * 3-sensor line follower using digitalRead (black = HIGH)
 * Sensors: left A0, centre A1, right A2.  (Robot > Sensors > Count = 3)
 * Handles curves, 90° corners, crossings and gaps. Acute corners need more
 * sensors: see the "rNest LFR · turns + inverted" example.
 */
#define ENA 5
#define IN1 7
#define IN2 8
#define ENB 6
#define IN3 9
#define IN4 10

#define LEFT_S   A0
#define CENTER_S A1
#define RIGHT_S  A2

int speed = 150;
int spin  = 130;      // turn speed when the line is lost at a corner
int lastSide = 0;     // -1 = line last seen on the left, 1 = right, 0 = centre

void setup() {
  pinMode(LEFT_S, INPUT); pinMode(CENTER_S, INPUT); pinMode(RIGHT_S, INPUT);
  pinMode(ENA, OUTPUT); pinMode(IN1, OUTPUT); pinMode(IN2, OUTPUT);
  pinMode(ENB, OUTPUT); pinMode(IN3, OUTPUT); pinMode(IN4, OUTPUT);
}

void loop() {
  int l = digitalRead(LEFT_S);
  int c = digitalRead(CENTER_S);
  int r = digitalRead(RIGHT_S);

  // remember where the line was, for when all three lose it
  if (l && !r)      lastSide = -1;
  else if (r && !l) lastSide = 1;
  else if (c)       lastSide = 0;

  if (l && !r)       drive(-40, speed);       // line on the left  -> turn left
  else if (r && !l)  drive(speed, -40);       // line on the right -> turn right
  else if (c || (l && r)) drive(speed, speed); // centred or crossing -> straight
  else if (lastSide < 0) drive(-spin, spin);  // lost after a left turn  -> spin left
  else if (lastSide > 0) drive(spin, -spin);  // lost after a right turn -> spin right
  else               drive(speed / 2, speed / 2); // lost while centred (gap) -> keep going
}

void drive(int left, int right) {
  digitalWrite(IN1, left >= 0 ? HIGH : LOW);
  digitalWrite(IN2, left >= 0 ? LOW : HIGH);
  analogWrite(ENA, abs(left));
  digitalWrite(IN3, right >= 0 ? HIGH : LOW);
  digitalWrite(IN4, right >= 0 ? LOW : HIGH);
  analogWrite(ENB, abs(right));
}
`;

  const CORNER_INO = `/*
 * PID + 90° corner handling (try the "Right angles" field)
 * When every sensor loses the line, spin on the spot toward the side
 * it was last seen until the centre sensor finds it again.
 */
#define ENA 5
#define IN1 7
#define IN2 8
#define ENB 6
#define IN3 9
#define IN4 10

float Kp = 0.05, Kd = 0.6;
int baseSpeed = 150;
float lastError = 0;

void setup() {
  Serial.begin(115200);
}

void loop() {
  if (lineLost()) {
    Serial.println(lastError > 0 ? "corner -> right" : "corner -> left");
    if (lastError > 0) { while (analogRead(A2) < 500) setMotors(150, -150); }
    else               { while (analogRead(A2) < 500) setMotors(-150, 150); }
    lastError = 0;
  }

  float error = linePosition();
  float turn = Kp * error + Kd * (error - lastError);
  lastError = error;
  setMotors(baseSpeed + turn, baseSpeed - turn);
  delay(5);
}

bool lineLost() {
  for (int i = 0; i < 5; i++) {
    if (analogRead(A0 + i) > 500) return false;
  }
  return true;
}

float linePosition() {
  long weighted = 0, sum = 0;
  for (int i = 0; i < 5; i++) {
    int v = analogRead(A0 + i);
    weighted += (long)v * i * 1000;
    sum += v;
  }
  return (float)weighted / sum - 2000;
}

void setMotors(int left, int right) {
  left = constrain(left, -255, 255);
  right = constrain(right, -255, 255);
  digitalWrite(IN1, left >= 0 ? HIGH : LOW);
  digitalWrite(IN2, left >= 0 ? LOW : HIGH);
  analogWrite(ENA, abs(left));
  digitalWrite(IN3, right >= 0 ? HIGH : LOW);
  digitalWrite(IN4, right >= 0 ? LOW : HIGH);
  analogWrite(ENB, abs(right));
}
`;

  const PID_JS = `// JavaScript mode — high-level API
// readSensors()  -> array 0..1000 per sensor (black = 1000), left -> right
// motor(l, r)    -> wheel power -255..255
// print(...)     -> console

const Kp = 0.05, Kd = 0.6, BASE = 170;
let last = 0;

function setup() {
  print("JS PID ready ·", SENSOR_COUNT, "sensors");
}

function loop() {
  const s = readSensors();
  const mid = (s.length - 1) / 2;
  let sum = 0, w = 0;
  s.forEach((v, i) => { sum += v; w += v * i; });

  let error;
  if (Math.max(...s) < 450) error = last > 0 ? 2600 : -2600;  // lost line
  else error = (w / sum - mid) * 1000;

  const turn = Kp * error + Kd * (error - last);
  last = error;
  motor(BASE + turn, BASE - turn);
  delay(5);
}
`;

  const RNEST_PID = `/*
 * rNest LFR - basic PID line follower
 *
 * Hardware (from our PCBs):
 *   STM32F411 Black Pill carrier v2.9
 *   16 x TCRT5000 sensor board, read through a CD74HC4067 mux
 *     mux select S0..S3 = PB12..PB15, mux output SIG = PA4 (ADC)
 *   TB6612FNG driver (PWMA / PWMB / STBY tied high)
 *     left motor  AIN1 = PA6, AIN2 = PA7
 *     right motor BIN1 = PB0, BIN2 = PB1
 *
 * Sensor 0 = far left ... sensor 15 = far right. Black line reads high.
 */

const int MUX_S[4] = {PB12, PB13, PB14, PB15};
const int MUX_SIG  = PA4;
const int L_IN1 = PA6, L_IN2 = PA7;
const int R_IN1 = PB0, R_IN2 = PB1;

const int N = 16;
const int WHITE = 400;        // 12-bit ADC: white mat ~330, black line ~3600
const int THRESHOLD = 2000;

float Kp = 0.025;
float Ki = 0.0;
float Kd = 0.5;
int baseSpeed = 200;

float lastError = 0;
float integral = 0;

void setup() {
  Serial.begin(115200);
  analogReadResolution(12);
  for (int b = 0; b < 4; b++) pinMode(MUX_S[b], OUTPUT);
  pinMode(L_IN1, OUTPUT); pinMode(L_IN2, OUTPUT);
  pinMode(R_IN1, OUTPUT); pinMode(R_IN2, OUTPUT);
  Serial.println("rNest LFR: basic PID");
}

void loop() {
  float error = readLine();
  integral = constrain(integral + error, -50000, 50000);
  float derivative = error - lastError;
  lastError = error;

  float turn = Kp * error + Ki * integral + Kd * derivative;
  setMotor(L_IN1, L_IN2, baseSpeed + turn);
  setMotor(R_IN1, R_IN2, baseSpeed - turn);
  delay(2);
}

// Select one mux channel and read it
int readSensor(int ch) {
  for (int b = 0; b < 4; b++) digitalWrite(MUX_S[b], (ch >> b) & 1);
  delayMicroseconds(10);                       // let the mux settle
  return analogRead(MUX_SIG);
}

// Line position: -7500 (far left) .. 0 (centre) .. +7500 (far right)
float readLine() {
  long weighted = 0, sum = 0;
  bool seen = false;
  for (int i = 0; i < N; i++) {
    int v = readSensor(i);
    if (v > THRESHOLD) seen = true;
    v = v - WHITE;
    if (v < 0) v = 0;
    weighted += (long)v * i * 1000;
    sum += v;
  }
  if (!seen) return lastError > 0 ? 9000 : -9000;   // lost: turn hard to the last side
  return (float)weighted / sum - 7500;
}

// TB6612: PWM on IN1 = forward, PWM on IN2 = reverse
void setMotor(int in1, int in2, int speed) {
  speed = constrain(speed, -255, 255);
  if (speed >= 0) { analogWrite(in1, speed);  digitalWrite(in2, LOW); }
  else            { digitalWrite(in1, LOW);   analogWrite(in2, -speed); }
}
`;

  const RNEST_LOGIC = `/*
 * rNest LFR - turns + inverted line
 * Same hardware as the basic PID example. Adds two pieces of logic:
 *   1. Corners (acute or sharp 90°): the wing sensors pass over the new branch
 *      just before the line ends ahead. Remember which wing saw it last; when
 *      the line is lost, spin that way until the centre sensors find it again.
 *   2. Gaps: if no wing saw a branch, drive straight for 120 ms first.
 *   3. Inverted zone (white line on black): if most sensors read black,
 *      flip every reading so the white line looks like a black one.
 */

const int MUX_S[4] = {PB12, PB13, PB14, PB15};
const int MUX_SIG  = PA4;
const int L_IN1 = PA6, L_IN2 = PA7;
const int R_IN1 = PB0, R_IN2 = PB1;

const int N = 16;
const int WHITE = 400;
const int THRESHOLD = 2000;

float Kp = 0.025, Kd = 0.5;
int baseSpeed = 180;
int spinSpeed = 170;

int raw[N];
float lastError = 0;
bool inverted = false;
int wingSide = 0;                 // -1 = left wing saw the line last, +1 = right wing
unsigned long wingTime = 0;

void setup() {
  Serial.begin(115200);
  analogReadResolution(12);
  for (int b = 0; b < 4; b++) pinMode(MUX_S[b], OUTPUT);
  pinMode(L_IN1, OUTPUT); pinMode(L_IN2, OUTPUT);
  pinMode(R_IN1, OUTPUT); pinMode(R_IN2, OUTPUT);
}

void loop() {
  int seen = readAll();

  if (seen == 0) {                                  // line lost
    int dir;
    if (millis() - wingTime < 250) {
      dir = wingSide;                                // a wing just saw a branch: it is a corner
    } else {
      unsigned long t0 = millis();                   // nothing on the wings: maybe a gap, go straight a bit
      while (millis() - t0 < 120) {
        setMotor2(baseSpeed, baseSpeed);
        if (readAll() > 0) return;                   // line is back
      }
      dir = lastError > 0 ? 1 : -1;
    }
    while (!centreSeesLine()) setMotor2(dir * spinSpeed, -dir * spinSpeed);
    lastError = 0;
    return;
  }

  float error = linePosition();
  float turn = Kp * error + Kd * (error - lastError);
  lastError = error;
  setMotor2(baseSpeed + turn, baseSpeed - turn);
  delay(2);
}

// Read all 16 sensors into raw[], flip them on a black mat, return how many see the line
int readAll() {
  int black = 0;
  for (int i = 0; i < N; i++) {
    raw[i] = readSensor(i);
    if (raw[i] > THRESHOLD) black++;
  }
  bool inv = black >= 11;                            // most of the bar on black = inverted zone
  if (inv != inverted) { inverted = inv; Serial.println(inverted ? "inverted zone" : "normal zone"); }
  int seen = 0;
  for (int i = 0; i < N; i++) {
    if (inverted) raw[i] = 4095 - raw[i];
    if (raw[i] > THRESHOLD) seen++;
  }
  bool leftWing  = raw[0] > THRESHOLD || raw[1] > THRESHOLD || raw[2] > THRESHOLD || raw[3] > THRESHOLD;
  bool rightWing = raw[12] > THRESHOLD || raw[13] > THRESHOLD || raw[14] > THRESHOLD || raw[15] > THRESHOLD;
  if (leftWing != rightWing && seen < 11) { wingSide = leftWing ? -1 : 1; wingTime = millis(); }
  return seen;
}

bool centreSeesLine() {
  readAll();
  return raw[7] > THRESHOLD || raw[8] > THRESHOLD;
}

// -7500 (far left) .. +7500 (far right)
float linePosition() {
  long weighted = 0, sum = 0;
  for (int i = 0; i < N; i++) {
    int v = raw[i] - WHITE;
    if (v < 0) v = 0;
    weighted += (long)v * i * 1000;
    sum += v;
  }
  return (float)weighted / sum - 7500;
}

int readSensor(int ch) {
  for (int b = 0; b < 4; b++) digitalWrite(MUX_S[b], (ch >> b) & 1);
  delayMicroseconds(10);
  return analogRead(MUX_SIG);
}

void setMotor2(int left, int right) {
  setMotor(L_IN1, L_IN2, left);
  setMotor(R_IN1, R_IN2, right);
}

void setMotor(int in1, int in2, int speed) {
  speed = constrain(speed, -255, 255);
  if (speed >= 0) { analogWrite(in1, speed);  digitalWrite(in2, LOW); }
  else            { digitalWrite(in1, LOW);   analogWrite(in2, -speed); }
}
`;

  // Generic examples run on the Custom robot with a simple straight sensor bar and an L298N.
  const G = () => ({ model: 'custom', chMask: 0xFFFF, maxSpeed: 900, tau: 60, deadband: 20, wheelBase: 120, wheelD: 36,
    pins: { ENA: '5', IN1: '7', IN2: '8', ENB: '6', IN3: '9', IN4: '10' } });
  const bar = (count, spacing) => ({ layout: { type: 'line', count, spacing, offset: 80 }, bus: { type: 'direct' } });
  LFR.EXAMPLES = [
    { id: 'rnest', name: 'rNest LFR · basic PID', lang: 'arduino', file: 'rnest_pid.ino', code: RNEST_PID, cfg: { model: 'rnest16', chMask: 0xFFFF, maxSpeed: 1530, tau: 90, deadband: 25, wheelBase: 115, wheelD: 43, axleFromRear: 10 } },
    { id: 'rnestlogic', name: 'rNest LFR · turns + inverted', lang: 'arduino', file: 'rnest_logic.ino', code: RNEST_LOGIC, cfg: { model: 'rnest16', chMask: 0xFFFF, maxSpeed: 1530, tau: 90, deadband: 25, wheelBase: 115, wheelD: 43, axleFromRear: 10 }, field: 'acuteR' },
    { id: 'pid', name: 'Custom · 5-sensor PID · Arduino + L298N', lang: 'arduino', file: 'pid_follower.ino', code: PID_INO, cfg: G(), robot: bar(5, 15) },
    { id: 'bang', name: 'Custom · 3-sensor digital', lang: 'arduino', file: 'three_sensor.ino', code: BANG_INO, cfg: G(), robot: bar(3, 18) },
    { id: 'corner', name: 'Custom · 90° corners', lang: 'arduino', file: 'corners.ino', code: CORNER_INO, cfg: G(), robot: bar(5, 15), field: 'right' },
    { id: 'js', name: 'Custom · PID · JavaScript API', lang: 'js', file: 'pid_follower.js', code: PID_JS, cfg: G(), robot: bar(5, 15) },
  ];
})(window.LFR = window.LFR || {});
