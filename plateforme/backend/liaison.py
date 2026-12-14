"""
Liaison avec le bras :
- LiaisonSerie : la vraie carte STM32 sur un port COM
- LiaisonSimulee : un STM32 virtuel qui parle exactement le meme protocole
  (pour faire la demo sans la carte)

Les deux appellent on_ligne(texte) pour chaque ligne recue de la carte,
et on_fermeture(erreur) si la liaison se coupe.
"""

import asyncio
import random
import threading
import time

import config


def lister_ports():
    try:
        from serial.tools import list_ports
    except ImportError:
        return []
    ports = []
    for p in list_ports.comports():
        desc = p.description or ""
        if desc == "n/a":
            desc = ""
        ports.append({"device": p.device, "description": desc})
    return ports


# ----------------------------------------------------------------------------
# VRAIE CARTE
# ----------------------------------------------------------------------------

class LiaisonSerie:
    kind = "serial"

    def __init__(self, port, on_ligne, on_fermeture, loop):
        self.port = port
        self.on_ligne = on_ligne
        self.on_fermeture = on_fermeture
        self.loop = loop
        self.ser = None
        self._stop = threading.Event()
        self._thread = None
        self._ecriture = threading.Lock()

    async def demarrer(self):
        import serial  # pyserial

        def ouvrir():
            return serial.Serial(self.port, config.SERIAL_BAUD, timeout=0.1, write_timeout=1)

        self.ser = await asyncio.to_thread(ouvrir)
        self._thread = threading.Thread(target=self._lire, daemon=True)
        self._thread.start()
        # La Black Pill (USB) ne redemarre pas a l'ouverture du port :
        # on demande l'etat pour synchroniser la plateforme.
        await asyncio.sleep(0.3)
        self.envoyer("STATUS")

    def _lire(self):
        tampon = b""
        erreur = None
        while not self._stop.is_set():
            try:
                data = self.ser.read(256)
            except Exception as exc:  # carte debranchee
                erreur = str(exc)
                break
            if not data:
                continue
            tampon += data
            while b"\n" in tampon:
                ligne, tampon = tampon.split(b"\n", 1)
                texte = ligne.decode("ascii", "replace").strip()
                if texte:
                    self.loop.call_soon_threadsafe(self.on_ligne, texte)
        if not self._stop.is_set():
            self.loop.call_soon_threadsafe(self.on_fermeture, erreur or "liaison coupee")

    def envoyer(self, commande):
        if not self.ser:
            return False
        try:
            with self._ecriture:
                self.ser.write((commande + "\n").encode("ascii"))
            return True
        except Exception as exc:
            self.loop.call_soon_threadsafe(self.on_fermeture, str(exc))
            return False

    async def arreter(self):
        self._stop.set()
        if self.ser:
            try:
                self.ser.write(b"STOP\n")
            except Exception:
                pass
            try:
                self.ser.close()
            except Exception:
                pass
        if self._thread:
            await asyncio.to_thread(self._thread.join, 1.0)


# ----------------------------------------------------------------------------
# STM32 VIRTUEL (meme protocole que projet.ino)
# ----------------------------------------------------------------------------

class _AxeSimule:
    def __init__(self, nom):
        self.nom = nom
        self.angle1, self.angle2 = config.POSITIONS[nom]
        self.angle = config.DEPART[nom]
        self.cible = self.angle
        self.prochain1 = self.angle != self.angle1
        self.par_bouton = False
        self.dernier_appui = 0.0
        self.vitesse = config.VITESSE_MS[nom] / 1000.0
        self.dernier_pas = 0.0


