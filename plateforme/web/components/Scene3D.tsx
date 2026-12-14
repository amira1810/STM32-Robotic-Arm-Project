"use client";

import { Canvas, useFrame, type ThreeElements } from "@react-three/fiber";
import { ContactShadows, Environment, Lightformer, OrbitControls, RoundedBox } from "@react-three/drei";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { EtatBras } from "@/lib/useArm";

// ---------------------------------------------------------------------------
// Dimensions (unites arbitraires, ~1 = 10 cm)
// ---------------------------------------------------------------------------
const H_BOITIER = 0.75;          // boitier blanc (avec l'ecran LCD)
const H_EPAULE = 0.4;            // pivot de l'epaule au-dessus du plateau tournant
const L1 = 1.3;                  // bras
const L2 = 1.35;                 // avant-bras
const AVANT_BRAS = THREE.MathUtils.degToRad(-25); // angle fixe de l'avant-bras
const L_PINCE = 0.6;
const C_LONG = 0.55, C_HAUT = 0.3, C_LARGE = 0.3;  // conteneur
const Y_PRISE = 1.15 + Math.sin(THREE.MathUtils.degToRad(20)) * L1 + Math.sin(AVANT_BRAS) * L2 - L_PINCE + 0.17 - C_HAUT / 2;
const PORTEE = Math.cos(THREE.MathUtils.degToRad(20)) * L1 + Math.cos(AVANT_BRAS) * L2;

const COULEURS = ["#1f5fbf", "#c8322b", "#e8831c", "#2a7fd4", "#3f9a5b", "#b8402e"];
const BLANC = "#f2f3f5";
const NOIR = "#16181d";

/** angle servo de la base -> rotation Y (le bras pointe vers +X local).
 *  90 deg = le bras pointe vers le fond de la scene, 30 deg (droite) a droite, 150 deg (gauche) a gauche. */
const lacet = (a: number) => THREE.MathUtils.degToRad(a);
/** angle servo de l'epaule -> elevation du bras */
const elevation = (a: number) => THREE.MathUtils.degToRad(a - 30);
/** angle servo de la pince -> ecart entre les doigts */
const ecart = (a: number) => C_LARGE + 0.05 + THREE.MathUtils.clamp((a - 20) / 80, 0, 1) * 0.28;

const direction = (aBase: number) => {
  const p = lacet(aBase);
  return new THREE.Vector3(Math.cos(p), 0, -Math.sin(p));
};

function amortir(cur: number, cible: number, k: number, dt: number) {
  return THREE.MathUtils.damp(cur, cible, k, dt);
}

// ---------------------------------------------------------------------------
// Conteneur maritime
// ---------------------------------------------------------------------------
function Conteneur({ couleur }: { couleur: string }) {
  const nervures = useMemo(() => Array.from({ length: 9 }, (_, i) => -C_LONG / 2 + 0.05 + i * ((C_LONG - 0.1) / 8)), []);
  return (
    <group>
      <mesh castShadow receiveShadow>
        <boxGeometry args={[C_LONG, C_HAUT, C_LARGE]} />
        <meshStandardMaterial color={couleur} roughness={0.55} metalness={0.25} />
      </mesh>
      {nervures.map((x) => (
        <group key={x}>
          <mesh position={[x, 0, C_LARGE / 2 + 0.004]}>
            <boxGeometry args={[0.018, C_HAUT * 0.9, 0.01]} />
            <meshStandardMaterial color={couleur} roughness={0.4} metalness={0.3} />
          </mesh>
          <mesh position={[x, 0, -C_LARGE / 2 - 0.004]}>
            <boxGeometry args={[0.018, C_HAUT * 0.9, 0.01]} />
            <meshStandardMaterial color={couleur} roughness={0.4} metalness={0.3} />
          </mesh>
        </group>
      ))}
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * (C_LONG / 2 + 0.004), 0, 0]}>
          <boxGeometry args={[0.01, C_HAUT * 0.94, C_LARGE * 0.94]} />
          <meshStandardMaterial color={new THREE.Color(couleur).multiplyScalar(0.75)} roughness={0.5} />
        </mesh>
      ))}
    </group>
  );
}

