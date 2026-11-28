# rNest LFR Sim

A browser-based line follower robot simulator. Write an Arduino sketch (or JavaScript) or upload one, and the simulated robot runs it on a 1:1 scale field.

No install and no build step: it's plain HTML, CSS and JS.

## Run it

- **Quickest:** double-click `index.html`.
- **Local server** (needed for "Install app" / offline on Android):
  ```powershell
  python -m http.server 8765
  ```
  then open http://localhost:8765

## Layout

| Area | What it does |
|---|---|
| Code (left) | Editor for `.ino` / `.js`. **Upload** a file, drag & drop a file, or pick from **Examples**. |
| Field (centre) | Top-down view. Live sensor strip top-left. **Move robot**, **Follow**, **Fit**. Wheel = zoom, drag = pan. |
| Robot (right) | Sensors, drive model, L298N wiring and run settings. These apply live and are saved in the browser. |
| Dock (bottom) | **Console** (Serial output and errors), **Telemetry** (sensor bars, PWM, line position chart), **Laps**, **Compiled JS**. |

**Keys:** `Ctrl+Enter` restart and run · `Space` run/pause · `R` reset · `C` follow camera · `Ctrl+/` comment lines · `Tab` / `Shift+Tab` indent.

## rNest LFR model (default robot)

Built from our own KiCad boards by `tools/pcb_to_robot.py`. It reads only geometry and wiring; no firmware is used.

| Part | From |
|---|---|
| Sensor board outline + 16 × TCRT5000 positions | `tcrt5000_16/v1.3` |
| Carrier outline, Black Pill / OLED / TB6612 placement, pin wiring | `carrier_blackpill/v2.9` |
| Wheels 43 mm, track 115 mm, JGA25-370 ~1.53 m/s | `drive_25ga/v1` (robot preview) |

**Wiring:** mux S0–S3 = `PB12…PB15`, SIG = `PA4` (use `analogReadResolution(12)`: white ≈ 330, black ≈ 3600). Left motor AIN1/AIN2 = `PA6`/`PA7`, right motor BIN1/BIN2 = `PB0`/`PB1` (PWMA/PWMB/STBY tied high). Sensor S*n* = mux channel *n*, S0 is far left.

**Robot panel:**
- **Sensor channels:** toggle S0–S15, or use the All / Front 8 / Centre 12 presets. An off channel reads 0.
- **Wheels:** axle distance from the PCB rear edge (default 10 mm, wheels at the back), track width, wheel diameter.
- **Robot picture:** upload a top-view image (front pointing up) and set its length and position in mm. Remove it to go back to the PCB drawing.

After changing the PCBs, regenerate the model:
```powershell
python -I tools/pcb_to_robot.py
```

The example **rNest LFR · basic PID** is written for this hardware.

## Custom robot (design your own)

Choose **Robot > Model > Custom robot**. Every size, shape and position can be changed:

| Group | Options |
|---|---|
| Body | Shape: rectangle, rounded, delta/arrow, round, or a copied PCB outline. Length, width, front edge position. |
| Sensors | 1–16 sensors. Layout: straight line, arc (radius), V/chevron (sweep angle) or custom. Spacing, distance ahead of the wheels, noise. |
| Sensor board | Strip through the sensors (width) or none. |
| Wheels | Track width, wheel diameter, caster position. |
| Wiring | Sensors direct on A0–A7 (up to 8) or a 16-ch mux (S0–S3 + SIG pins). Motor driver pins ENA/IN1/IN2/ENB/IN3/IN4. |

- **Edit robot** opens the designer: the robot drawn front-up on a 10 mm grid. Drag any sensor to place it, with **Mirror L/R** to keep it symmetric. Hold **Shift** to snap to 5 mm. The wheel zooms and dragging empty space pans.
- **Copy rNest** starts from our PCB robot (outline, 16 sensors, mux wiring) so you can move things around.
- **Export / Import** saves a design as `.json`.
- All positions are measured from the wheel axle: `f` = mm forward, `l` = mm to the right.

