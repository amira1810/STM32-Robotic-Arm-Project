\# Linking Guide: Hand Gestures to the STM32



How the hand gesture script (`hand-gestures-system/hand\_gestures.py`) talks to the

STM32 Black Pill (`projet.ino`), and what the firmware must do with the commands.



> \*\*Status:\*\* `projet.ino` does not read serial commands yet. Section 4 is the

> specification for the firmware change; section 5 is a suggested implementation.



\---



\## 1. Overview



```

Webcam -> hand\_gestures.py (PC) --serial, text lines--> STM32 -> servos

&#x20;                                                         ^

&#x20;                                        buttons (always have priority)

```



\- The PC script only \*\*sends\*\* short text commands, one per line.

\- The STM32 turns each command into a servo target, the same way a button does.

\- The 3 buttons keep working exactly as before and \*\*always win\*\* over gestures.



\---



\## 2. Connection



The script uses the same serial link you already use to upload code and read

`Serial.println` messages, at \*\*115200 baud\*\* (`Serial.begin(115200)` in the .ino).



Depending on the Arduino core settings of the Black Pill, `Serial` is either:



\- \*\*USB CDC\*\*: the board's USB-C port appears as a COM port on the PC. Nothing else needed.

\- \*\*Hardware UART\*\* (usually PA9 TX / PA10 RX): you need a USB-to-serial adapter

&#x20; (TX to RX, RX to TX, common GND).



Check \*Tools > USB support\* and \*U(S)ART support\* in the Arduino IDE board settings

to see which one you have.



\### Finding the serial port



| System  | How to find it                                                              |

|---------|-----------------------------------------------------------------------------|

| Windows | Device Manager > \*Ports (COM \& LPT)\*, for example `COM5`                    |

| Linux   | `ls /dev/ttyACM\* /dev/ttyUSB\*`, for example `/dev/ttyACM0`                  |

| macOS   | `ls /dev/tty.usb\*`                                                          |

| Any     | Arduino IDE > \*Tools > Port\* shows the port the board is on                 |



> \*\*Only one program can use the port at a time.\*\* Close the Arduino Serial Monitor

> before running the Python script, and close the script before uploading new code.



\---



\## 3. Running



```

cd hand-gestures-system

pip install -r requirements.txt

python hand\_gestures.py --port COM5 --show

```



Replace `COM5` with your port. Each time the gesture changes (and stays stable for a

few frames), the script sends one line, for example `ARM\_UP` followed by a newline.

On exit it sends `STOP`.



\*\*Quick test without the camera:\*\* open the Arduino Serial Monitor at 115200 baud,

set line ending to \*Newline\*, type a command such as `ARM\_UP` and press Enter.



\---



\## 4. Specification for the firmware



\### 4.1 Message format