// ---------------------------------------------------------------------------
// Ecran LCD 16x2 (texture dessinee dans un canvas)
// ---------------------------------------------------------------------------
function EcranLCD({ l1, l2 }: { l1: string; l2: string }) {
  const { canvas, texture } = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 128;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return { canvas, texture };
  }, []);

  useEffect(() => {
    const ctx = canvas.getContext("2d")!;
    const g = ctx.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0, "#1b3fd6");
    g.addColorStop(1, "#1230b0");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 128);
    ctx.fillStyle = "#e9f0ff";
    ctx.font = "bold 44px 'JetBrains Mono', Consolas, monospace";
    ctx.textBaseline = "middle";
    ctx.shadowColor = "rgba(200,220,255,0.8)";
    ctx.shadowBlur = 8;
    ctx.fillText(l1.padEnd(16).slice(0, 16), 18, 36);
    ctx.fillText(l2.padEnd(16).slice(0, 16), 18, 92);
    texture.needsUpdate = true;
  }, [l1, l2, canvas, texture]);

  return (
    <group>
      <mesh position={[0, 0, -0.005]}>
        <planeGeometry args={[0.78, 0.24]} />
        <meshStandardMaterial color="#0b0d12" />
      </mesh>
      <mesh>
        <planeGeometry args={[0.7, 0.175]} />
        <meshBasicMaterial map={texture} toneMapped={false} />
      </mesh>
    </group>
  );
}

// ---------------------------------------------------------------------------
// Servo (boitier noir)
// ---------------------------------------------------------------------------
function Servo({ taille = [0.24, 0.2, 0.14] as [number, number, number], ...props }: { taille?: [number, number, number] } & ThreeElements["group"]) {
  return (
    <group {...props}>
      <RoundedBox args={taille} radius={0.015} smoothness={3} castShadow>
        <meshStandardMaterial color={NOIR} roughness={0.6} metalness={0.2} />
      </RoundedBox>
      <mesh position={[0, 0, taille[2] / 2 + 0.01]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[0.035, 0.035, 0.02, 20]} />
        <meshStandardMaterial color="#2b2e35" metalness={0.6} roughness={0.3} />
      </mesh>
    </group>
  );
}

// ---------------------------------------------------------------------------
// Le bras robotique
// ---------------------------------------------------------------------------
interface PropsBras {
  etat: EtatBras;
  couleurPince: string | null;
}

