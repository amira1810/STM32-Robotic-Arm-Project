"""
Serveur de la plateforme web du bras robotique.

    python server.py            -> ouvre http://localhost:8000 dans le navigateur
    python server.py --sim      -> demarre directement en simulation
    python server.py --port COM5

Fait le pont entre :
  - la carte STM32 (port serie) ou le STM32 simule
  - la camera + detection des gestes (Python, MediaPipe)
  - le navigateur (WebSocket /ws, video /video.mjpg, site Next.js exporte)
"""

import argparse
import asyncio
import contextlib
import itertools
import os
import sys
import threading
import time
import webbrowser

ICI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ICI)

import uvicorn  # noqa: E402
from fastapi import FastAPI, WebSocket, WebSocketDisconnect  # noqa: E402
from fastapi.responses import HTMLResponse, StreamingResponse  # noqa: E402
from fastapi.staticfiles import StaticFiles  # noqa: E402

import config  # noqa: E402
from liaison import LiaisonSerie, LiaisonSimulee, lister_ports  # noqa: E402

# Console Windows : ne jamais planter sur un caractere accentue
for _flux in (sys.stdout, sys.stderr):
    with contextlib.suppress(Exception):
        _flux.reconfigure(errors="replace")

DOSSIER_SITE = os.path.normpath(os.path.join(ICI, "..", "web", "out"))

NOMS_BOUTONS = {"BASE": "base", "EPAULE": "épaule", "PINCE": "pince"}
NOMS_GESTES = {0: "poing fermé", 1: "1 doigt", 2: "2 doigts", 3: "3 doigts", 4: "4 doigts", 5: "main ouverte"}


def cote_de(angle):
    """'DROITE' / 'GAUCHE' / None selon l'angle de la base."""
    if abs(angle - config.BASE_DROITE) <= 20:
        return "DROITE"
    if abs(angle - config.BASE_GAUCHE) <= 20:
        return "GAUCHE"
    return None


def decrire_mouvement(axe, cible):
    if axe == "BASE":
        if cible == config.angle_cote(config.COTE_NAVIRE):
            return "le bras tourne vers le navire"
        if cible == config.angle_cote(config.COTE_CONTENEURS):
            return "le bras tourne vers les conteneurs"
        return f"la base tourne à {cible}°"
    if axe == "EPAULE":
        if cible == config.EPAULE_HAUTE:
            return "le bras monte"
        if cible == config.EPAULE_BASSE:
            return "le bras descend"
        return f"l'épaule va à {cible}°"
    if cible == config.PINCE_OUVERTE:
        return "la pince s'ouvre"
    if cible == config.PINCE_FERMEE:
        return "la pince se ferme"
    return f"la pince va à {cible}°"


