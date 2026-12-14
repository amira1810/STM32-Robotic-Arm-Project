import argparse
import math
import os
import sys
import time
import urllib.request

# ----------------------------------------------------------------------------
# SETTINGS 
# ----------------------------------------------------------------------------

# finger count -> command name (one command per end position of the 3 axes)
COMMANDS = {
    0: "GRIP_CLOSE",   # closed fist      -> gripper closed  (pinceFermee)
    1: "ARM_UP",       # 1 finger         -> shoulder high   (epauleHaute)
    2: "ARM_DOWN",     # 2 fingers        -> shoulder low    (epauleBasse)
    3: "BASE_LEFT",    # 3 fingers        -> base left       (baseGauche)
    4: "BASE_RIGHT",   # 4 fingers        -> base right      (baseDroite)
    5: "GRIP_OPEN",    # open hand        -> gripper open    (pinceOuverte)
}
NO_HAND_COMMAND = "STOP"   # sent when no hand is visible

SERIAL_BAUD = 115200       # must match Serial.begin(115200) in the .ino

STABLE_FRAMES = 5    # a gesture must be seen this many frames in a row to count
LOST_FRAMES = 8      # no hand for this many frames in a row -> STOP

# Detection thresholds (use --debug to see the real values and tune them)
FINGER_MARGIN = 1.05   # fingertip must be this much farther from the wrist than its middle joint
THUMB_RATIO = 1.20     # thumb tip must be this much farther from the pinky base than the thumb base

MODEL_URL = ("https://storage.googleapis.com/mediapipe-models/hand_landmarker/"
             "hand_landmarker/float16/1/hand_landmarker.task")
MODEL_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "hand_landmarker.task")

# ----------------------------------------------------------------------------
# FINGER COUNTING (pure Python, no camera needed - easy to test)
# ----------------------------------------------------------------------------
# MediaPipe gives 21 landmarks per hand:
#   0 wrist | 1-4 thumb | 5-8 index | 9-12 middle | 13-16 ring | 17-20 pinky
#   (for each finger: base joint, middle joint, upper joint, tip)

FINGERS = (("index", 6, 8), ("middle", 10, 12), ("ring", 14, 16), ("pinky", 18, 20))


def _dist(a, b):
    return math.hypot(a[0] - b[0], a[1] - b[1])


def extended_fingers(pts, use_thumb=True, finger_margin=FINGER_MARGIN, thumb_ratio=THUMB_RATIO):
    """
    pts: list of 21 (x, y) points in PIXELS.
    Returns (list_of_extended_finger_names, debug_dict).

    The test only compares distances, so it works whatever the hand's
    rotation is (pointing up, sideways, tilted...) and for left or right hands.
    """
    wrist = pts[0]
    names, dbg = [], {}

    # Thumb: extended if its tip is far from the pinky base, compared with the thumb base.
    if use_thumb:
        base = _dist(pts[2], pts[17])
        ratio = _dist(pts[4], pts[17]) / base if base > 0 else 0.0
        dbg["thumb"] = round(ratio, 2)
        if ratio > thumb_ratio:
            names.append("thumb")

    # Other fingers: extended if the tip is farther from the wrist than the middle joint.
    for name, pip, tip in FINGERS:
        d_pip = _dist(wrist, pts[pip])
        ratio = _dist(wrist, pts[tip]) / d_pip if d_pip > 0 else 0.0
        dbg[name] = round(ratio, 2)
        if ratio > finger_margin:
            names.append(name)

    return names, dbg


# ----------------------------------------------------------------------------
# STABILIZER: turns noisy per-frame counts into clean commands
# ----------------------------------------------------------------------------