class LiaisonSimulee:
    kind = "sim"
    port = "SIMULATION"

    LOCKOUT = 2.0

    def __init__(self, on_ligne, on_fermeture, loop):
        self.on_ligne = on_ligne
        self.on_fermeture = on_fermeture
        self.loop = loop
        self.axes = {n: _AxeSimule(n) for n in ("BASE", "EPAULE", "PINCE")}
        self.conteneurs = 0
        self.objet = False          # un conteneur est devant le capteur
        self.saisi = False          # la pince l'a attrape
        self.urgence = False
        self._task = None

    def _dire(self, texte):
        self.loop.call_soon(self.on_ligne, texte)

    async def demarrer(self):
        self._task = asyncio.create_task(self._boucle())
        await asyncio.sleep(0.2)
        self._dire(f"@READY {config.LIMITE_CONTENEURS}")
        self._etat()

    async def arreter(self):
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass

    # --- entrees "materielles" simulees -------------------------------------

    def appui_bouton(self, nom):
        """Simule un appui sur le bouton physique d'un axe."""
        if self.urgence:
            return
        a = self.axes[nom]
        cible = a.angle1 if a.prochain1 else a.angle2
        a.dernier_appui = time.monotonic()
        self._dire(f"@BTN {nom} {cible}")
        self._aller(a, cible, True)

    def arrivee_conteneur(self):
        """Simule un conteneur pose devant le capteur ultrason."""
        if self.objet:
            return False
        self.objet = True
        if self.conteneurs < config.LIMITE_CONTENEURS:
            self.conteneurs += 1
            self._dire(f"@CONT {self.conteneurs} {config.LIMITE_CONTENEURS}")
            if self.conteneurs == config.LIMITE_CONTENEURS:
                self._dire("@FULL")
        return True

    # --- logique identique au firmware ---------------------------------------

    def _aller(self, a, cible, bouton):
        a.par_bouton = bouton
        if cible == a.angle1:
            a.prochain1 = False
        elif cible == a.angle2:
            a.prochain1 = True
        if cible == a.cible and a.angle == cible:
            self._dire(f"@DONE {a.nom} {a.angle}")
            return
        a.cible = cible
        a.dernier_pas = 0.0
        self._dire(f"@MOVE {a.nom} {a.angle} {cible} {'BTN' if bouton else 'PC'}")

    def _arreter_axe(self, a):
        if a.angle != a.cible:
            a.cible = a.angle
            self._dire(f"@DONE {a.nom} {a.angle}")

    def _prioritaire(self):
        now = time.monotonic()
        for a in self.axes.values():
            if a.dernier_appui and now - a.dernier_appui < self.LOCKOUT:
                return True
            if a.par_bouton and a.angle != a.cible:
                return True
        return False

    def _etat(self):
        b, e, p = (self.axes[n].angle for n in ("BASE", "EPAULE", "PINCE"))
        self._dire(f"@STATE {b} {e} {p} {self.conteneurs} {config.LIMITE_CONTENEURS} {int(self.urgence)}")

    def envoyer(self, cmd):
        cmd = cmd.strip().upper()
        self.loop.call_later(0.01, self._traiter, cmd)  # petit delai "serie"
        return True

    def _traiter(self, cmd):
        if cmd == "PING":
            return self._dire("@PONG")
        if cmd == "STATUS":
            return self._etat()
        if cmd == "ESTOP":
            self.urgence = True
            for a in self.axes.values():
                self._arreter_axe(a)
            return self._dire("@ESTOP")
        if cmd == "RESUME":
            self.urgence = False
            return self._dire("@RESUME")
        if cmd == "RESET":
            self.conteneurs = 0
            self.objet = False
            self.saisi = False
            return self._dire("@RESET")
        if cmd not in config.COMMANDES and cmd != "STOP":
            return self._dire(f"@ERR {cmd}")
        if self.urgence or self._prioritaire():
            return self._dire(f"@LOCK {cmd}")
        if cmd == "STOP":
            for a in self.axes.values():
                if not a.par_bouton:
                    self._arreter_axe(a)
        else:
            nom, cible = config.COMMANDES[cmd]
            self._aller(self.axes[nom], cible, False)
        self._dire(f"@ACK {cmd}")

    async def _boucle(self):
        dernier_pos = dernier_dist = 0.0
        while True:
            now = time.monotonic()
            bouge = False
            for a in self.axes.values():
                if self.urgence or a.angle == a.cible:
                    continue
                bouge = True
                if not a.dernier_pas:
                    a.dernier_pas = now - a.vitesse
                ecoule = now - a.dernier_pas
                if ecoule < a.vitesse:
                    continue
                # 1 degre toutes les "vitesse" secondes, en rattrapant le retard
                pas = min(int(ecoule / a.vitesse), abs(a.cible - a.angle))
                a.dernier_pas += pas * a.vitesse
                a.angle += pas if a.cible > a.angle else -pas
                if a.angle == a.cible:
                    a.par_bouton = False
                    a.dernier_pas = 0.0
                    self._dire(f"@DONE {a.nom} {a.angle}")

            # Le conteneur quitte la zone du capteur quand la pince l'a saisi
            # en bas, puis que le bras est remonte.
            if self.objet:
                p, e = self.axes["PINCE"], self.axes["EPAULE"]
                if p.angle <= config.PINCE_FERMEE + 5 and e.angle <= config.EPAULE_BASSE + 5:
                    self.saisi = True
                if self.saisi and e.angle >= config.EPAULE_HAUTE - 5:
                    self.objet = False
                    self.saisi = False
                    self._dire("@CLEAR")

            if now - dernier_pos >= (0.1 if bouge else 1.0):
                dernier_pos = now
                b, e, p = (self.axes[n].angle for n in ("BASE", "EPAULE", "PINCE"))
                self._dire(f"@POS {b} {e} {p}")

            if now - dernier_dist >= 0.07:   # comme le vrai capteur : une mesure toutes les 70 ms
                dernier_dist = now
                d = random.uniform(13.0, 15.5) if self.objet else random.uniform(32.0, 36.0)
                self._dire(f"Distance: {d:.1f} cm")

            await asyncio.sleep(0.005)
