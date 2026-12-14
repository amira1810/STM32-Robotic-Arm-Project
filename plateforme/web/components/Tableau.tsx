"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import {
  Bot, Camera, CircleCheck, Container, Hourglass, MousePointerClick, OctagonAlert, PackageCheck, Plug,
  Power, RotateCcw, Ship, Siren, Volume2, VolumeX,
} from "lucide-react";
import { type Axe, type EtatBras, useArm } from "@/lib/useArm";
import { Journal, MoniteurSerie, PanneauAuto, PanneauBoutons, PanneauCamera, Statistiques } from "./Panneaux";

const Scene3D = dynamic(() => import("./Scene3D"), {
  ssr: false,
  loading: () => <div style={{ display: "grid", placeItems: "center", height: "100%" }}><div className="spinner" /></div>,
});

// ---------------------------------------------------------------------------
// Bip (comme le buzzer) quand un conteneur arrive
// ---------------------------------------------------------------------------
function bip(freq = 1760, duree = 0.18) {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "square";
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.06, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duree);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + duree);
    setTimeout(() => ctx.close(), (duree + 0.1) * 1000);
  } catch {
    /* pas de son */
  }
}

// ---------------------------------------------------------------------------
// Bandeau de phase (en haut de la scene 3D)
// ---------------------------------------------------------------------------
function Bandeau({ etat }: { etat: EtatBras }) {
  const n = etat.conteneurCourant;
  if (etat.urgence) {
    return (
      <div className="bandeau urgence-on">
        <span className="icone"><OctagonAlert size={22} /></span>
        <div><h2>ARRÊT D&apos;URGENCE</h2><p>Tous les moteurs sont arrêtés. Cliquez sur « Reprendre » quand la zone est sûre.</p></div>
      </div>
    );
  }
  const textes = {
    attente: [Hourglass, "En attente d'un conteneur", "Posez un conteneur devant le capteur ultrason."],
    arrive: [Container, `Conteneur n°${n} arrivé`, "Il faut maintenant le prendre avec la pince."],
    saisi: [PackageCheck, `Conteneur n°${n} saisi`, "Levez-le puis tournez vers le navire."],
    transport: [Ship, `Transport du conteneur n°${n}`, "En route vers le navire..."],
    depose: [CircleCheck, `Conteneur n°${n} chargé`, "Revenez côté conteneurs pour le suivant."],
    termine: [CircleCheck, "Chargement terminé", "Le navire est complet. Remettez le compteur à zéro pour recommencer."],
  } as const;
  const [Ic, titre, sous] = textes[etat.phase];
  return (
    <div className={`bandeau ${etat.phase}`} key={etat.phase + n}>
      <span className="icone"><Ic size={22} /></span>
      <div><h2>{titre}</h2><p>{sous}</p></div>
    </div>
  );
}

const ACTIONS: Record<Axe, (cible: number, e: EtatBras) => string> = {
  BASE: (c, e) => {
    const vers = c === e.config.angles.baseDroite ? "DROITE" : c === e.config.angles.baseGauche ? "GAUCHE" : null;
    if (vers === e.config.coteNavire) return "Rotation vers le navire";
    if (vers === e.config.coteConteneurs) return "Rotation vers les conteneurs";
    return "Rotation de la base";
  },
  EPAULE: (c, e) => (c >= e.config.angles.epauleHaute ? "Le bras monte" : "Le bras descend"),
  PINCE: (c, e) => (c >= e.config.angles.pinceOuverte ? "La pince s'ouvre" : "La pince se ferme"),
};

function ActionEnCours({ etat }: { etat: EtatBras }) {
  const axes = (Object.keys(etat.enMouvement) as Axe[]).filter((a) => etat.enMouvement[a]);
  if (!axes.length) return null;
  return (
    <div className="action">
      <span className="point" />
      <b>{axes.map((a) => ACTIONS[a](etat.cibles[a], etat)).join(" · ")}</b>
    </div>
  );
}