function Bras({ etat, couleurPince }: PropsBras) {
  const lacetRef = useRef<THREE.Group>(null);
  const epauleRef = useRef<THREE.Group>(null);
  const coudeRef = useRef<THREE.Group>(null);
  const poignetRef = useRef<THREE.Group>(null);
  const doigtG = useRef<THREE.Group>(null);
  const doigtD = useRef<THREE.Group>(null);
  const affiche = useRef({ ...etat.angles });
  const cibles = useRef(etat.angles);
  cibles.current = etat.angles;

  useFrame((_, dt) => {
    const a = affiche.current;
    const c = cibles.current;
    a.BASE = amortir(a.BASE, c.BASE, 9, dt);
    a.EPAULE = amortir(a.EPAULE, c.EPAULE, 9, dt);
    a.PINCE = amortir(a.PINCE, c.PINCE, 12, dt);
    const e = elevation(a.EPAULE);
    if (lacetRef.current) lacetRef.current.rotation.y = lacet(a.BASE);
    if (epauleRef.current) epauleRef.current.rotation.z = e;
    if (coudeRef.current) coudeRef.current.rotation.z = AVANT_BRAS - e;
    if (poignetRef.current) poignetRef.current.rotation.z = -AVANT_BRAS;
    const g = ecart(a.PINCE) / 2;
    if (doigtG.current) doigtG.current.position.z = g;
    if (doigtD.current) doigtD.current.position.z = -g;
  });

  const { detectes, limite } = etat.conteneurs;
  const l2 = etat.urgence
    ? "ARRET URGENCE"
    : ({
        attente: "Pret a charger...",
        arrive: `Cont. ${etat.conteneurCourant} arrive`,
        saisi: "Conteneur saisi",
        transport: "Transport...",
        depose: "Charge !",
        termine: "Navire complet",
      } as const)[etat.phase];

  return (
    <group>
      {/* Boitier */}
      <RoundedBox args={[1.1, H_BOITIER, 1.0]} radius={0.04} smoothness={4} position={[0, H_BOITIER / 2, 0]} castShadow receiveShadow>
        <meshPhysicalMaterial color={BLANC} roughness={0.35} clearcoat={0.4} clearcoatRoughness={0.4} />
      </RoundedBox>
      <group position={[0, H_BOITIER * 0.45, 0.503]}>
        <EcranLCD l1={`Conteneurs ${detectes}/${limite}`} l2={l2} />
      </group>
      {[-0.42, 0.42].map((x) =>
        [-0.38, 0.38].map((z) => (
          <mesh key={`${x}${z}`} position={[x, 0.04, z]}>
            <cylinderGeometry args={[0.05, 0.05, 0.08, 16]} />
            <meshStandardMaterial color={NOIR} />
          </mesh>
        )),
      )}

      {/* Partie tournante */}
      <group ref={lacetRef} position={[0, H_BOITIER, 0]}>
        <mesh castShadow position={[0, 0.06, 0]}>
          <cylinderGeometry args={[0.44, 0.46, 0.12, 48]} />
          <meshPhysicalMaterial color={BLANC} roughness={0.3} clearcoat={0.5} />
        </mesh>
        <mesh position={[0, 0.125, 0]}>
          <cylinderGeometry args={[0.3, 0.3, 0.012, 48]} />
          <meshStandardMaterial color="#d7dadf" metalness={0.4} roughness={0.3} />
        </mesh>
        {/* Supports de l'epaule */}
        {[-0.17, 0.17].map((z) => (
          <RoundedBox key={z} args={[0.36, 0.5, 0.07]} radius={0.03} smoothness={3} position={[0, 0.33, z]} castShadow>
            <meshPhysicalMaterial color={BLANC} roughness={0.35} clearcoat={0.4} />
          </RoundedBox>
        ))}
        <Servo position={[0, 0.4, 0.27]} taille={[0.26, 0.22, 0.14]} />

        {/* Epaule */}
        <group ref={epauleRef} position={[0, H_EPAULE, 0]}>
          <RoundedBox args={[L1 + 0.2, 0.24, 0.22]} radius={0.06} smoothness={4} position={[L1 / 2, 0, 0]} castShadow>
            <meshPhysicalMaterial color={BLANC} roughness={0.32} clearcoat={0.5} clearcoatRoughness={0.3} />
          </RoundedBox>
          <mesh position={[L1 * 0.45, 0, 0.116]}>
            <boxGeometry args={[0.38, 0.16, 0.01]} />
            <meshStandardMaterial color={NOIR} roughness={0.5} />
          </mesh>
          <mesh rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.16, 0.16, 0.3, 32]} />
            <meshPhysicalMaterial color={BLANC} roughness={0.3} clearcoat={0.5} />
          </mesh>

          {/* Coude */}
          <group ref={coudeRef} position={[L1, 0, 0]}>
            <Servo position={[0, 0, 0.13]} taille={[0.22, 0.2, 0.1]} />
            <mesh rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[0.13, 0.13, 0.26, 32]} />
              <meshPhysicalMaterial color={BLANC} roughness={0.3} clearcoat={0.5} />
            </mesh>
            <RoundedBox args={[L2 + 0.12, 0.19, 0.19]} radius={0.05} smoothness={4} position={[L2 / 2, 0, 0]} castShadow>
              <meshPhysicalMaterial color={BLANC} roughness={0.32} clearcoat={0.5} clearcoatRoughness={0.3} />
            </RoundedBox>

            {/* Poignet + pince */}
            <group ref={poignetRef} position={[L2, 0, 0]}>
              <Servo position={[0, -0.02, 0]} taille={[0.2, 0.2, 0.2]} />
              <mesh position={[0, -0.15, 0]} castShadow>
                <cylinderGeometry args={[0.1, 0.1, 0.06, 32]} />
                <meshStandardMaterial color={NOIR} metalness={0.5} roughness={0.35} />
              </mesh>
              <RoundedBox args={[0.22, 0.08, 0.5]} radius={0.02} smoothness={3} position={[0, -0.21, 0]} castShadow>
                <meshPhysicalMaterial color={BLANC} roughness={0.3} clearcoat={0.4} />
              </RoundedBox>
              {[doigtG, doigtD].map((ref, i) => (
                <group key={i} ref={ref} position={[0, 0, i === 0 ? 0.2 : -0.2]}>
                  <RoundedBox args={[0.16, L_PINCE - 0.2, 0.05]} radius={0.015} smoothness={3} position={[0, -0.25 - (L_PINCE - 0.2) / 2, 0]} castShadow>
                    <meshPhysicalMaterial color={BLANC} roughness={0.35} clearcoat={0.3} />
                  </RoundedBox>
                  <mesh position={[0, -L_PINCE + 0.04, 0]}>
                    <boxGeometry args={[0.17, 0.09, 0.06]} />
                    <meshStandardMaterial color={NOIR} roughness={0.8} />
                  </mesh>
                </group>
              ))}
              {couleurPince && (
                <group position={[0, -L_PINCE + 0.17, 0]}>
                  <Conteneur couleur={couleurPince} />
                </group>
              )}
            </group>
          </group>
        </group>
      </group>
    </group>
  );
}