class CommandStabilizer:
    """update(count) -> returns the new command only when it really changes, else None.
    count = number of fingers, or None when no hand is visible."""

    def __init__(self, stable_frames=STABLE_FRAMES, lost_frames=LOST_FRAMES):
        self.stable_frames = stable_frames
        self.lost_frames = lost_frames
        self.active = None       # confirmed gesture (None = no hand)
        self.candidate = None
        self.streak = 0

    def update(self, count):
        if count == self.candidate:
            self.streak += 1
        else:
            self.candidate, self.streak = count, 1
        needed = self.lost_frames if count is None else self.stable_frames
        if self.streak >= needed and self.candidate != self.active:
            self.active = self.candidate
            return self.active, self.command_for(self.active)
        return None

    @staticmethod
    def command_for(count):
        return NO_HAND_COMMAND if count is None else COMMANDS.get(count, "UNKNOWN")


# ----------------------------------------------------------------------------
# SERIAL LINK TO THE STM32 (optional)
# ----------------------------------------------------------------------------

def open_serial(port):
    """Open the serial port, or return None if --port was not given."""
    if not port:
        return None
    try:
        import serial  # pyserial
    except ImportError:
        sys.exit("pyserial is missing. Install it with:  pip install pyserial")
    try:
        ser = serial.Serial(port, SERIAL_BAUD, timeout=0)
    except Exception as exc:
        sys.exit(f"Cannot open serial port {port}: {exc}")
    time.sleep(1.5)  # let the board settle after the port opens
    return ser


def send_command(ser, command):
    if ser is None or command == "UNKNOWN":
        return
    try:
        ser.write((command + "\n").encode("ascii"))
    except Exception as exc:
        print(f"Serial write failed: {exc}")


# ----------------------------------------------------------------------------
# CAMERA + MEDIAPIPE
# ----------------------------------------------------------------------------

HAND_CONNECTIONS = [
    (0, 1), (1, 2), (2, 3), (3, 4), (0, 5), (5, 6), (6, 7), (7, 8),
    (5, 9), (9, 10), (10, 11), (11, 12), (9, 13), (13, 14), (14, 15),
    (15, 16), (13, 17), (17, 18), (18, 19), (19, 20), (0, 17),
]


def ensure_model():
    if os.path.exists(MODEL_PATH) and os.path.getsize(MODEL_PATH) > 1_000_000:
        return
    print("Downloading the hand model (one time, ~8 MB)...")
    try:
        urllib.request.urlretrieve(MODEL_URL, MODEL_PATH + ".part")
        os.replace(MODEL_PATH + ".part", MODEL_PATH)
    except Exception as exc:
        sys.exit(
            f"Could not download the model: {exc}\n"
            f"Download it manually from:\n  {MODEL_URL}\n"
            f"and save it as:\n  {MODEL_PATH}"
        )


CAMERA_TIMEOUT = 10  # seconds to wait for one camera backend before trying the next


def open_camera(index):
    """Open the webcam without hanging forever.
    On Windows, try DirectShow first (MSMF often blocks), then MSMF, then auto.
    Each attempt runs in a thread so a stuck driver cannot freeze the script."""
    import threading
    import cv2

    if sys.platform.startswith("win"):
        backends = [("DSHOW", cv2.CAP_DSHOW), ("MSMF", cv2.CAP_MSMF), ("AUTO", cv2.CAP_ANY)]
    else:
        backends = [("AUTO", cv2.CAP_ANY)]

    for name, backend in backends:
        print(f"Opening camera {index} with {name}...", flush=True)
        box = {}
        t = threading.Thread(target=lambda: box.update(cap=cv2.VideoCapture(index, backend)), daemon=True)
        t.start()
        t.join(CAMERA_TIMEOUT)
        if t.is_alive():
            print(f"  {name}: still blocked after {CAMERA_TIMEOUT} s, trying the next one.")
            continue
        cap = box["cap"]
        if cap.isOpened() and cap.read()[0]:
            print(f"  {name}: camera OK.")
            return cap
        print(f"  {name}: could not read an image.")
        cap.release()

    return None


def label_fingers(n, names):
    if n == 0:
        return "fist"
    return f"{n} finger{'s' if n > 1 else ''}  ({', '.join(names)})"