function Axes({ etat }: { etat: EtatBras }) {
  const lignes: [Axe, string, number, number][] = [
    ["BASE", "Base", 0, 180],
    ["EPAULE", "Épaule", 30, 110],
    ["PINCE", "Pince", 0, 120],
  ];
  return (
    <div className="axes">
      {lignes.map(([axe, nom, min, max]) => {
        const pct = (v: number) => `${Math.max(0, Math.min(100, ((v - min) / (max - min)) * 100))}%`;
        return (
          <div key={axe} className={`axe ${etat.enMouvement[axe] ? "bouge" : ""}`}>
            <span className="nom">{nom}</span>
            <div className="jauge">
              <div className="remplissage" style={{ width: pct(etat.angles[axe]) }} />
              <div className="cible" style={{ left: pct(etat.cibles[axe]) }} />
            </div>
            <span className="valeur">{etat.angles[axe]}°</span>
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page principale
// ---------------------------------------------------------------------------
export default function Tableau() {
  const { etat, journal, ports, moniteur, enLigne, envoyer, surLog } = useArm();
  const [port, setPort] = useState("SIMULATION");
  const [son, setSon] = useState(true);
  const sonRef = useRef(son);
  sonRef.current = son;

  useEffect(() => surLog((e) => {
    if (!sonRef.current) return;
    if (e.niveau === "conteneur" && e.source === "capteur") { bip(1760); setTimeout(() => bip(1760), 220); }
    else if (e.niveau === "erreur") bip(440, 0.4);
    else if (e.niveau === "succes" && e.texte.includes("déposé")) bip(1320, 0.12);
  }), [surLog]);

  // choisit automatiquement le premier port COM s'il y en a un
  const portChoisi = useRef(false);
  useEffect(() => {
    if (!portChoisi.current && ports.length) {
      setPort(ports[0].device);
      portChoisi.current = true;
    }
  }, [ports]);

  if (!etat) {
    return (
      <div className="hors-ligne">
        <div className="boite">
          <div className="spinner" />
          <h2>Connexion au serveur du bras...</h2>
          <p>Lancez <code>start.bat</code> (ou <code>python server.py</code> dans <code>plateforme/backend</code>).</p>
        </div>
      </div>
    );
  }

  const li = etat.liaison;
  const connecte = li.connecte;
  const sim = li.type === "simulation";

  return (
    <div className="app">
      {/* ------------------------------------------------------------ entete */}
      <header className="carte entete">
        <div className="marque">
          <div className="logo"><span><Bot size={18} /></span></div>
          <div>
            <h1>PORT<b>·</b>ARM</h1>
            <p>Terminal de chargement automatisé — STM32F411 Black Pill</p>
          </div>
        </div>
        <div className="spacer" />

        <span className="pastille">
          <span className={`point ${!enLigne ? "ko" : connecte ? (sim ? "sim" : "ok") : ""}`} />
          {!enLigne ? "Serveur hors ligne" : connecte ? (sim ? "Simulation" : `Carte sur ${li.port}`) : "Bras non connecté"}
        </span>

        <div className="connexion">
          <Plug size={15} style={{ marginLeft: 6, color: "var(--muted)" }} />
          <select value={port} onChange={(e) => setPort(e.target.value)} disabled={connecte}
            onFocus={() => envoyer({ type: "ports" })}>
            {ports.map((p) => (
              <option key={p.device} value={p.device}>{p.device}{p.description ? ` — ${p.description}` : ""}</option>
            ))}
            <option value="SIMULATION">Simulation (sans carte)</option>
          </select>
          {connecte ? (
            <button className="btn" onClick={() => envoyer({ type: "deconnecter" })}><Power size={14} /> Déconnecter</button>
          ) : (
            <button className="btn primaire" onClick={() => envoyer({ type: "connecter", port })}><Power size={14} /> Connecter</button>
          )}
        </div>

        <button className="btn fantome" title={son ? "Couper le son" : "Activer le son"} onClick={() => setSon(!son)}>
          {son ? <Volume2 size={17} /> : <VolumeX size={17} />}
        </button>
        <button className="btn fantome" title="Remettre le compteur à zéro" disabled={!connecte} onClick={() => envoyer({ type: "reset" })}>
          <RotateCcw size={16} />
        </button>

        {etat.urgence ? (
          <button className="urgence reprendre" onClick={() => envoyer({ type: "reprendre" })}>
            <Power size={18} /> Reprendre
          </button>
        ) : (
          <button className="urgence" disabled={!connecte} onClick={() => envoyer({ type: "urgence" })}>
            <Siren size={18} /> Arrêt d&apos;urgence
          </button>
        )}
      </header>

      <div className="grille">
        {/* ------------------------------------------------------------ gauche */}
        <div className="colonne">
          <div className="carte scene">
            <Scene3D etat={etat} />
            <div className="hud haut-gauche">
              <Bandeau etat={etat} />
              <ActionEnCours etat={etat} />
            </div>
            <div className="hud bas-gauche"><Axes etat={etat} /></div>
            <div className="hud bas-droite">
              <span className="aide-3d">Glisser pour tourner · molette pour zoomer</span>
              {sim && (
                <button className="btn primaire" disabled={etat.zoneOccupee || etat.urgence}
                  onClick={() => envoyer({ type: "conteneur" })}>
                  <Container size={15} /> Faire arriver un conteneur
                </button>
              )}
            </div>
          </div>
          <div className="bas">
            <Statistiques etat={etat} />
            <MoniteurSerie lignes={moniteur} envoyer={envoyer} connecte={connecte} />
          </div>
        </div>

        {/* ------------------------------------------------------------ droite */}
        <div className="colonne">
          <div className="carte">
            <div className="carte-titre"><MousePointerClick size={14} /> Mode de contrôle</div>
            <div className="modes">
              {([
                ["boutons", "Boutons", MousePointerClick],
                ["camera", "Caméra", Camera],
                ["auto", "Auto", Bot],
              ] as const).map(([m, nom, Ic]) => (
                <button key={m} className={`mode ${etat.mode === m ? "actif" : ""}`}
                  onClick={() => etat.mode !== m && envoyer({ type: "mode", mode: m, camera: etat.camera.index })}>
                  <Ic size={20} /> {nom}
                </button>
              ))}
            </div>
            {etat.mode === "boutons" && <PanneauBoutons etat={etat} envoyer={envoyer} />}
            {etat.mode === "camera" && <PanneauCamera etat={etat} envoyer={envoyer} />}
            {etat.mode === "auto" && <PanneauAuto etat={etat} envoyer={envoyer} />}
          </div>
          <Journal journal={journal} envoyer={envoyer} />
        </div>
      </div>
    </div>
  );
}