// ---------------------------------------------------------------------------
// Eau animee
// ---------------------------------------------------------------------------
function Eau({ position, taille }: { position: [number, number, number]; taille: [number, number] }) {
  const ref = useRef<THREE.Mesh>(null);
  const geo = useMemo(() => new THREE.PlaneGeometry(taille[0], taille[1], 60, 40), [taille]);
  const base = useMemo(() => Float32Array.from(geo.attributes.position.array), [geo]);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = base[i * 3], y = base[i * 3 + 1];
      pos.setZ(i, Math.sin(x * 1.6 + t * 1.3) * 0.015 + Math.cos(y * 2.1 + t * 0.9) * 0.012);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
  });
  return (
    <mesh ref={ref} geometry={geo} position={position} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
      <meshPhysicalMaterial color="#0b4f7a" roughness={0.18} metalness={0.05} clearcoat={0.8} clearcoatRoughness={0.25} />
    </mesh>
  );
}

// ---------------------------------------------------------------------------
// Navire porte-conteneurs
// ---------------------------------------------------------------------------
const ORDRE_EMPLACEMENTS = [0, -1, 1, -2, 2, 0];

function Navire({ etat, ptDepot, angleNavire }: { etat: EtatBras; ptDepot: THREE.Vector3; angleNavire: number }) {
  const groupe = useRef<THREE.Group>(null);
  const derniers = useRef<Map<number, THREE.Vector3>>(new Map());
  const refs = useRef<(THREE.Group | null)[]>([]);
  const charges = etat.conteneurs.charges;
  // Le navire est place le long du rayon : son axe long est perpendiculaire au bras.
  const ry = lacet(angleNavire) + Math.PI / 2;
  const yPont = Y_PRISE - 0.005;

  useFrame(({ clock }, dt) => {
    if (groupe.current) {
      groupe.current.position.y = Math.sin(clock.elapsedTime * 0.9) * 0.012;
      groupe.current.rotation.z = Math.sin(clock.elapsedTime * 0.7) * 0.006;
    }
    refs.current.forEach((g, i) => {
      if (!g) return;
      const cible = new THREE.Vector3(ORDRE_EMPLACEMENTS[i] * 0.6, yPont + C_HAUT / 2 + (i >= 5 ? C_HAUT : 0), 0);
      if (!derniers.current.has(i)) {
        // part du point de depot (en coordonnees du navire)
        const local = g.parent ? g.parent.worldToLocal(ptDepot.clone().setY(yPont + C_HAUT / 2)) : cible.clone();
        derniers.current.set(i, local);
        g.position.copy(local);
      }
      g.position.x = amortir(g.position.x, cible.x, 3, dt);
      g.position.y = amortir(g.position.y, cible.y, 3, dt);
      g.position.z = amortir(g.position.z, cible.z, 3, dt);
    });
    // si le compteur est remis a zero
    for (const k of Array.from(derniers.current.keys())) if (k >= charges) derniers.current.delete(k);
  });

  return (
    <group position={[ptDepot.x, 0, ptDepot.z]} rotation={[0, ry, 0]}>
      <group ref={groupe}>
        {/* Coque */}
        <mesh position={[0, yPont / 2 - 0.12, 0]} castShadow receiveShadow>
          <boxGeometry args={[3.4, yPont + 0.2, 0.9]} />
          <meshStandardMaterial color="#173a78" roughness={0.4} metalness={0.25} />
        </mesh>
        <mesh position={[0, 0.03, 0]}>
          <boxGeometry args={[3.42, 0.09, 0.92]} />
          <meshStandardMaterial color="#b3242a" roughness={0.55} />
        </mesh>
        <mesh position={[0, yPont - 0.06, 0]}>
          <boxGeometry args={[3.42, 0.05, 0.92]} />
          <meshStandardMaterial color="#f0f2f5" roughness={0.5} />
        </mesh>
        <mesh position={[0.15, yPont - 0.015, 0]}>
          <boxGeometry args={[2.9, 0.03, 0.8]} />
          <meshStandardMaterial color="#59616e" roughness={0.8} />
        </mesh>
        {/* Proue */}
        <mesh position={[1.85, yPont / 2 - 0.1, 0]} rotation={[0, 0, 0]} castShadow>
          <cylinderGeometry args={[0.45, 0.45, yPont + 0.16, 3, 1, false, -Math.PI / 6, Math.PI * 2]} />
          <meshStandardMaterial color="#173a78" roughness={0.4} metalness={0.25} />
        </mesh>
        {/* Chateau */}
        <group position={[-1.35, yPont, 0]}>
          <mesh position={[0, 0.3, 0]} castShadow>
            <boxGeometry args={[0.5, 0.6, 0.78]} />
            <meshStandardMaterial color="#f4f5f7" roughness={0.5} />
          </mesh>
          <mesh position={[0, 0.7, 0]} castShadow>
            <boxGeometry args={[0.55, 0.22, 0.9]} />
            <meshStandardMaterial color="#f4f5f7" roughness={0.5} />
          </mesh>
          {[0.15, 0.42].map((y) =>
            [-0.24, -0.08, 0.08, 0.24].map((z) => (
              <mesh key={`${y}${z}`} position={[0.255, y, z]}>
                <boxGeometry args={[0.01, 0.08, 0.09]} />
                <meshStandardMaterial color="#1a2433" emissive="#ffd38a" emissiveIntensity={0.25} />
              </mesh>
            )),
          )}
          <mesh position={[0.276, 0.7, 0]}>
            <boxGeometry args={[0.01, 0.1, 0.8]} />
            <meshStandardMaterial color="#1a2433" emissive="#9fd3ff" emissiveIntensity={0.3} />
          </mesh>
          <mesh position={[-0.05, 1.0, 0]} castShadow>
            <cylinderGeometry args={[0.03, 0.03, 0.4, 8]} />
            <meshStandardMaterial color="#f4f5f7" />
          </mesh>
          <mesh position={[-0.05, 1.12, 0]}>
            <boxGeometry args={[0.04, 0.03, 0.3]} />
            <meshStandardMaterial color="#f4f5f7" />
          </mesh>
        </group>
        {/* Conteneurs charges */}
        {Array.from({ length: charges }, (_, i) => (
          <group key={i} ref={(g) => { refs.current[i] = g; }}>
            <group rotation={[0, 0, 0]}>
              <Conteneur couleur={COULEURS[i % COULEURS.length]} />
            </group>
          </group>
        ))}
      </group>
    </group>
  );
}