class Hub:
    """Etat central + diffusion vers tous les navigateurs connectes."""

    def __init__(self):
        self.loop = None
        self.clients = set()
        self.liaison = None
        self.camera = None
        self.journal = []
        self.moniteur = []            # moniteur serie : lignes brutes recues / envoyees
        self._ids_serie = itertools.count(1)
        self._ids = itertools.count(1)
        self.source_axe = {}          # axe -> ("geste", "3 doigts") etc. pour la prochaine @MOVE
        self.cycle_task = None
        self.attente_done = {}        # axe -> Future
        self.etat = self._etat_initial()

    @staticmethod
    def _etat_initial():
        return {
            "liaison": {"type": "aucune", "port": None, "connecte": False, "erreur": None},
            "mode": "boutons",            # boutons | camera | auto
            "angles": dict(config.DEPART),
            "cibles": dict(config.DEPART),
            "enMouvement": {"BASE": False, "EPAULE": False, "PINCE": False},
            "distance": None,
            "conteneurs": {"detectes": 0, "limite": config.LIMITE_CONTENEURS, "charges": 0},
            "zoneOccupee": False,
            "buzzer": False,
            "phase": "attente",           # attente | arrive | saisi | transport | depose | termine
            "conteneurCourant": None,
            "urgence": False,
            "camera": {"etat": "arretee", "message": "", "doigts": None, "commande": None, "index": 0},
            "cycle": {"actif": False, "etape": 0, "total": 0, "libelle": ""},
            "config": {
                "coteConteneurs": config.COTE_CONTENEURS,
                "coteNavire": config.COTE_NAVIRE,
                "angles": {
                    "baseDroite": config.BASE_DROITE, "baseGauche": config.BASE_GAUCHE,
                    "epauleHaute": config.EPAULE_HAUTE, "epauleBasse": config.EPAULE_BASSE,
                    "pinceOuverte": config.PINCE_OUVERTE, "pinceFermee": config.PINCE_FERMEE,
                },
                "gestes": {str(k): v for k, v in config_gestes().items()},
            },
        }

    # ------------------------------------------------------------------ diffusion

    async def _envoyer_tous(self, message):
        morts = []
        for ws in list(self.clients):
            try:
                await ws.send_json(message)
            except Exception:
                morts.append(ws)
        for ws in morts:
            self.clients.discard(ws)

    def diffuser_etat(self):
        if self.loop:
            self.loop.create_task(self._envoyer_tous({"type": "etat", "etat": self.etat}))

    def log(self, texte, niveau="info", source="systeme"):
        entree = {
            "id": next(self._ids),
            "t": time.time(),
            "niveau": niveau,       # info | succes | alerte | erreur | mouvement | conteneur | geste
            "source": source,       # systeme | bouton | geste | web | auto | carte | capteur
            "texte": texte,
        }
        self.journal.append(entree)
        del self.journal[:-300]
        print(f"[{time.strftime('%H:%M:%S')}] {source:>8} | {texte}", flush=True)
        if self.loop:
            self.loop.create_task(self._envoyer_tous({"type": "log", "entree": entree}))

    # ------------------------------------------------------------------ liaison

    async def connecter(self, port):
        await self.deconnecter(silencieux=True)
        self.etat["liaison"] = {"type": "aucune", "port": port, "connecte": False, "erreur": None}
        self.etat["angles"] = dict(config.DEPART)
        self.etat["cibles"] = dict(config.DEPART)
        if port == "SIMULATION":
            self.liaison = LiaisonSimulee(self.on_ligne, self.on_fermeture, self.loop)
        else:
            self.liaison = LiaisonSerie(port, self.on_ligne, self.on_fermeture, self.loop)
        try:
            await self.liaison.demarrer()
        except Exception as exc:
            self.liaison = None
            self.etat["liaison"]["erreur"] = str(exc)
            self.log(f"Impossible d'ouvrir {port} : {exc}. Fermez le moniteur série Arduino "
                     "et vérifiez le port.", "erreur")
            self.diffuser_etat()
            return
        kind = "simulation" if port == "SIMULATION" else "serie"
        self.etat["liaison"] = {"type": kind, "port": port, "connecte": True, "erreur": None}
        if kind == "simulation":
            self.log("Mode simulation : STM32 virtuel démarré (aucune carte nécessaire).", "succes")
        else:
            self.log(f"Connecté à la carte STM32 sur {port}.", "succes")
        self.diffuser_etat()

    async def deconnecter(self, silencieux=False):
        self.annuler_cycle()
        if self.liaison:
            l, self.liaison = self.liaison, None
            await l.arreter()
            if not silencieux:
                self.log("Liaison avec le bras fermée.", "info")
        self.etat["liaison"] = {"type": "aucune", "port": None, "connecte": False, "erreur": None}
        self.diffuser_etat()

    def on_fermeture(self, erreur):
        if not self.liaison:
            return
        self.liaison = None
        self.annuler_cycle()
        self.etat["liaison"] = {"type": "aucune", "port": None, "connecte": False, "erreur": erreur}
        self.log(f"Liaison avec la carte perdue ({erreur}). Rebranchez le câble USB puis reconnectez.",
                 "erreur")
        self.diffuser_etat()

    def envoyer(self, commande, source="web", detail=None):
        if not self.liaison:
            self.log("Aucun bras connecté : choisissez un port ou la simulation.", "alerte")
            return False
        if commande in config.COMMANDES:
            axe, _ = config.COMMANDES[commande]
            self.source_axe[axe] = (source, detail)
        return self.ecrire(commande)

    def ecrire(self, texte):
        """Envoie une ligne a la carte et l'affiche dans le moniteur serie."""
        if not self.liaison:
            return False
        self._serie("tx", texte)
        return self.liaison.envoyer(texte)

    def _serie(self, sens, texte):
        entree = {"id": next(self._ids_serie), "t": time.time(), "sens": sens, "texte": texte}
        self.moniteur.append(entree)
        del self.moniteur[:-400]
        if self.loop and self.clients:
            self.loop.create_task(self._envoyer_tous({"type": "serie", "entree": entree}))

    # ------------------------------------------------------------------ evenements carte

    def on_ligne(self, ligne):
        self._serie("rx", ligne)
        if ligne.startswith("Distance:"):
            # "Distance: 14.2 cm" ou "Distance: NO ECHO" (chaque mesure du capteur)
            valeur = ligne[9:].replace("cm", "").strip()
            try:
                self.etat["distance"] = float(valeur)
            except ValueError:
                self.etat["distance"] = None
            self.diffuser_etat()
            return
        if not ligne.startswith("@"):
            # Messages d'origine du projet.ino ("CONTAINER DETECTED", "-----"...) :
            # visibles dans le moniteur serie, le journal utilise les lignes @.
            return
        parts = ligne[1:].split()
        if not parts:
            return
        ev, args = parts[0], parts[1:]
        try:
            gestion = getattr(self, f"_ev_{ev.lower()}", None)
            if gestion:
                gestion(args)
        except (ValueError, IndexError):
            self.log(f"Message de la carte non compris : {ligne}", "alerte", "carte")

    def _ev_ready(self, a):
        self.etat["conteneurs"]["limite"] = int(a[0])
        self.log("La carte STM32 a démarré, bras prêt.", "succes", "carte")
        self.diffuser_etat()

    def _ev_state(self, a):
        b, e, p, n, lim, urg = (int(x) for x in a[:6])
        self.etat["angles"] = {"BASE": b, "EPAULE": e, "PINCE": p}
        self.etat["cibles"] = dict(self.etat["angles"])
        self.etat["conteneurs"]["detectes"] = n
        self.etat["conteneurs"]["limite"] = lim
        self.etat["urgence"] = bool(urg)
        self.diffuser_etat()

    def _ev_pos(self, a):
        b, e, p = (int(x) for x in a[:3])
        self.etat["angles"] = {"BASE": b, "EPAULE": e, "PINCE": p}
        self.diffuser_etat()

    def _ev_dist(self, a):
        d = float(a[0])
        self.etat["distance"] = None if d < 0 else d
        self.diffuser_etat()

    def _ev_btn(self, a):
        axe, cible = a[0], int(a[1])
        self.source_axe[axe] = ("bouton", None)
        self.log(f"Bouton {NOMS_BOUTONS[axe]} appuyé : {decrire_mouvement(axe, cible)}.", "mouvement", "bouton")
        if self.cycle_task:
            self.log("Un bouton a été appuyé : le cycle automatique est interrompu (boutons prioritaires).",
                     "alerte", "auto")
            self.annuler_cycle()

    def _ev_move(self, a):
        axe, cible, src = a[0], int(a[2]), a[3]
        self.etat["cibles"][axe] = cible
        self.etat["enMouvement"][axe] = True
        source, detail = self.source_axe.pop(axe, ("web", None)) if src == "PC" else ("bouton", None)
        texte = decrire_mouvement(axe, cible)
        if source == "geste":
            self.log(f"Geste {detail} : {texte}.", "mouvement", "geste")
        elif source == "web":
            self.log(f"Commande depuis la plateforme : {texte}.", "mouvement", "web")
        elif source == "auto":
            pass  # le cycle a deja ecrit son etape
        # (bouton : deja ecrit par @BTN)
        self._suivre_phase_move(axe, cible)
        self.diffuser_etat()

    def _ev_done(self, a):
        axe, angle = a[0], int(a[1])
        self.etat["angles"][axe] = angle
        self.etat["cibles"][axe] = angle
        self.etat["enMouvement"][axe] = False
        self._suivre_phase_done(axe, angle)
        fut = self.attente_done.pop(axe, None)
        if fut and not fut.done():
            fut.set_result(angle)
        self.diffuser_etat()

    def _ev_cont(self, a):
        n, lim = int(a[0]), int(a[1])
        c = self.etat["conteneurs"]
        c["detectes"], c["limite"] = n, lim
        self.etat["zoneOccupee"] = True
        self.etat["buzzer"] = True
        self.etat["conteneurCourant"] = n
        self.etat["phase"] = "arrive"
        self.log(f"Conteneur n°{n} est arrivé devant le capteur ({n}/{lim}). Il faut maintenant le prendre.",
                 "conteneur", "capteur")
        self.diffuser_etat()
        if self.etat["mode"] == "auto" and not self.cycle_task and not self.etat["urgence"]:
            self.lancer_cycle()

    def _ev_full(self, a):
        lim = self.etat["conteneurs"]["limite"]
        self.log(f"Limite atteinte : {lim}/{lim} conteneurs détectés.", "alerte", "capteur")

    def _ev_clear(self, a):
        self.etat["zoneOccupee"] = False
        self.etat["buzzer"] = False
        self.diffuser_etat()

    def _ev_ack(self, a):
        pass

    def _ev_lock(self, a):
        cmd = a[0] if a else "?"
        if self.etat["urgence"]:
            self.log(f"Commande {cmd} refusée : arrêt d'urgence actif.", "alerte", "carte")
        else:
            self.log(f"Commande {cmd} ignorée : un bouton physique a la priorité.", "alerte", "carte")
        for axe, fut in list(self.attente_done.items()):
            if not fut.done():
                fut.set_exception(RuntimeError("commande refusee par la carte"))
        self.attente_done.clear()

    def _ev_err(self, a):
        self.log(f"La carte ne connait pas la commande {a[0] if a else '?'}.", "alerte", "carte")

    def _ev_estop(self, a):
        self.etat["urgence"] = True
        self.annuler_cycle()
        self.log("ARRÊT D'URGENCE : tous les moteurs sont arrêtés.", "erreur", "carte")
        self.diffuser_etat()

    def _ev_resume(self, a):
        self.etat["urgence"] = False
        self.log("Arrêt d'urgence levé, le bras peut de nouveau bouger.", "succes", "carte")
        self.diffuser_etat()

    def _ev_reset(self, a):
        self.etat["conteneurs"]["detectes"] = 0
        self.etat["conteneurs"]["charges"] = 0
        self.etat["phase"] = "attente"
        self.etat["conteneurCourant"] = None
        self.etat["zoneOccupee"] = False
        self.etat["buzzer"] = False
        self.log("Compteur de conteneurs remis à zéro.", "info", "carte")
        self.diffuser_etat()

    def _ev_pong(self, a):
        self.log("La carte répond (PONG).", "info", "carte")

    # ------------------------------------------------------------------ suivi du conteneur

    def _suivre_phase_move(self, axe, cible):
        ph = self.etat["phase"]
        n = self.etat["conteneurCourant"]
        if axe == "BASE" and ph == "saisi" and cible == config.angle_cote(config.COTE_NAVIRE):
            self.etat["phase"] = "transport"
            self.log(f"Transport du conteneur n°{n} vers le navire en cours...", "conteneur", "systeme")

    def _suivre_phase_done(self, axe, angle):
        ph = self.etat["phase"]
        n = self.etat["conteneurCourant"]
        cote = cote_de(self.etat["angles"]["BASE"])
        if axe == "PINCE" and angle <= config.PINCE_FERMEE + 5 and ph == "arrive":
            self.etat["phase"] = "saisi"
            self.log(f"Conteneur n°{n} saisi par la pince.", "succes", "systeme")
        elif axe == "PINCE" and angle >= config.PINCE_OUVERTE - 5 and ph in ("saisi", "transport"):
            if cote == config.COTE_NAVIRE:
                c = self.etat["conteneurs"]
                c["charges"] += 1
                self.etat["phase"] = "depose"
                self.log(f"Conteneur n°{n} déposé sur le navire ({c['charges']}/{c['limite']} chargés).",
                         "succes", "systeme")
                if c["charges"] >= c["limite"]:
                    self.etat["phase"] = "termine"
                    self.log("Chargement terminé : le navire est complet !", "succes", "systeme")
            else:
                self.etat["phase"] = "arrive"
                self.log(f"Conteneur n°{n} relâché avant d'arriver au navire.", "alerte", "systeme")
        elif axe == "BASE" and ph == "depose" and cote == config.COTE_CONTENEURS:
            self.etat["phase"] = "attente"
            self.log("Bras revenu côté conteneurs, en attente du prochain conteneur.", "info", "systeme")

    # ------------------------------------------------------------------ cycle automatique

    def lancer_cycle(self):
        if self.cycle_task:
            return
        if not self.liaison:
            self.log("Aucun bras connecté.", "alerte")
            return
        if self.etat["urgence"]:
            self.log("Impossible : arrêt d'urgence actif.", "alerte")
            return
        self.cycle_task = self.loop.create_task(self._cycle())

    def annuler_cycle(self):
        if self.cycle_task:
            self.cycle_task.cancel()
            self.cycle_task = None
        for fut in self.attente_done.values():
            if not fut.done():
                fut.cancel()
        self.attente_done.clear()
        if self.etat["cycle"]["actif"]:
            self.etat["cycle"] = {"actif": False, "etape": 0, "total": 0, "libelle": ""}
            self.diffuser_etat()

    async def _cycle(self):
        etapes = config.cycle_automatique()
        n = self.etat["conteneurCourant"]
        quoi = f"du conteneur n°{n}" if n else "de chargement"
        self.log(f"Cycle automatique {quoi} démarré.", "info", "auto")
        try:
            for i, (cmd, libelle) in enumerate(etapes, 1):
                self.etat["cycle"] = {"actif": True, "etape": i, "total": len(etapes), "libelle": libelle}
                self.diffuser_etat()
                axe, cible = config.COMMANDES[cmd]
                self.log(f"Étape {i}/{len(etapes)} : {libelle}.", "mouvement", "auto")
                fut = self.loop.create_future()
                self.attente_done[axe] = fut
                if not self.envoyer(cmd, "auto"):
                    raise RuntimeError("liaison fermee")
                await asyncio.wait_for(fut, timeout=10)
                await asyncio.sleep(0.25)
            self.log("Cycle automatique terminé.", "succes", "auto")
        except asyncio.CancelledError:
            pass
        except asyncio.TimeoutError:
            self.log("Cycle interrompu : le bras n'a pas répondu à temps.", "erreur", "auto")
        except Exception as exc:
            self.log(f"Cycle interrompu : {exc}.", "alerte", "auto")
        finally:
            self.etat["cycle"] = {"actif": False, "etape": 0, "total": 0, "libelle": ""}
            self.cycle_task = None
            self.attente_done.clear()
            self.diffuser_etat()

    # ------------------------------------------------------------------ camera

    def _camera(self):
        if self.camera is None:
            from camera import CameraGestes
            self.camera = CameraGestes(self.on_camera_statut, self.on_geste, self.loop)
        return self.camera

    def demarrer_camera(self, index):
        try:
            cam = self._camera()
        except Exception as exc:  # mediapipe / opencv absents
            self.on_camera_statut({"etat": "erreur", "message": f"Module caméra indisponible : {exc}"})
            return
        self.etat["camera"]["index"] = index
        cam.demarrer(index)
        self.log("Démarrage de la caméra pour le contrôle par gestes...", "info", "geste")

    def arreter_camera(self):
        if self.camera and self.camera.active:
            self.camera.arreter()
        self.etat["camera"].update(etat="arretee", message="", doigts=None, commande=None)
        self.diffuser_etat()

    def on_camera_statut(self, s):
        if self.etat["mode"] != "camera" and s.get("etat") not in ("arretee", "erreur"):
            return
        self.etat["camera"].update(s)
        if s.get("etat") == "active":
            self.log("Caméra active : montrez votre main.", "succes", "geste")
        elif s.get("etat") == "erreur":
            self.log(f"Caméra : {s.get('message')}", "erreur", "geste")
        self.diffuser_etat()

    def on_geste(self, compte, commande):
        if self.etat["mode"] != "camera":
            return
        self.etat["camera"]["doigts"] = compte
        self.etat["camera"]["commande"] = commande
        self.diffuser_etat()
        if compte is None:
            # On n'envoie PAS STOP : le bras doit finir le mouvement demande meme si
            # la main sort de l'image (un mouvement de base dure ~3 s).
            self.log("Main retirée : le bras termine son mouvement.", "geste", "geste")
            return
        if commande == "UNKNOWN":
            return
        self.envoyer(commande, "geste", NOMS_GESTES.get(compte, f"{compte} doigts"))

    # ------------------------------------------------------------------ mode

    async def changer_mode(self, mode, index=0):
        ancien = self.etat["mode"]
        if mode not in ("boutons", "camera", "auto"):
            return
        if ancien == "camera" and mode != "camera":
            self.arreter_camera()
        if ancien == "auto" and mode != "auto":
            self.annuler_cycle()
        self.etat["mode"] = mode
        noms = {"boutons": "Boutons", "camera": "Caméra (gestes)", "auto": "Automatique"}
        self.log(f"Mode de contrôle : {noms[mode]}.", "info", "systeme")
        if mode == "camera":
            self.demarrer_camera(index)
        if mode == "auto" and self.etat["phase"] == "arrive":
            self.lancer_cycle()
        self.diffuser_etat()

    # ------------------------------------------------------------------ messages du navigateur

    async def traiter_client(self, msg):
        t = msg.get("type")
        if t == "connecter":
            await self.connecter(msg.get("port") or "SIMULATION")
        elif t == "deconnecter":
            await self.deconnecter()
        elif t == "ports":
            return {"type": "ports", "ports": lister_ports()}
        elif t == "mode":
            await self.changer_mode(msg.get("mode"), int(msg.get("camera", 0)))
        elif t == "camera":
            if self.etat["mode"] == "camera":
                self.arreter_camera()
                await asyncio.sleep(0.5)
                self.demarrer_camera(int(msg.get("index", 0)))
        elif t == "commande":
            cmd = str(msg.get("commande", "")).upper()
            if cmd in config.COMMANDES or cmd == "STOP":
                self.envoyer(cmd, "web")
        elif t == "bouton":
            axe = msg.get("axe")
            if axe not in config.POSITIONS:
                return
            if isinstance(self.liaison, LiaisonSimulee):
                self.liaison.appui_bouton(axe)  # simule le bouton physique
            elif self.liaison:
                p1, p2 = config.POSITIONS[axe]
                cible = p2 if self.etat["cibles"][axe] == p1 else p1
                cmd = next(c for c, v in config.COMMANDES.items() if v == (axe, cible))
                self.envoyer(cmd, "web")
            else:
                self.envoyer("STOP")
        elif t == "conteneur":
            if isinstance(self.liaison, LiaisonSimulee):
                if not self.liaison.arrivee_conteneur():
                    self.log("Un conteneur est déjà devant le capteur.", "alerte", "capteur")
            else:
                self.log("Avec la vraie carte, posez un conteneur devant le capteur ultrason.", "info")
        elif t == "cycle":
            self.lancer_cycle()
        elif t == "urgence":
            self.annuler_cycle()
            if self.liaison:
                self.ecrire("ESTOP")
            else:
                self.log("Aucun bras connecté.", "alerte")
        elif t == "reprendre":
            if self.liaison:
                self.ecrire("RESUME")
        elif t == "reset":
            self.annuler_cycle()
            if self.liaison:
                self.ecrire("RESET")
        elif t == "brut":
            # ligne tapee dans le moniteur serie de la plateforme
            texte = "".join(ch for ch in str(msg.get("texte", "")) if 32 <= ord(ch) < 127).strip()[:23]
            if texte:
                if self.liaison:
                    self.ecrire(texte)
                else:
                    self.log("Aucun bras connecté.", "alerte")
        elif t == "effacer_serie":
            self.moniteur.clear()
            await self._envoyer_tous({"type": "moniteur", "moniteur": []})
        elif t == "effacer":
            self.journal.clear()
            await self._envoyer_tous({"type": "journal", "journal": []})
        return None