def main():
    ap = argparse.ArgumentParser(description="Hand gestures from the webcam -> robotic arm commands.")
    ap.add_argument("--camera", type=int, default=0, help="camera index (default 0)")
    ap.add_argument("--port", help="serial port of the STM32 (e.g. COM5 or /dev/ttyACM0); omit for console only")
    ap.add_argument("--show", action="store_true", help="show the camera window")
    ap.add_argument("--debug", action="store_true", help="print the measured ratios every frame")
    ap.add_argument("--no-thumb", action="store_true", help="ignore the thumb")
    args = ap.parse_args()

    # imported here so the counting logic above can be tested without these packages
    import cv2
    import mediapipe as mp
    from mediapipe.tasks import python as mp_python
    from mediapipe.tasks.python import vision

    print("Loading the hand model...", flush=True)
    ensure_model()
    options = vision.HandLandmarkerOptions(
        base_options=mp_python.BaseOptions(model_asset_path=MODEL_PATH),
        running_mode=vision.RunningMode.VIDEO,
        num_hands=1,
        min_hand_detection_confidence=0.6,
        min_hand_presence_confidence=0.6,
        min_tracking_confidence=0.5,
    )
    landmarker = vision.HandLandmarker.create_from_options(options)

    print("Hand model loaded.", flush=True)

    try:
        cap = open_camera(args.camera)
    except KeyboardInterrupt:
        cap = None
        print("\nStopped while opening the camera.")
    if cap is None:
        landmarker.close()
        sys.exit(f"Cannot open camera {args.camera}. Try --camera 1, close Teams/Zoom/Camera, "
                 "and check Windows Settings > Privacy > Camera.")

    ser = open_serial(args.port)

    stabilizer = CommandStabilizer()
    last_ts = 0
    print("Ready. Show your hand to the camera. Ctrl+C to stop.")
    print("Commands: " + ", ".join(f"{n} -> {c}" for n, c in COMMANDS.items()) + f", no hand -> {NO_HAND_COMMAND}")
    print("Serial: " + (f"sending to {args.port} at {SERIAL_BAUD} baud" if ser else "off (console only)"))

    try:
        while True:
            ok, frame = cap.read()
            if not ok:
                print("Camera frame not received, stopping.")
                break
            frame = cv2.flip(frame, 1)                 # mirror view: feels natural
            h, w = frame.shape[:2]
            rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)

            ts = int(time.monotonic() * 1000)          # must always increase
            ts = ts if ts > last_ts else last_ts + 1
            last_ts = ts
            result = landmarker.detect_for_video(image, ts)

            count, names, pts = None, [], None
            if result.hand_landmarks:
                lm = result.hand_landmarks[0]
                pts = [(p.x * w, p.y * h) for p in lm]  # pixels, so distances are not stretched
                names, dbg = extended_fingers(pts, use_thumb=not args.no_thumb)
                count = len(names)
                if args.debug:
                    print("   ", dbg, "->", count)

            change = stabilizer.update(count)
            if change:
                active, command = change
                when = time.strftime("%H:%M:%S")
                if active is None:
                    print(f"[{when}] no hand               ->  {command}")
                else:
                    print(f"[{when}] {label_fingers(active, names):<28}->  {command}")
                send_command(ser, command)

            if args.show:
                if pts:
                    ipts = [(int(x), int(y)) for x, y in pts]
                    for a, b in HAND_CONNECTIONS:
                        cv2.line(frame, ipts[a], ipts[b], (0, 255, 0), 2)
                    for p in ipts:
                        cv2.circle(frame, p, 4, (0, 0, 255), -1)
                text = stabilizer.command_for(stabilizer.active)
                cv2.putText(frame, text, (10, 35), cv2.FONT_HERSHEY_SIMPLEX, 1.1, (255, 255, 0), 2)
                cv2.imshow("Hand gestures (q to quit)", frame)
                if cv2.waitKey(1) & 0xFF == ord("q"):
                    break
    except KeyboardInterrupt:
        print("\nStopped.")
    finally:
        send_command(ser, NO_HAND_COMMAND)   # leave the arm in a safe state
        if ser:
            ser.close()
        cap.release()
        landmarker.close()
        if args.show:
            cv2.destroyAllWindows()


if __name__ == "__main__":
    main()