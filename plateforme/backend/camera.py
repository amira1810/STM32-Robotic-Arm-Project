"""
Camera + detection des gestes, dans un thread.

Reutilise hand-gestures-system/hand_gestures.py (comptage des doigts,
stabilisation, ouverture de la camera sous Windows avec DirectShow).
L'image annotee est servie au navigateur en MJPEG (/video.mjpg).
"""

import os
import sys
import threading
import time

ICI = os.path.dirname(os.path.abspath(__file__))
DOSSIER_GESTES = os.path.normpath(os.path.join(ICI, "..", "..", "hand-gestures-system"))
if DOSSIER_GESTES not in sys.path:
    sys.path.insert(0, DOSSIER_GESTES)

import hand_gestures as hg  # noqa: E402

COMMANDES_GESTES = hg.COMMANDS
COMMANDE_SANS_MAIN = hg.NO_HAND_COMMAND


class CameraGestes:
    def __init__(self, on_statut, on_geste, loop):
        """on_statut(dict) : etat de la camera (thread-safe via loop)
        on_geste(nb_doigts ou None, commande) : nouveau geste stable"""
        self.on_statut = on_statut
        self.on_geste = on_geste
        self.loop = loop
        self._thread = None
        self._stop = threading.Event()
        self._image = None
        self._image_id = 0
        self._cond = threading.Condition()
        self.index = 0

    @property
    def active(self):
        return self._thread is not None and self._thread.is_alive()

    def demarrer(self, index=0):
        if self.active:
            return
        self.index = index
        self._stop.clear()
        self._thread = threading.Thread(target=self._executer, daemon=True)
        self._thread.start()

    def arreter(self):
        self._stop.set()
        with self._cond:
            self._cond.notify_all()

    def attendre_image(self, dernier_id, timeout=1.0):
        """Bloque jusqu'a une nouvelle image JPEG. Retourne (id, jpeg) ou (dernier_id, None)."""
        with self._cond:
            if self._image_id == dernier_id:
                self._cond.wait(timeout)
            if self._image_id == dernier_id:
                return dernier_id, None
            return self._image_id, self._image

    def _statut(self, **kw):
        self.loop.call_soon_threadsafe(self.on_statut, kw)

    def _geste(self, compte, commande):
        self.loop.call_soon_threadsafe(self.on_geste, compte, commande)

    def _executer(self):
        landmarker = cap = None
        try:
            import cv2
            import mediapipe as mp
            from mediapipe.tasks import python as mp_python
            from mediapipe.tasks.python import vision

            self._statut(etat="chargement", message="Chargement du modèle de la main...")
            try:
                hg.ensure_model()
            except SystemExit as exc:
                raise RuntimeError(str(exc))
            options = vision.HandLandmarkerOptions(
                base_options=mp_python.BaseOptions(model_asset_path=hg.MODEL_PATH),
                running_mode=vision.RunningMode.VIDEO,
                num_hands=1,
                min_hand_detection_confidence=0.6,
                min_hand_presence_confidence=0.6,
                min_tracking_confidence=0.5,
            )
            landmarker = vision.HandLandmarker.create_from_options(options)

            self._statut(etat="ouverture", message=f"Ouverture de la caméra {self.index}...")
            cap = hg.open_camera(self.index)
            if cap is None:
                raise RuntimeError(
                    f"Impossible d'ouvrir la caméra {self.index}. Fermez Teams/Zoom/Caméra "
                    "ou essayez une autre caméra."
                )
            if self._stop.is_set():
                return

            self._statut(etat="active", message="Caméra active", doigts=None, commande=None)
            stab = hg.CommandStabilizer()
            dernier_ts = 0
            encode = [int(cv2.IMWRITE_JPEG_QUALITY), 75]

            while not self._stop.is_set():
                ok, frame = cap.read()
                if not ok:
                    raise RuntimeError("La caméra n'envoie plus d'images.")
                frame = cv2.flip(frame, 1)
                h, w = frame.shape[:2]
                rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
                ts = int(time.monotonic() * 1000)
                ts = ts if ts > dernier_ts else dernier_ts + 1
                dernier_ts = ts
                res = landmarker.detect_for_video(image, ts)

                compte, pts = None, None
                if res.hand_landmarks:
                    pts = [(p.x * w, p.y * h) for p in res.hand_landmarks[0]]
                    noms, _ = hg.extended_fingers(pts)
                    compte = len(noms)

                changement = stab.update(compte)
                if changement:
                    actif, commande = changement
                    self._geste(actif, commande)

                if pts:
                    ipts = [(int(x), int(y)) for x, y in pts]
                    for a, b in hg.HAND_CONNECTIONS:
                        cv2.line(frame, ipts[a], ipts[b], (255, 230, 120), 2, cv2.LINE_AA)
                    for p in ipts:
                        cv2.circle(frame, p, 4, (60, 170, 255), -1, cv2.LINE_AA)

                ok, jpeg = cv2.imencode(".jpg", frame, encode)
                if ok:
                    with self._cond:
                        self._image = jpeg.tobytes()
                        self._image_id += 1
                        self._cond.notify_all()
        except Exception as exc:
            self._statut(etat="erreur", message=str(exc))
            return
        finally:
            if cap is not None:
                cap.release()
            if landmarker is not None:
                landmarker.close()
            with self._cond:
                self._image = None
                self._cond.notify_all()
        self._statut(etat="arretee", message="Caméra arrêtée")