def config_gestes():
    try:
        sys.path.insert(0, os.path.normpath(os.path.join(ICI, "..", "..", "hand-gestures-system")))
        import hand_gestures as hg
        return hg.COMMANDS
    except Exception:
        return {0: "GRIP_CLOSE", 1: "ARM_UP", 2: "ARM_DOWN", 3: "BASE_LEFT", 4: "BASE_RIGHT", 5: "GRIP_OPEN"}


# ============================================================================ FastAPI

hub = Hub()
ARGS = None


@contextlib.asynccontextmanager
async def lifespan(app):
    hub.loop = asyncio.get_running_loop()
    hub.log("Plateforme démarrée.", "info")
    if ARGS and ARGS.sim:
        await hub.connecter("SIMULATION")
    elif ARGS and ARGS.port:
        await hub.connecter(ARGS.port)
    yield
    hub.arreter_camera()
    await hub.deconnecter(silencieux=True)


app = FastAPI(title="Bras robotique", lifespan=lifespan)


@app.websocket("/ws")
async def websocket(ws: WebSocket):
    await ws.accept()
    hub.clients.add(ws)
    await ws.send_json({"type": "bonjour", "etat": hub.etat, "journal": hub.journal[-200:],
                        "moniteur": hub.moniteur[-300:],
                        "ports": lister_ports()})
    try:
        while True:
            msg = await ws.receive_json()
            reponse = await hub.traiter_client(msg)
            if reponse:
                await ws.send_json(reponse)
    except WebSocketDisconnect:
        pass
    except Exception as exc:
        print("WebSocket :", exc)
    finally:
        hub.clients.discard(ws)