// ---------------------------------------------------------------------------
// Quai : convoyeur, capteur ultrason, pile de conteneurs
// ---------------------------------------------------------------------------
function Quai({ etat, ptPrise, angleConteneurs }: { etat: EtatBras; ptPrise: THREE.Vector3; angleConteneurs: number }) {
  // Repere local : +X = vers l'exterieur (dans l'axe du bras), Z = sur le cote.
  const ry = lacet(angleConteneurs);
  const arrive = useRef<THREE.Group>(null);
  const faisceau = useRef<THREE.MeshStandardMaterial>(null);
  const { detectes, limite } = etat.conteneurs;
  const surConvoyeur = etat.phase === "arrive";
  const restants = Math.max(0, limite - detectes);
  const couleurCourante = COULEURS[((etat.conteneurCourant ?? 1) - 1) % COULEURS.length];
  const precedent = useRef(false);

  useFrame(({ clock }, dt) => {
    const g = arrive.current;
    if (g) {
      if (surConvoyeur && !precedent.current) g.position.x = 1.3; // arrive depuis la pile
      g.position.x = amortir(g.position.x, 0, 2.4, dt);
    }
    precedent.current = surConvoyeur;
    if (faisceau.current) {
      const actif = etat.zoneOccupee;
      faisceau.current.opacity = actif ? 0.3 + Math.sin(clock.elapsedTime * 10) * 0.08 : 0.08;
      faisceau.current.color.set(actif ? "#ffb020" : "#5ad1ff");
      faisceau.current.emissive.set(actif ? "#ffb020" : "#5ad1ff");
    }
  });

  return (
    <group position={[ptPrise.x, 0, ptPrise.z]} rotation={[0, ry, 0]}>
      {/* Convoyeur */}
      <RoundedBox args={[1.9, Y_PRISE - 0.02, 0.6]} radius={0.03} smoothness={3} position={[0.55, (Y_PRISE - 0.02) / 2, 0]} castShadow receiveShadow>
        <meshStandardMaterial color="#2a2f38" roughness={0.7} metalness={0.3} />
      </RoundedBox>
      {Array.from({ length: 14 }, (_, i) => (
        <mesh key={i} position={[-0.3 + i * 0.13, Y_PRISE - 0.01, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.028, 0.028, 0.56, 12]} />
          <meshStandardMaterial color="#9aa3ad" metalness={0.8} roughness={0.25} />
        </mesh>
      ))}
      {/* Bandes de securite sur les deux cotes */}
      {[0.301, -0.301].map((z) =>
        Array.from({ length: 12 }, (_, i) => (
          <mesh key={`${z}${i}`} position={[-0.32 + i * 0.16, (Y_PRISE - 0.02) / 2, z]} rotation={[0, z > 0 ? 0 : Math.PI, Math.PI / 4]}>
            <planeGeometry args={[0.07, 0.36]} />
            <meshStandardMaterial color={i % 2 ? "#111" : "#f5c518"} />
          </mesh>
        )),
      )}
      {/* Conteneur arrive */}
      {surConvoyeur && (
        <group ref={arrive} position={[1.3, Y_PRISE + C_HAUT / 2, 0]}>
          <Conteneur couleur={couleurCourante} />
        </group>
      )}
      {/* Capteur HC-SR04, sur le cote, qui regarde le conteneur */}
      <group position={[0, Y_PRISE + 0.12, 0.62]}>
        <mesh position={[0, -(Y_PRISE + 0.12) / 2 + 0.04, 0]}>
          <boxGeometry args={[0.05, Y_PRISE + 0.12, 0.05]} />
          <meshStandardMaterial color="#222" />
        </mesh>
        <mesh position={[0, 0.06, 0]}>
          <boxGeometry args={[0.22, 0.1, 0.02]} />
          <meshStandardMaterial color="#1d5fa8" />
        </mesh>
        {[-0.055, 0.055].map((x) => (
          <mesh key={x} position={[x, 0.06, -0.03]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.035, 0.035, 0.05, 20]} />
            <meshStandardMaterial color="#c9ced6" metalness={0.8} roughness={0.25} />
          </mesh>
        ))}
        <mesh position={[0, 0.03, -0.3]} rotation={[Math.PI / 2, 0, 0]}>
          <coneGeometry args={[0.15, 0.5, 24, 1, true]} />
          <meshStandardMaterial ref={faisceau} transparent opacity={0.08} emissive="#5ad1ff" emissiveIntensity={1.2} color="#5ad1ff" side={THREE.DoubleSide} depthWrite={false} />
        </mesh>
      </group>

      {/* Pile des conteneurs a charger (au bout du convoyeur) */}
      <group position={[2.0, 0, 0]}>
        <mesh position={[0.15, 0.05, 0]} receiveShadow castShadow>
          <boxGeometry args={[1.0, 0.1, 0.9]} />
          <meshStandardMaterial color="#6b4a2e" roughness={0.85} />
        </mesh>
        {Array.from({ length: restants }, (_, i) => {
          const n = detectes + i;
          const col = i % 2, rang = Math.floor(i / 2);
          return (
            <group key={n} position={[0.15, 0.1 + C_HAUT / 2 + rang * (C_HAUT + 0.005), (col - 0.5) * (C_LARGE + 0.05)]}>
              <Conteneur couleur={COULEURS[n % COULEURS.length]} />
            </group>
          );
        })}
      </group>
    </group>
  );
}

