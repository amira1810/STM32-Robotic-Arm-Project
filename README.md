# STM32 Robotic Arm Project

A 3-axis robotic arm (base, shoulder, gripper) controlled by an STM32F411 Black Pill.
It loads shipping containers onto a model ship, like a semi-automatic crane in a port terminal.
It can be moved with **push buttons**, with **hand gestures** seen by a webcam, or by an
**automatic cycle**, and it counts containers with an ultrasonic sensor.
A **web platform** with a live 3D view shows what the arm is doing.

- Buttons always have priority over the PC (hand gestures and web platform).
- Containers are detected with an HC-SR04 sensor, counted up to a limit, and shown on an LCD with a buzzer.
- The board and the PC talk over USB serial in both directions: commands to the board, events back to the PC.

![Web platform](plateforme/docs/apercu.png)

## Repository content

| Path                                   | Content                                              |
|----------------------------------------|------------------------------------------------------|
| `projet.ino`                           | STM32 firmware (Arduino framework, non-blocking), with the serial link to the PC |
| `hand-gestures-system/`                | Python hand gesture script (webcam to commands)      |
| `hand-gestures-system/README.md`       | How to install and run the gesture script on its own |
| `hand-gestures-system/test_camera.py`  | Quick test that the webcam opens                     |
| `plateforme/backend/`                  | Python server: serial link, camera + gestures, simulation, WebSocket |
| `plateforme/web/`                      | Next.js website: 3D view, control modes, live log, serial monitor |
| `plateforme/README.md`                 | Detailed guide of the web platform (French)          |
| `lancer_plateforme.bat`                | Windows: installs and starts the platform in one double-click |
| `LINKING_GUIDE.md`                     | How to connect the gesture script to the STM32       |

## Guides

- Running the web platform: [plateforme/README.md](plateforme/README.md)
- Running the gesture script alone: [hand-gestures-system/README.md](hand-gestures-system/README.md)
- Linking gestures with the STM32 code: [LINKING_GUIDE.md](LINKING_GUIDE.md)

## Hardware

- STM32F411 Black Pill
- 3 servo motors: base, shoulder, gripper
- 3 push buttons (one per axis)
- HC-SR04 ultrasonic distance sensor
- Buzzer
- 16x2 LCD with I2C backpack (address `0x27`)
- On-board LED (PC13)
- External 5 V power supply for the servos, with a common GND
- PC webcam (for hand gestures)

## Pins

Taken from `projet.ino`.

| Function            | Pin   | Notes                                    |
|---------------------|-------|------------------------------------------|
| Base servo          | PA2   |                                          |
| Shoulder servo      | PA3   |                                          |
| Gripper servo       | PA1   |                                          |
| Base button         | PB12  | `INPUT_PULLUP`, other side to GND        |
| Shoulder button     | PB13  | `INPUT_PULLUP`, other side to GND        |
| Gripper button      | PB14  | `INPUT_PULLUP`, other side to GND        |
| HC-SR04 TRIG        | PB0   |                                          |
| HC-SR04 ECHO        | PB1   | Echo is a 5 V signal, check pin tolerance or use a divider |
| Buzzer              | PB8   | Driven HIGH to sound                     |
| LCD I2C SDA         | PB7   |                                          |
| LCD I2C SCL         | PB6   |                                          |
| Status LED          | PC13  | Active LOW (on while an axis moves)      |
| Serial              | USB   | 115200 baud (Arduino IDE: *Tools > USB support > CDC*) |

## How the buttons work

There are 3 buttons, one per axis. Each button **toggles** its axis between two positions:

| Axis     | Position 1 (first press)  | Position 2 (next press)   |
|----------|---------------------------|---------------------------|
| Base     | Right, 30 degrees         | Left, 150 degrees         |
| Shoulder | Up, 90 degrees            | Down, 50 degrees          |
| Gripper  | Open, 100 degrees         | Closed, 20 degrees        |

Details:

- Buttons are debounced (30 ms).
- Servos move **gradually**, one degree at a time (25 ms per degree for base and shoulder, 10 ms for the gripper), without blocking the program.
- Pressing a button during a movement changes the target immediately.
- Each servo is attached to its pin on its first movement (button or PC command), and starts from the middle of its range.
- The on-board LED is on while any axis is moving.
- Each press is reported to the PC (`@BTN`), so the web platform shows it and the 3D arm follows.

## Hand gestures

The webcam image goes to MediaPipe (21 points per hand). The number of extended fingers is mapped to the same positions:

| Gesture       | Command      | Action          |
|---------------|--------------|-----------------|
| Fist          | `GRIP_CLOSE` | Gripper closed  |
| 1 finger      | `ARM_UP`     | Shoulder up     |
| 2 fingers     | `ARM_DOWN`   | Shoulder down   |
| 3 fingers     | `BASE_LEFT`  | Base left       |
| 4 fingers     | `BASE_RIGHT` | Base right      |
| Open hand     | `GRIP_OPEN`  | Gripper open    |
| No hand       | `STOP`       | Standalone script only: stop gesture movement |

- A gesture must stay stable for a few frames before it is sent, so one bad frame never triggers anything.
- On Windows the camera is opened with DirectShow first (MSMF could freeze).
- In the web platform, the arm finishes its movement even if the hand leaves the image.
- Buttons have priority: gesture commands are ignored for 2 s after a button press. See the [linking guide](LINKING_GUIDE.md).

## Container counting

An HC-SR04 sensor measures the distance every 70 ms.

- A container is detected when the distance is between **10 cm and 20 cm** for **3 consecutive measurements**.
- Each detected container adds 1 to the counter, once. The sensor must see no object (3 measurements) before the next one can be counted.
- The limit is set by `LIMITE_CONTENEURS` at the top of `projet.ino` (currently **5**). When it is reached, counting stops and the display shows `DONE`.
- Every measurement is printed on the serial port (`Distance: 14.2 cm` or `Distance: NO ECHO`), with the counting events.

## Buzzer

- A short beep (180 ms) confirms each counted container, including the last one.
- While an object is in the detection zone and the limit has not been reached, the buzzer stays on.
- The LCD shows the buzzer state (`ON` / `OFF`).

## LCD

| Line | Example         | Meaning                                  |
|------|-----------------|------------------------------------------|
| 1    | `C:3/5 RUN`     | Containers counted / limit, `DONE` at the limit |
| 2    | `D:14.2cm B:OFF`| Current distance and buzzer state (`D:--.-cm` if no echo) |

The display refreshes every 150 ms, and immediately when a container is counted.
The distance is formatted with integers, because `snprintf("%f")` prints nothing on the STM32 core.

## Serial protocol (PC ↔ STM32)

115200 baud, one message per line. The original messages (`Distance: ...`, `CONTAINER DETECTED: ...`) are kept, and the board adds lines starting with `@` for the platform.

**PC to STM32 (commands)**

| Command                    | Action                                           |
|----------------------------|--------------------------------------------------|
| `BASE_RIGHT` / `BASE_LEFT` | Base to 30 / 150 degrees                         |
| `ARM_UP` / `ARM_DOWN`      | Shoulder to 90 / 50 degrees                      |
| `GRIP_OPEN` / `GRIP_CLOSE` | Gripper to 100 / 20 degrees                      |
| `STOP`                     | Stop the movements started by the PC             |
| `ESTOP` / `RESUME`         | Emergency stop (buttons and PC blocked) / resume |
| `RESET`                    | Reset the container counter to 0                 |
| `STATUS` / `PING`          | Send the full state / answer `@PONG`             |

**STM32 to PC (events)**

| Message                                   | Meaning                                      |
|-------------------------------------------|----------------------------------------------|
| `Distance: <cm> cm` / `Distance: NO ECHO` | Every measurement (70 ms)                    |
| `@READY <limit>`                          | Board started                                |
| `@BTN <AXIS> <target>`                    | Button pressed (`AXIS` = `BASE`, `EPAULE`, `PINCE`) |
| `@MOVE <AXIS> <from> <to> <BTN\|PC>`      | Movement started                             |
| `@DONE <AXIS> <angle>`                    | Movement finished                            |
| `@POS <base> <shoulder> <gripper>`        | Current angles, 10 times per second while moving |
| `@CONT <n> <limit>` / `@CLEAR` / `@FULL`  | Container n detected / zone free again / limit reached |
| `@ACK` / `@LOCK` / `@ERR <cmd>`           | Command done / refused (button priority or emergency stop) / unknown |
| `@ESTOP` `@RESUME` `@RESET` `@PONG` `@STATE ...` | Answers to the commands above         |

Quick test without the platform: Arduino Serial Monitor at 115200 baud, line ending *Newline*, type `PING` (answer `@PONG`), then `ARM_DOWN`.

## Web platform

A supervision interface for the operator, with no terminal to show during the presentation.

```
Browser (http://localhost:8000)            Python server (plateforme/backend)            STM32 board
  Next.js site + 3D  <── WebSocket ──>  FastAPI: state, live log, auto cycle  <── USB serial ──>  projet.ino
  Camera image       <── MJPEG ──────   Camera + MediaPipe (hand_gestures.py)
                                        or simulated STM32 (Simulation mode)
```

