"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity, Bot, CircleCheck, Container, Cpu, Hand, HandGrab, Info, LoaderCircle,
  MousePointerClick, MoveHorizontal, MoveVertical, OctagonAlert, Play, Radar, Send, Ship,
  Terminal, Trash2, TriangleAlert,
} from "lucide-react";
import { adresseServeur, type Axe, type EntreeJournal, type EtatBras, type LigneSerie } from "@/lib/useArm";

type Envoyer = (m: Record<string, unknown>) => void;

const heure = (t: number) => new Date(t * 1000).toLocaleTimeString("fr-FR");

// ===========================================================================
// Mode : boutons
// ===========================================================================

export function PanneauBoutons({ etat, envoyer }: { etat: EtatBras; envoyer: Envoyer }) {
  const a = etat.config.angles;
  const sim = etat.liaison.type === "simulation";
  const off = !etat.liaison.connecte || etat.urgence;
  const prochain = (axe: Axe, p1: number, p2: number, l1: string, l2: string) =>
    etat.cibles[axe] === p1 ? l2 : l1;

  return (
    <div className="panneau">
      <p className="note">
        Les 3 boutons de la carte sont actifs et toujours prioritaires. Chaque appui fait basculer l&apos;axe
        entre ses deux positions{sim ? " — en simulation, cliquez sur les boutons ci-dessous pour les imiter." : "."}
      </p>
      <div className="boutons-physiques">
        {([
          ["BASE", "Base", prochain("BASE", a.baseDroite, a.baseGauche, "→ droite", "→ gauche")],
          ["EPAULE", "Épaule", prochain("EPAULE", a.epauleHaute, a.epauleBasse, "→ monter", "→ descendre")],
          ["PINCE", "Pince", prochain("PINCE", a.pinceOuverte, a.pinceFermee, "→ ouvrir", "→ fermer")],
        ] as const).map(([axe, nom, suite]) => (
          <button key={axe} className="gros-bouton" disabled={off} onClick={() => envoyer({ type: "bouton", axe })}>
            <span className="rond" />
            <b>{nom}</b>
            <small>{suite}</small>
          </button>
        ))}
      </div>
      <div className="commandes">
        {([
          ["ARM_UP", "Monter", MoveVertical],
          ["ARM_DOWN", "Descendre", MoveVertical],
          ["BASE_RIGHT", "Côté droit", MoveHorizontal],
          ["BASE_LEFT", "Côté gauche", MoveHorizontal],
          ["GRIP_OPEN", "Ouvrir pince", Hand],
          ["GRIP_CLOSE", "Fermer pince", HandGrab],
        ] as const).map(([cmd, nom, Ic]) => (
          <button key={cmd} className="btn" disabled={off} onClick={() => envoyer({ type: "commande", commande: cmd })}>
            <Ic size={15} /> {nom} <code>{cmd}</code>
          </button>
        ))}
      </div>
    </div>
  );
}

// ===========================================================================
// Mode : camera (gestes)
// ===========================================================================

const NOMS_DOIGTS: Record<string, string> = { "0": "Poing", "1": "1 doigt", "2": "2 doigts", "3": "3 doigts", "4": "4 doigts", "5": "Main" };
const ACTIONS: Record<string, string> = {
  GRIP_CLOSE: "Fermer la pince", ARM_UP: "Monter le bras", ARM_DOWN: "Descendre le bras",
  BASE_LEFT: "Tourner à gauche", BASE_RIGHT: "Tourner à droite", GRIP_OPEN: "Ouvrir la pince", STOP: "Arrêt",
};

