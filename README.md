# \# STM32 Robotic Arm Project

# 

# A 3-axis robotic arm (base, shoulder, gripper) controlled by an STM32F411 Black Pill.

# It can be moved with \*\*push buttons\*\* or with \*\*hand gestures\*\* seen by a webcam,

# and it counts containers with an ultrasonic sensor.

# 

# \- Buttons always have priority over hand gestures.

# \- Containers are detected with an HC-SR04 sensor, counted up to a limit, and shown on an LCD with a buzzer.

# 

# \## Repository content

# 

# | Path                                   | Content                                              |

# |----------------------------------------|------------------------------------------------------|

# | `projet.ino`                           | STM32 firmware (Arduino framework, non-blocking)     |

# | `hand-gestures-system/`                | Python hand gesture script (webcam to commands)      |

# | `hand-gestures-system/README.md`       | How to install and run the gesture script on its own |

# | `LINKING\_GUIDE.md`                     | How to connect the gesture script to the STM32       |

# 

# \## Guides

# 

# \- Running the gesture script alone: \[hand-gestures-system/README.md](hand-gestures-system/README.md)

# \- Linking gestures with the STM32 code: \[LINKING\_GUIDE.md](LINKING\_GUIDE.md)

# 

# \## Hardware

# 

# \- STM32F411 Black Pill

# \- 3 servo motors: base, shoulder, gripper

# \- 3 push buttons (one per axis)

# \- HC-SR04 ultrasonic distance sensor

# \- Buzzer

# \- 16x2 LCD with I2C backpack (address `0x27`)

# \- On-board LED (PC13)

# \- External 5 V power supply for the servos, with a common GND

# 

# \## Pins

# 

# Taken from `projet.ino`.

# 

# | Function            | Pin   | Notes                                    |

# |---------------------|-------|------------------------------------------|

# | Base servo          | PA2   |                                          |

# | Shoulder servo      | PA3   |                                          |

# | Gripper servo       | PA1   |                                          |

# | Base button         | PB12  | `INPUT\_PULLUP`, other side to GND        |

# | Shoulder button     | PB13  | `INPUT\_PULLUP`, other side to GND        |

# | Gripper button      | PB14  | `INPUT\_PULLUP`, other side to GND        |

# | HC-SR04 TRIG        | PB0   |                                          |

# | HC-SR04 ECHO        | PB1   | Echo is a 5 V signal, check pin tolerance or use a divider |

# | Buzzer              | PB8   | Driven HIGH to sound                     |

# | LCD I2C SDA         | PB7   |                                          |

# | LCD I2C SCL         | PB6   |                                          |

# | Status LED          | PC13  | Active LOW (on while an axis moves)      |

# | Serial              | USB / UART | 115200 baud                         |

# 

# \## How the buttons work

# 

# There are 3 buttons, one per axis. Each button \*\*toggles\*\* its axis between two positions:

# 

# | Axis     | Position 1 (first press)  | Position 2 (next press)   |

# |----------|---------------------------|---------------------------|

# | Base     | Right, 30 degrees         | Left, 150 degrees         |

# | Shoulder | Up, 90 degrees            | Down, 50 degrees          |

# | Gripper  | Open, 100 degrees         | Closed, 20 degrees        |

# 

# Details:

# 

# \- Buttons are debounced (30 ms).

# \- Servos move \*\*gradually\*\*, one degree at a time (25 ms per degree for base and shoulder, 10 ms for the gripper), without blocking the program.

# \- Pressing a button during a movement changes the target immediately.

# \- Each servo is attached to its pin on the first press, and starts from the middle of its range.

# \- The on-board LED is on while any axis is moving.

# 

# \## Hand gestures

# 

# The webcam script maps the number of extended fingers to the same positions:

# 

# | Gesture       | Command      | Action          |

# |---------------|--------------|-----------------|

# | Fist          | `GRIP\_CLOSE` | Gripper closed  |

# | 1 finger      | `ARM\_UP`     | Shoulder up     |

# | 2 fingers     | `ARM\_DOWN`   | Shoulder down   |

# | 3 fingers     | `BASE\_LEFT`  | Base left       |

# | 4 fingers     | `BASE\_RIGHT` | Base right      |

# | Open hand     | `GRIP\_OPEN`  | Gripper open    |

# | No hand       | `STOP`       | Stop gesture movement |

# 

# Buttons have priority: gesture commands are ignored while a button is in control.

# See the \[linking guide](LINKING\_GUIDE.md) for the details.

# 

# \## Container counting

# 

# An HC-SR04 sensor measures the distance every 70 ms.

# 

# \- A container is detected when the distance is between \*\*10 cm and 20 cm\*\* for \*\*3 consecutive measurements\*\*.

# \- Each detected container adds 1 to the counter, once. The sensor must see no object (3 measurements) before the next one can be counted.

# \- The limit is set by `LIMITE\_CONTENEURS` at the top of `projet.ino` (currently \*\*5\*\*). When it is reached, counting stops and the display shows `DONE`.

# \- Measurements and counting events are printed on the serial port.

# 

# \## Buzzer

# 

# \- A short beep (180 ms) confirms each counted container, including the last one.

# \- While an object is in the detection zone and the limit has not been reached, the buzzer stays on.

# \- The LCD shows the buzzer state (`ON` / `OFF`).

# 

# \## LCD

# 

# | Line | Example         | Meaning                                  |

# |------|-----------------|------------------------------------------|

# | 1    | `C:3/5 RUN`     | Containers counted / limit, `DONE` at the limit |

# | 2    | `D:14.2cm B:OFF`| Current distance and buzzer state (`D:--.-cm` if no echo) |

# 

# The display refreshes every 150 ms, and immediately when a container is counted.

# 

# \## Getting started

# 

# 1\. Wire the hardware following the pin table.

# 2\. Open `projet.ino` in the Arduino IDE with STM32 support installed, and install the `Servo`, `Wire` and `LiquidCrystal\_I2C` libraries.

# 3\. Select the Black Pill F411 board, then upload.

# 4\. Open the Serial Monitor at 115200 baud to see the distance and counting messages.

# 5\. Optional: set up the gesture control with \[hand-gestures-system/README.md](hand-gestures-system/README.md), then link it using the \[linking guide](LINKING\_GUIDE.md).

# 

# \## Settings you can change

# 

# | Setting                                    | Where            | Default |

# |--------------------------------------------|------------------|---------|

# | Container limit                            | `LIMITE\_CONTENEURS` | 5    |

# | Servo end angles                           | `baseDroite`, `baseGauche`, `epauleHaute`, `epauleBasse`, `pinceOuverte`, `pinceFermee` | see above |

# | Detection zone                             | `distanceMin`, `distanceMax` | 10 to 20 cm |

# | Servo speed                                | last argument of `configurer(...)` | 25 / 25 / 10 ms |

# | LCD address                                | `LiquidCrystal\_I2C lcd(0x27, 16, 2)` | `0x27` |

# 

# \## Team

# 

# Add the names of the team members here.