\- Plain ASCII text, one command per line, ending with `\\n` (a `\\r` before it may

&#x20; be present and must be ignored).

\- Commands are uppercase, exactly as in the table below.

\- Unknown commands must be ignored (never move anything).



\### 4.2 Commands



Each axis already has two positions in the code (`angle1` and `angle2`, the toggle

targets of its button). The commands map to those same positions:



| Command      | Axis     | Target                         | Value (current code)   |

|--------------|----------|--------------------------------|------------------------|

| `BASE\_RIGHT` | `base`   | `angle1` = `baseDroite`        | 30                     |

| `BASE\_LEFT`  | `base`   | `angle2` = `baseGauche`        | 150                    |

| `ARM\_UP`     | `epaule` | `angle1` = `epauleHaute`       | 90                     |

| `ARM\_DOWN`   | `epaule` | `angle2` = `epauleBasse`       | 50                     |

| `GRIP\_OPEN`  | `pince`  | `angle1` = `pinceOuverte`      | 100                    |

| `GRIP\_CLOSE` | `pince`  | `angle2` = `pinceFermee`       | 20                     |

| `STOP`       | all      | stop gesture-driven movement   | `cible = angle`        |



`STOP` is sent when no hand is visible and when the script quits. It should halt any

movement that was started by a gesture, and must not interfere with a movement started

by a button.



\### 4.3 Button priority rule



The buttons have priority over gestures. The firmware must guarantee:



1\. \*\*A button press is never blocked.\*\* It always sets the target of its axis, even

&#x20;  while a gesture movement is in progress (it simply replaces the target).

2\. \*\*Gesture commands are ignored while a button is in control.\*\* A gesture is

&#x20;  ignored if a button was pressed less than `LOCKOUT\_GESTE\_MS` ago

&#x20;  (suggested: 2000 ms), or while an axis is still moving because of a button press.

3\. After the lockout, gestures work again with no action needed from the user.



Suggested constant: `const unsigned long LOCKOUT\_GESTE\_MS = 2000;`



\### 4.4 Keeping buttons and gestures in sync



Each button toggles using the flag `prochain1`. After a gesture moves an axis, that

flag must be updated, or the next button press may "move" the axis to where it

already is:



\- Gesture sends the axis to `angle1`: set `prochain1 = false` (the button goes to `angle2` next).

\- Gesture sends the axis to `angle2`: set `prochain1 = true` (the button goes to `angle1` next).



Also make sure the servo is attached before writing, as the button code does

(`if (!servo.attached()) { servo.attach(pinServo); servo.write(angle); }`).



\### 4.5 Other requirements



\- Reading serial must be \*\*non-blocking\*\* (the project is built on `millis()`; no `delay()`).

\- Use a small fixed buffer (about 24 characters) and discard a line that is too long.

\- The existing `Serial.println` debug output (distance, container count) can stay.

&#x20; The script only writes to the port, it does not read these messages.



\---



\## 5. Suggested implementation (for the teammate)



Adapt as needed. This is a sketch, not tested on the hardware.



\*\*In the `Axe` struct\*\*, add a timestamp for the last button press and two helpers:



```cpp

unsigned long dernierAppuiBouton = 0;



// Called from mettreAJour() when a button press is confirmed (etatStable == LOW)

// -> add:  dernierAppuiBouton = maintenant;



// Gesture: go to position 1 (true) or position 2 (false)

void allerA(bool position1) {

&#x20;   cible = position1 ? angle1 : angle2;

&#x20;   prochain1 = !position1;          // keep the button toggle in sync

&#x20;   if (!servo.attached()) {

&#x20;       servo.attach(pinServo);

&#x20;       servo.write(angle);

&#x20;   }

}

```



\*\*Global helpers:\*\*



```cpp

const unsigned long LOCKOUT\_GESTE\_MS = 2000;



bool boutonsPrioritaires(unsigned long maintenant) {

&#x20;   return (maintenant - base.dernierAppuiBouton   < LOCKOUT\_GESTE\_MS) ||

&#x20;          (maintenant - epaule.dernierAppuiBouton < LOCKOUT\_GESTE\_MS) ||

&#x20;          (maintenant - pince.dernierAppuiBouton  < LOCKOUT\_GESTE\_MS);

}



void traiterCommande(const char \*cmd, unsigned long maintenant) {

&#x20;   if (boutonsPrioritaires(maintenant)) return;      // buttons win



&#x20;   if      (strcmp(cmd, "BASE\_RIGHT") == 0) base.allerA(true);

&#x20;   else if (strcmp(cmd, "BASE\_LEFT")  == 0) base.allerA(false);

&#x20;   else if (strcmp(cmd, "ARM\_UP")     == 0) epaule.allerA(true);

&#x20;   else if (strcmp(cmd, "ARM\_DOWN")   == 0) epaule.allerA(false);

&#x20;   else if (strcmp(cmd, "GRIP\_OPEN")  == 0) pince.allerA(true);

&#x20;   else if (strcmp(cmd, "GRIP\_CLOSE") == 0) pince.allerA(false);

&#x20;   else if (strcmp(cmd, "STOP")       == 0) {

&#x20;       base.cible = base.angle;

&#x20;       epaule.cible = epaule.angle;

&#x20;       pince.cible = pince.angle;

&#x20;   }

&#x20;   // anything else: ignored

}



void lireSerie(unsigned long maintenant) {

&#x20;   static char tampon\[24];

&#x20;   static uint8\_t n = 0;



&#x20;   while (Serial.available() > 0) {

&#x20;       char c = Serial.read();

&#x20;       if (c == '\\r') continue;

&#x20;       if (c == '\\n') {

&#x20;           tampon\[n] = '\\0';

&#x20;           if (n > 0) traiterCommande(tampon, maintenant);

&#x20;           n = 0;

&#x20;       } else if (n < sizeof(tampon) - 1) {

&#x20;           tampon\[n++] = c;

&#x20;       } else {

&#x20;           n = 0;                    // line too long: discard

&#x20;       }

&#x20;   }

}

```



\*\*In `loop()`\*\*, call `lireSerie(maintenant);` near the top, before the servo updates.



A note on the `STOP` case: it also halts a movement started by a button. If you want

`STOP` to only affect gesture movements, track which source started the movement.



\---



\## 6. Test checklist



\- \[ ] Serial Monitor (Newline, 115200): each of the 6 commands moves the right axis to the right position.

\- \[ ] Unknown text (`HELLO`) does nothing.

\- \[ ] Press a button, then send a gesture command within 2 s: the gesture is ignored.

\- \[ ] Press a button during a gesture movement: the button takes over.

\- \[ ] Gesture sends the shoulder up, then press its button: the shoulder goes \*\*down\*\* (sync works).

\- \[ ] Run the Python script with `--port`: gestures move the arm; hiding the hand sends `STOP`.

\- \[ ] Distance reading, container counting, buzzer and LCD still work while gestures are active.



\---



\## 7. Troubleshooting



| Problem                                    | Likely cause / fix                                                        |

|--------------------------------------------|---------------------------------------------------------------------------|

| `Cannot open serial port`                  | Wrong port name, or the Serial Monitor / IDE is still using it            |

| Script runs but the arm does nothing       | Firmware does not read serial yet, or baud rate is not 115200             |

| Commands work in Serial Monitor, not script| Line ending: the script sends `\\n`; check the firmware handles it         |

| Arm jerks or resets when a servo moves     | Servo power: use a separate 5 V supply with a common GND                  |

| Gestures ignored right after a button press| Normal: the button lockout is active (see 4.3)                            |