export function PanneauCamera({ etat, envoyer }: { etat: EtatBras; envoyer: Envoyer }) {
  const cam = etat.camera;
  const [cle, setCle] = useState(0);
  useEffect(() => { if (cam.etat === "active") setCle((k) => k + 1); }, [cam.etat]);
  const src = `http://${adresseServeur()}/video.mjpg?k=${cle}`;

  return (
    <div className="panneau">
      <div className="video">
        {cam.etat === "active" ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={src} alt="Caméra" />
            <span className="live">● LIVE</span>
            <div className="badge-geste">
              <span className="doigts">{cam.doigts ?? "–"}</span>
              <span>{cam.doigts === null ? "Aucune main" : NOMS_DOIGTS[String(cam.doigts)]}</span>
              <code>{cam.commande ?? "—"}</code>
            </div>
          </>
        ) : (
          <div className={`attente ${cam.etat === "erreur" ? "erreur" : ""}`}>
            {cam.etat === "erreur" ? <TriangleAlert size={28} /> : <LoaderCircle size={28} className="spin" style={{ animation: "tourne 1s linear infinite", margin: "0 auto" }} />}
            <div>{cam.message || "Démarrage de la caméra..."}</div>
            {cam.etat === "erreur" && (
              <button className="btn petit" onClick={() => envoyer({ type: "camera", index: cam.index })}>Réessayer</button>
            )}
          </div>
        )}
      </div>
      <div className="gestes">
        {Object.entries(etat.config.gestes).map(([n, cmd]) => (
          <div key={n} className={`geste ${String(cam.doigts) === n ? "actif" : ""}`}>
            <b>{n}</b> {ACTIONS[cmd] ?? cmd}
          </div>
        ))}
      </div>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <span className="note" style={{ flex: 1 }}>Gardez le geste ~0,5 s ; le bras finit son mouvement même si la main sort de l&apos;image.</span>
        <select
          className="btn petit"
          value={cam.index}
          onChange={(e) => envoyer({ type: "camera", index: Number(e.target.value) })}
        >
          {[0, 1, 2].map((i) => <option key={i} value={i}>Caméra {i}</option>)}
        </select>
      </div>
    </div>
  );
}

// ===========================================================================
// Mode : automatique
// ===========================================================================

const ETAPES = [
  "Ouverture de la pince", "Rotation vers les conteneurs", "Descente vers le conteneur", "Saisie du conteneur",
  "Levage du conteneur", "Transport vers le navire", "Descente sur le navire", "Dépôt du conteneur",
  "Remontée du bras", "Retour en position d'attente",
];

export function PanneauAuto({ etat, envoyer }: { etat: EtatBras; envoyer: Envoyer }) {
  const c = etat.cycle;
  return (
    <div className="panneau">
      <p className="note">
        Dès qu&apos;un conteneur est détecté par le capteur ultrason, le bras le prend et le charge sur le navire tout
        seul. Un appui sur un bouton physique ou l&apos;arrêt d&apos;urgence interrompt le cycle.
      </p>
      <div className="etapes">
        {ETAPES.map((e, i) => {
          const n = i + 1;
          const cls = c.actif ? (n < c.etape ? "faite" : n === c.etape ? "courante" : "") : "";
          return (
            <div key={e} className={`etape ${cls}`}>
              <span className="num">{cls === "faite" ? "✓" : n}</span> {e}
            </div>
          );
        })}
      </div>
      <button
        className="btn primaire"
        disabled={!etat.liaison.connecte || c.actif || etat.urgence}
        onClick={() => envoyer({ type: "cycle" })}
      >
        <Play size={15} /> {c.actif ? `Cycle en cours (${c.etape}/${c.total})` : "Lancer un cycle maintenant"}
      </button>
    </div>
  );
}

// ===========================================================================
// Journal des evenements
// ===========================================================================

const ICONES_SOURCE = {
  systeme: Cpu, bouton: MousePointerClick, geste: Hand, web: MousePointerClick, auto: Bot, carte: Cpu, capteur: Radar,
} as const;
const NOMS_SOURCE = {
  systeme: "Système", bouton: "Bouton", geste: "Caméra", web: "Plateforme", auto: "Auto", carte: "STM32", capteur: "Capteur",
} as const;