// ---------------------------------------------------------------------------
// Lumiere d'alarme (arret d'urgence / buzzer)
// ---------------------------------------------------------------------------
function Gyrophare({ urgence, buzzer }: { urgence: boolean; buzzer: boolean }) {
  const lum = useRef<THREE.PointLight>(null);
  const mat = useRef<THREE.MeshStandardMaterial>(null);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const on = urgence ? (Math.sin(t * 9) > 0 ? 1 : 0.15) : buzzer ? (Math.sin(t * 16) > 0 ? 0.8 : 0.1) : 0;
    if (lum.current) {
      lum.current.intensity = on * 6;
      lum.current.color.set(urgence ? "#ff2a2a" : "#ffb020");
    }
    if (mat.current) {
      mat.current.emissiveIntensity = 0.2 + on * 3;
      mat.current.emissive.set(urgence ? "#ff2a2a" : buzzer ? "#ffb020" : "#552222");
    }
  });
  return (
    <group position={[-0.42, H_BOITIER, 0.36]}>
      <mesh position={[0, 0.06, 0]}>
        <cylinderGeometry args={[0.05, 0.06, 0.12, 20]} />
        <meshStandardMaterial ref={mat} color="#401010" emissive="#552222" transparent opacity={0.95} />
      </mesh>
      <pointLight ref={lum} position={[0, 0.2, 0]} distance={4} intensity={0} />
    </group>
  );
}