## Your robot's virtual hardware (Custom robot defaults)

| Part | Model |
|---|---|
| Line sensors | `S0…S7` on `A0…A7`, left to right. `analogRead`: black ≈ 900, white ≈ 80 (0–1023, with noise). `digitalRead`: black = `HIGH` (threshold 512). |
| Motor driver | L298N: `ENA` = left PWM, `IN1/IN2` = left direction, `ENB` = right PWM, `IN3/IN4` = right direction. Default pins 5, 7, 8, 6, 9, 10 (editable). Leave ENA/ENB empty for a jumpered driver. Writing PWM straight to IN pins (DRV8833 style) also works. |
| Motors | PWM → wheel speed with deadband, first-order response (motor lag), and per-side balance % to simulate mismatched motors. |
| Timing | 1 physics step = 1 ms. `loop()` repeats every 1 ms plus whatever `delay()` you add. `millis()` / `micros()` are robot time. |

## Supported Arduino code

The sketch is translated to JavaScript in the browser. Supported:

- `#define` constants and simple macros, `const`, `enum`
- `int / long / float / double / bool / byte / unsigned long / uint8_t …`, arrays `int a[5] = {…}`
- functions with parameters, prototypes, `static` locals
- `if / else / for / while / do-while / switch`, busy-wait loops such as `while (analogRead(A2) < 500);`
- `(int)` / `int()` casts truncate; other casts are ignored
- `pinMode`, `digitalRead/Write`, `analogRead/Write`, `delay`, `delayMicroseconds`, `millis`, `micros`, `Serial.print/println` (`Serial.println(x, 3)` works), `constrain`, `map`, `abs`, `min`, `max`, `random`, math functions

Not supported: classes/structs, pointers, `String` methods beyond basic use, libraries (`#include` lines are ignored), and integer division (`7/2` gives `3.5`; use `(int)(7/2)` if it matters).

## JavaScript mode

```js
readSensors()      // array 0..1000 per sensor (black = 1000)
motor(left, right) // -255..255
print(...values)   // console
SENSOR_COUNT
```

The Arduino functions are available in JS mode too.

## Fields

21 tracks in two groups, all with 20 mm tape.

| PID tracks (smooth curves) | Logic tracks (corners and special cases) |
|---|---|
| Oval · Grand loop · Big circle · Sprint · Serpentine · Infinity · Bean · Race circuit · Hairpins | Left turns 90° · Right turns 90° · Mixed 90° · Acute right · Acute left · Acute loop · Zigzag · Crossroad · Gaps · Inverted zone · Inverted (all) · Inverted 90° |

- **Basic PID** (`rNest LFR · basic PID`) finishes every PID track plus the 90°, Crossroad and Gaps tracks.
- **rNest LFR · turns + inverted** finishes all 21. It remembers which wing saw a branch to handle acute corners, drives straight through gaps, and flips the readings on black zones.
- Open courses have their finish gate 300 mm before the line ends.
- **Edit** opens the field editor (Pen, Line, Erase, Start, Finish). Editing a preset first copies it into your **Custom** field. **Export / Import** shares fields as `.json`.
- Tracks are built in `js/fields.js` with a turtle path (`['S', mm]` straight, `['L'|'R', degrees, radius]` turn, radius 0 = sharp corner). Inverted zones are rectangles; gaps are a dash pattern.

## Files

```
index.html               app shell
css/style.css            styling (solid colours, no gradients)
js/sim.js                physics, sensors, virtual Arduino board
js/transpile.js          Arduino C++ → JS → time-sliced generators
js/editor.js             code editor
js/fields.js             preset fields
js/examples.js           example sketches
js/app.js                UI
assets/                  rNest logo and icons
RESEARCH.md              research on other simulators
```

## Later: Android app / .exe

- **Android:** host the folder (GitHub Pages, Netlify, etc.). Chrome then offers "Install app", because `manifest.webmanifest` is already included. To ship an APK, wrap the folder with Capacitor.
- **Windows .exe:** wrap the same folder with Electron or Tauri.