function IconeEntree({ e }: { e: EntreeJournal }) {
  if (e.niveau === "conteneur") return e.texte.startsWith("Transport") ? <Ship size={16} /> : <Container size={16} />;
  if (e.niveau === "succes") return <CircleCheck size={16} />;
  if (e.niveau === "erreur") return <OctagonAlert size={16} />;
  if (e.niveau === "alerte") return <TriangleAlert size={16} />;
  if (e.niveau === "info" && e.source === "systeme") return <Info size={16} />;
  const Ic = ICONES_SOURCE[e.source] ?? Activity;
  return <Ic size={16} />;
}

export function Journal({ journal, envoyer }: { journal: EntreeJournal[]; envoyer: Envoyer }) {
  const liste = useMemo(() => [...journal].reverse(), [journal]);
  return (
    <div className="carte journal">
      <div className="carte-titre">
        <Activity size={14} /> État du bras — en direct
        <span className="spacer" />
        <button className="btn fantome petit" title="Effacer" onClick={() => envoyer({ type: "effacer" })}>
          <Trash2 size={13} />
        </button>
      </div>
      <div className="liste">
        {liste.length === 0 && <div className="vide">Aucun événement pour l&apos;instant.</div>}
        {liste.map((e) => (
          <div key={e.id} className={`entree ${e.niveau}`}>
            <span className="ic"><IconeEntree e={e} /></span>
            <div>
              <div className="txt">{e.texte}</div>
              <div className="meta"><span>{heure(e.t)}</span><span>· {NOMS_SOURCE[e.source] ?? e.source}</span></div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ===========================================================================
// Moniteur serie (tout ce qui passe sur le port COM)
// ===========================================================================

function classeLigne(l: LigneSerie) {
  if (l.sens === "tx") return "tx";
  if (l.texte.startsWith("@DIST") || l.texte.startsWith("Distance")) return "dist";
  if (l.texte.startsWith("@CONT") || l.texte.startsWith("@FULL")) return "cont";
  if (/^@(ESTOP|LOCK|ERR)/.test(l.texte)) return "alerte";
  return "";
}

export function MoniteurSerie({ lignes, envoyer, connecte }: { lignes: LigneSerie[]; envoyer: Envoyer; connecte: boolean }) {
  const [masquerPos, setMasquerPos] = useState(true);
  const [texte, setTexte] = useState("");
  const ecran = useRef<HTMLDivElement>(null);
  const suivre = useRef(true);
  const visibles = useMemo(
    () => (masquerPos ? lignes.filter((l) => !l.texte.startsWith("@POS")) : lignes).slice(-250),
    [lignes, masquerPos],
  );

  useEffect(() => {
    const el = ecran.current;
    if (el && suivre.current) el.scrollTop = el.scrollHeight;
  }, [visibles]);

  const soumettre = (ev: FormEvent) => {
    ev.preventDefault();
    if (!texte.trim()) return;
    envoyer({ type: "brut", texte });
    setTexte("");
  };

  return (
    <div className="carte moniteur">
      <div className="carte-titre">
        <Terminal size={14} /> Moniteur série <span className="mono" style={{ color: "var(--dim)", letterSpacing: 0 }}>115200</span>
        <span className="spacer" />
        <label className="case-a-cocher">
          <input type="checkbox" checked={masquerPos} onChange={(e) => setMasquerPos(e.target.checked)} /> masquer @POS
        </label>
        <button className="btn fantome petit" title="Effacer" onClick={() => envoyer({ type: "effacer_serie" })}>
          <Trash2 size={13} />
        </button>
      </div>
      <div
        className="ecran"
        ref={ecran}
        onScroll={(e) => {
          // reprend le defilement automatique quand on revient tout en bas
          const el = e.currentTarget;
          if (el.scrollHeight - el.scrollTop - el.clientHeight < 30) suivre.current = true;
        }}
        onWheel={(e) => {
          // l'utilisateur remonte pour lire : on arrete de suivre
          if (e.deltaY < 0) suivre.current = false;
        }}
      >
        {visibles.length === 0 && <div className="l" style={{ color: "var(--dim)" }}>En attente de données...</div>}
        {visibles.map((l) => (
          <div key={l.id} className={`l ${classeLigne(l)}`}>
            <span className="h">{heure(l.t)}</span>
            {l.sens === "tx" ? "→ " : ""}
            {l.texte}
          </div>
        ))}
      </div>
      <form onSubmit={soumettre}>
        <input
          value={texte}
          onChange={(e) => setTexte(e.target.value)}
          placeholder={connecte ? "Envoyer une commande (ex. PING, STATUS, ARM_UP)" : "Non connecté"}
          disabled={!connecte}
          maxLength={23}
        />
        <button className="btn petit" disabled={!connecte}><Send size={13} /></button>
      </form>
    </div>
  );
}

// ===========================================================================
// Statistiques sous la scene 3D
// ===========================================================================

const COULEURS = ["#1f5fbf", "#c8322b", "#e8831c", "#2a7fd4", "#3f9a5b", "#b8402e"];

export function Statistiques({ etat }: { etat: EtatBras }) {
  const { detectes, limite, charges } = etat.conteneurs;
  const d = etat.distance;
  const max = 50;
  const dansZone = d !== null && d >= 10 && d <= 20;
  return (
    <div className="carte stats">
      <div className="stat">
        <div className="etiquette"><Ship size={13} /> Chargement du navire</div>
        <div className="grand-chiffre">{charges}<small> / {limite}</small></div>
        <div className="cases">
          {Array.from({ length: limite }, (_, i) => {
            const charge = i < charges;
            const detecte = !charge && i < detectes;
            return (
              <div key={i} className={`case ${charge ? "charge" : detecte ? "detecte" : ""}`}
                style={charge ? { background: COULEURS[i % COULEURS.length] } : undefined}>
                {i + 1}
              </div>
            );
          })}
        </div>
        <div className="legende">
          <span><i style={{ background: "var(--orange)" }} />détecté ({detectes})</span>
          <span><i style={{ background: "#2a7fd4" }} />sur le navire ({charges})</span>
        </div>
      </div>
      <div className="stat">
        <div className="etiquette"><Radar size={13} /> Capteur ultrason</div>
        <div className="grand-chiffre mono" style={{ fontSize: 34 }}>
          {d === null ? "--.-" : d.toFixed(1)}<small> cm</small>
        </div>
        <div>
          <div className="distance-barre">
            <div className="zone" style={{ left: `${(10 / max) * 100}%`, width: `${(10 / max) * 100}%` }} />
            {d !== null && (
              <div className={`curseur ${dansZone ? "dans" : ""}`} style={{ left: `calc(${Math.min(d, max) / max * 100}% - 2px)` }} />
            )}
          </div>
          <div className="graduations"><span>0</span><span>10</span><span>20</span><span>30</span><span>40</span><span>50</span></div>
        </div>
      </div>
      <div className="stat">
        <div className="etiquette"><Cpu size={13} /> Carte STM32</div>
        <div className="voyants">
          <div className="voyant"><span className={`led ${etat.zoneOccupee ? "orange" : ""}`} /><span>Conteneur présent</span><b>{etat.zoneOccupee ? "OUI" : "NON"}</b></div>
          <div className="voyant"><span className={`led ${etat.buzzer ? "orange" : ""}`} /><span>Buzzer</span><b>{etat.buzzer ? "ON" : "OFF"}</b></div>
          <div className="voyant">
            <span className={`led ${Object.values(etat.enMouvement).some(Boolean) ? "vert" : ""}`} /><span>Moteurs</span>
            <b>{Object.values(etat.enMouvement).some(Boolean) ? "ACTIFS" : "ARRÊT"}</b>
          </div>
          <div className="voyant"><span className={`led ${etat.urgence ? "rouge" : ""}`} /><span>Urgence</span><b>{etat.urgence ? "ACTIF" : "—"}</b></div>
        </div>
      </div>
    </div>
  );
}

