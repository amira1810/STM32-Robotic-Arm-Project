"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type Axe = "BASE" | "EPAULE" | "PINCE";
export type Mode = "boutons" | "camera" | "auto";
export type Phase = "attente" | "arrive" | "saisi" | "transport" | "depose" | "termine";

export interface EtatBras {
  liaison: { type: "aucune" | "serie" | "simulation"; port: string | null; connecte: boolean; erreur: string | null };
  mode: Mode;
  angles: Record<Axe, number>;
  cibles: Record<Axe, number>;
  enMouvement: Record<Axe, boolean>;
  distance: number | null;
  conteneurs: { detectes: number; limite: number; charges: number };
  zoneOccupee: boolean;
  buzzer: boolean;
  phase: Phase;
  conteneurCourant: number | null;
  urgence: boolean;
  camera: { etat: string; message: string; doigts: number | null; commande: string | null; index: number };
  cycle: { actif: boolean; etape: number; total: number; libelle: string };
  config: {
    coteConteneurs: "DROITE" | "GAUCHE";
    coteNavire: "DROITE" | "GAUCHE";
    angles: {
      baseDroite: number; baseGauche: number;
      epauleHaute: number; epauleBasse: number;
      pinceOuverte: number; pinceFermee: number;
    };
    gestes: Record<string, string>;
  };
}

export interface EntreeJournal {
  id: number;
  t: number;
  niveau: "info" | "succes" | "alerte" | "erreur" | "mouvement" | "conteneur" | "geste";
  source: "systeme" | "bouton" | "geste" | "web" | "auto" | "carte" | "capteur";
  texte: string;
}

export interface LigneSerie { id: number; t: number; sens: "rx" | "tx"; texte: string }

export interface Port { device: string; description: string }

/** Adresse du serveur Python. En "npm run dev" (port 3000) on vise le port 8000. */
export function adresseServeur(): string {
  if (typeof window === "undefined") return "localhost:8000";
  const env = process.env.NEXT_PUBLIC_BACKEND;
  if (env) return env;
  const { hostname, port } = window.location;
  if (port === "3000") return `${hostname}:8000`;
  return window.location.host;
}

export function useArm() {
  const [etat, setEtat] = useState<EtatBras | null>(null);
  const [journal, setJournal] = useState<EntreeJournal[]>([]);
  const [ports, setPorts] = useState<Port[]>([]);
  const [moniteur, setMoniteur] = useState<LigneSerie[]>([]);
  const [enLigne, setEnLigne] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const ecouteurs = useRef(new Set<(e: EntreeJournal) => void>());

  useEffect(() => {
    let ferme = false;
    let essai: ReturnType<typeof setTimeout> | undefined;

    const connecter = () => {
      const ws = new WebSocket(`ws://${adresseServeur()}/ws`);
      wsRef.current = ws;
      ws.onopen = () => setEnLigne(true);
      ws.onclose = () => {
        setEnLigne(false);
        if (!ferme) essai = setTimeout(connecter, 1500);
      };
      ws.onerror = () => ws.close();
      ws.onmessage = (ev) => {
        const m = JSON.parse(ev.data);
        switch (m.type) {
          case "bonjour":
            setEtat(m.etat);
            setJournal(m.journal);
            setPorts(m.ports);
            setMoniteur(m.moniteur ?? []);
            break;
          case "serie":
            setMoniteur((l) => [...l.slice(-399), m.entree]);
            break;
          case "moniteur":
            setMoniteur(m.moniteur);
            break;
          case "etat":
            setEtat(m.etat);
            break;
          case "log":
            setJournal((j) => [...j.slice(-299), m.entree]);
            ecouteurs.current.forEach((f) => f(m.entree));
            break;
          case "journal":
            setJournal(m.journal);
            break;
          case "ports":
            setPorts(m.ports);
            break;
        }
      };
    };
    connecter();
    return () => {
      ferme = true;
      clearTimeout(essai);
      wsRef.current?.close();
    };
  }, []);

  const envoyer = useCallback((msg: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }, []);

  const surLog = useCallback((f: (e: EntreeJournal) => void) => {
    ecouteurs.current.add(f);
    return () => { ecouteurs.current.delete(f); };
  }, []);

  return { etat, journal, ports, moniteur, enLigne, envoyer, surLog };
}