- **3D view** (react-three-fiber) of the white arm, the dock with the conveyor and the ultrasonic sensor, the container stack and the ship. The 3D arm follows the real angles sent by the board.
- **Three control modes**:
  - **Buttons**: physical buttons of the board, plus on-screen commands.
  - **Camera**: the webcam opens inside the page, showing the finger count and the command sent.
  - **Auto**: each detected container is picked up and placed on the ship in 10 steps.
- **Live log** (French), for example: "Bouton épaule appuyé : le bras descend", "Conteneur n°1 est arrivé devant le capteur", "Transport du conteneur n°1 vers le navire en cours", "Conteneur n°1 déposé sur le navire".
- **Serial monitor** inside the page: everything the board sends, with an optional field to type a command.
- **Indicators**: containers detected and loaded, distance with the 10 to 20 cm zone, buzzer, motors, emergency stop.
- **Emergency stop** button, counter reset, sound when a container arrives.
- **Simulation mode**: a virtual STM32 that speaks the same protocol, to demo without the board.

Built with Python (FastAPI, Uvicorn, pyserial, OpenCV, MediaPipe) and Next.js 16, React 19, Three.js.

## Getting started

1. Wire the hardware following the pin table.
2. Open `projet.ino` in the Arduino IDE with STM32 support installed, and install the `Servo`, `Wire` and `LiquidCrystal_I2C` libraries.
3. Select the Black Pill F411 board and *USB support: CDC (generic Serial)*, then upload.
4. Open the Serial Monitor at 115200 baud to see the distance and counting messages. Close it before starting the platform (only one program can use the port).
5. Install **Python 3.10 to 3.12** (tick *Add python.exe to PATH*) and **Node.js LTS**.
6. Start the platform from the project folder:

   ```powershell
   .\lancer_plateforme.bat --port COM4    # with the board (use your COM port)
   .\lancer_plateforme.bat --sim          # without the board
   .\lancer_plateforme.bat                # then choose the port in the page
   ```

   The first run installs everything (5 to 10 minutes). The browser then opens **http://localhost:8000**. The server window stays minimized in the taskbar: closing it stops the platform.

## Settings you can change

| Setting                                    | Where            | Default |
|--------------------------------------------|------------------|---------|
| Container limit                            | `LIMITE_CONTENEURS` in `projet.ino` | 5 |
| Servo end angles                           | `baseDroite`, `baseGauche`, `epauleHaute`, `epauleBasse`, `pinceOuverte`, `pinceFermee` | see above |
| Detection zone                             | `distanceMin`, `distanceMax` | 10 to 20 cm |
| Servo speed                                | last argument of `configurer(...)` | 25 / 25 / 10 ms |
| LCD address                                | `LiquidCrystal_I2C lcd(0x27, 16, 2)` | `0x27` |
| PC lockout after a button press            | `LOCKOUT_PC_MS` in `projet.ino` | 2000 ms |
| Containers side / ship side (3D and auto cycle) | `COTE_CONTENEURS`, `COTE_NAVIRE` in `plateforme/backend/config.py` | right / left |

If you change an angle or the limit in `projet.ino`, change it in `plateforme/backend/config.py` too.

## Troubleshooting

| Problem | Solution |
|---|---|
| "Impossible d'ouvrir COMx" | Wrong port, or the Arduino Serial Monitor is still open. Check *Device Manager > Ports*. |
| The page stays on "Connexion au serveur..." | The Python server is not running: use `lancer_plateforme.bat`, not `npm run dev` alone. |
| PC commands are "ignored" | Normal for 2 s after a button press, or during an emergency stop. |
| `Distance: NO ECHO` all the time | Nothing in front of the sensor, or check TRIG / ECHO / 5 V / GND. |
| The camera does not open | Close Teams / Zoom / Camera, or choose "Caméra 1" in the camera panel. |
| `@MOVE` arrives but the arm does not move | Check the servo power supply and the common GND. |

## Project summary

1. **Goal**: load containers onto a ship automatically, with control that is safe and easy for an operator to follow.
2. **Embedded**: STM32F411, non-blocking program, 3 servos, HC-SR04 with a 3-measurement filter, buzzer, I2C LCD, debounced buttons.
3. **Communication**: text protocol over USB serial in both directions, button priority, emergency stop.
4. **Vision**: MediaPipe finger counting with a stabilizer against false commands.
5. **Supervision**: real-time 3D web platform, live log, serial monitor, automatic and simulation modes.

## Team

- Benmesbah Amira
- Lazib Malak
- Mansour Imene
- Zegaoui Yasmine