// ---------------------------------------------------------------------------
// Scene complete
// ---------------------------------------------------------------------------
export default function Scene3D({ etat }: { etat: EtatBras }) {
  const cfg = etat.config;
  const aCont = cfg.coteConteneurs === "DROITE" ? cfg.angles.baseDroite : cfg.angles.baseGauche;
  const aNav = cfg.coteNavire === "DROITE" ? cfg.angles.baseDroite : cfg.angles.baseGauche;
  const ptPrise = useMemo(() => direction(aCont).multiplyScalar(PORTEE), [aCont]);
  const ptDepot = useMemo(() => direction(aNav).multiplyScalar(PORTEE), [aNav]);

  const dansPince = etat.phase === "saisi" || etat.phase === "transport";
  const couleurPince = dansPince ? COULEURS[((etat.conteneurCourant ?? 1) - 1) % COULEURS.length] : null;

  return (
    <Canvas shadows dpr={[1, 2]} camera={{ position: [0.6, 4.4, 5.4], fov: 40 }} gl={{ antialias: true }}>
      <color attach="background" args={["#070b14"]} />
      <fog attach="fog" args={["#070b14", 10, 22]} />
      <ambientLight intensity={0.35} />
      <directionalLight
        position={[4, 7, 5]}
        intensity={1.6}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-6}
        shadow-camera-right={6}
        shadow-camera-top={6}
        shadow-camera-bottom={-6}
        shadow-bias={-0.0004}
      />
      <directionalLight position={[-5, 4, -3]} intensity={0.5} color="#8fb6ff" />

      <Environment resolution={256}>
        <Lightformer form="rect" intensity={2.2} position={[0, 5, 2]} scale={[8, 2, 1]} rotation-x={Math.PI / 2} />
        <Lightformer form="rect" intensity={1.2} color="#9cc4ff" position={[-5, 2, 1]} scale={[3, 4, 1]} rotation-y={Math.PI / 2} />
        <Lightformer form="rect" intensity={1.0} color="#ffd9a8" position={[5, 2, 1]} scale={[3, 4, 1]} rotation-y={-Math.PI / 2} />
        <Lightformer form="ring" intensity={0.8} position={[0, 3, -6]} scale={3} />
      </Environment>

      <group position={[0, -0.6, 0]}>
        {/* Sol */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.08, 0]} receiveShadow>
          <planeGeometry args={[40, 40]} />
          <meshStandardMaterial color="#0b1220" roughness={0.95} />
        </mesh>
        <gridHelper args={[40, 80, "#18304f", "#101d31"]} position={[0, -0.07, 0]} />
        {/* Plateau en bois sous le bras et le quai */}
        <mesh position={[ptPrise.x * 0.55, 0.0, ptPrise.z * 0.55 + 0.3]} rotation={[0, lacet(aCont), 0]} receiveShadow>
          <boxGeometry args={[5.4, 0.04, 3.4]} />
          <meshStandardMaterial color="#5a3e27" roughness={0.8} />
        </mesh>
        <Eau position={[ptDepot.x * 1.15, -0.03, ptDepot.z * 1.15]} taille={[7, 8]} />
        <Bras etat={etat} couleurPince={couleurPince} />
        <Gyrophare urgence={etat.urgence} buzzer={etat.buzzer} />
        <Quai etat={etat} ptPrise={ptPrise} angleConteneurs={aCont} />
        <Navire etat={etat} ptDepot={ptDepot} angleNavire={aNav} />
        <ContactShadows position={[0, 0.03, 0]} opacity={0.55} scale={12} blur={2.4} far={3} />
      </group>

      <OrbitControls
        target={[0, 0.3, -1.1]}
        enablePan={false}
        minDistance={4}
        maxDistance={11}
        minPolarAngle={0.35}
        maxPolarAngle={1.35}
        enableDamping
      />
    </Canvas>
  );
}
