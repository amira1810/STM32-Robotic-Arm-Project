\# Hand Gestures System



Reads hand gestures from a webcam (MediaPipe hand tracking) and turns them into

text commands for the robotic arm. This guide covers running the script \*\*on its own\*\*.

For connecting it to the STM32, see the separate linking guide.



\## How it works



1\. The webcam image goes to MediaPipe, which finds 21 points on the hand.

2\. The script counts how many fingers are extended.

3\. The finger count is mapped to a command (see the table below).

4\. A command is only sent when it \*\*changes\*\* and after the gesture has been

&#x20;  stable for a few frames, so one bad frame never triggers anything.



\## Gestures and commands



The arm has 3 axes. Each one moves between two end positions, so each position has its own command.



| Gesture        | Command      | Arm action (angles in the .ino)  |

|----------------|--------------|----------------------------------|

| Fist (0)       | `GRIP\_CLOSE` | Gripper closed (`pinceFermee`)   |

| 1 finger       | `ARM\_UP`     | Shoulder high (`epauleHaute`)    |

| 2 fingers      | `ARM\_DOWN`   | Shoulder low (`epauleBasse`)     |

| 3 fingers      | `BASE\_LEFT`  | Base left (`baseGauche`)         |

| 4 fingers      | `BASE\_RIGHT` | Base right (`baseDroite`)        |

| Open hand (5)  | `GRIP\_OPEN`  | Gripper open (`pinceOuverte`)    |

| No hand        | `STOP`       | Arm stays where it is            |



To change a mapping, edit the `COMMANDS` dictionary at the top of `hand\_gestures.py`.



\## Requirements



\- Python 3.9 or newer

\- A webcam



\## Installation



From this folder:



```

pip install -r requirements.txt

```



Optional but recommended: use a virtual environment first.



```

python -m venv .venv

.venv\\Scripts\\activate        # Windows

source .venv/bin/activate     # Linux / macOS

pip install -r requirements.txt

```



The first run downloads the Google hand model (about 8 MB) next to the script

(`hand\_landmarker.task`). This needs an internet connection once. If the download

fails, the script prints the link so you can save the file manually.



\## Running the script alone (no arm needed)



```

python hand\_gestures.py --show

```



A camera window opens with the hand drawn on it and the current command displayed.

Commands are also printed in the console, for example:



```

\[17:42:10] 1 finger  (index)        ->  ARM\_UP

```



Press `q` in the camera window, or `Ctrl+C` in the console, to stop.



\### Options



| Option         | Effect                                                              |

|----------------|---------------------------------------------------------------------|

| `--show`       | Show the camera window with the hand skeleton and current command   |

| `--debug`      | Print the measured finger ratios every frame (for tuning)           |

| `--camera 1`   | Use another camera (default is 0)                                   |

| `--no-thumb`   | Ignore the thumb (counts 0-4 only)                                  |

| `--port COM5`  | Also send commands to the STM32 over serial (see the linking guide) |



Without `--port`, nothing is sent anywhere: the script only prints to the console.



\## Tuning



If fingers are miscounted, run with `--debug` and look at the ratios:



```

python hand\_gestures.py --show --debug

```



Then adjust at the top of `hand\_gestures.py`:



| Setting         | Default | Meaning                                                              |

|-----------------|---------|----------------------------------------------------------------------|

| `FINGER\_MARGIN` | 1.05    | Fingertip must be this much farther from the wrist than its middle joint |

| `THUMB\_RATIO`   | 1.20    | Thumb tip must be this much farther from the pinky base than the thumb base |

| `STABLE\_FRAMES` | 5       | Frames a gesture must be seen in a row before it counts              |

| `LOST\_FRAMES`   | 8      | Frames without a hand before `STOP` is sent                          |



Tips: if the thumb causes wrong counts, use `--no-thumb` (then only 0-4 fingers

are available, so open hand / `GRIP\_OPEN` cannot be triggered).



\## Troubleshooting



\- \*\*"Cannot open camera 0"\*\*: try `--camera 1`, and close any other app using the camera.

\- \*\*Wrong finger count\*\*: use good lighting, keep the palm facing the camera, and tune with `--debug`.

\- \*\*Commands change too slowly or too fast\*\*: lower or raise `STABLE\_FRAMES`.

\- \*\*Model download fails\*\*: download `hand\_landmarker.task` manually from the link shown

&#x20; in the error message and place it next to `hand\_gestures.py`.

\- \*\*`ModuleNotFoundError`\*\*: run `pip install -r requirements.txt` again, in the same

&#x20; Python environment you use to run the script.



\## Files



| File               | Purpose                                              |

|--------------------|------------------------------------------------------|

| `hand\_gestures.py` | The script                                           |

| `requirements.txt` | Python dependencies                                  |

| `.gitignore`       | Keeps the downloaded model and cache files out of git |