@app.get("/api/ports")
def api_ports():
    return lister_ports()


@app.get("/video.mjpg")
async def video():
    cam = hub.camera

    async def flux():
        dernier = 0
        while cam and cam.active:
            dernier, jpeg = await asyncio.to_thread(cam.attendre_image, dernier, 1.0)
            if jpeg is None:
                continue
            yield (b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: "
                   + str(len(jpeg)).encode() + b"\r\n\r\n" + jpeg + b"\r\n")

    return StreamingResponse(flux(), media_type="multipart/x-mixed-replace; boundary=frame",
                             headers={"Cache-Control": "no-store"})


if os.path.isdir(DOSSIER_SITE):
    app.mount("/", StaticFiles(directory=DOSSIER_SITE, html=True), name="site")
else:
    @app.get("/")
    def pas_de_site():
        return HTMLResponse(
            "<h2>Le site n'est pas encore construit.</h2>"
            "<p>Lancez <code>start.bat</code> (ou <code>npm run build</code> dans <code>plateforme/web</code>), "
            "ou utilisez <code>npm run dev</code> puis ouvrez http://localhost:3000.</p>"
        )


def main():
    global ARGS
    ap = argparse.ArgumentParser(description="Plateforme web du bras robotique")
    ap.add_argument("--sim", action="store_true", help="demarrer en simulation (sans carte)")
    ap.add_argument("--port", help="port serie de la carte, ex. COM5")
    ap.add_argument("--no-browser", action="store_true", help="ne pas ouvrir le navigateur")
    ap.add_argument("--http-port", type=int, default=config.HTTP_PORT)
    ARGS, inconnus = ap.parse_known_args()
    if inconnus:
        print("Options ignorees :", " ".join(inconnus), "(options valides : --sim, --port COM5)")

    url = f"http://localhost:{ARGS.http_port}"
    print(f"Plateforme : {url}  (Ctrl+C pour arreter)")
    if not ARGS.no_browser:
        threading.Timer(1.5, lambda: webbrowser.open(url)).start()
    uvicorn.run(app, host=config.HTTP_HOST, port=ARGS.http_port, log_level="warning")


if __name__ == "__main__":
    main()
