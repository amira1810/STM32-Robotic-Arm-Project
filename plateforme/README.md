# Plateforme web du bras robotique

Interface de supervision pour la présentation : le bras en 3D, le choix **Boutons / Caméra / Auto**,
la caméra directement dans la page, l'état du bras en direct et le moniteur série. Aucun terminal à montrer.

![Aperçu de la plateforme](docs/apercu.png)

```
Navigateur (http://localhost:8000)          Serveur Python (plateforme/backend)            Carte STM32
  Site Next.js + 3D  <── WebSocket ──>  FastAPI : état, journal, cycle auto  <── USB série ──>  projet.ino
  Image caméra       <── MJPEG ──────   Caméra + MediaPipe (hand_gestures.py)                  (115200 baud)
                                        ou STM32 simulé (mode Simulation)
```

- La caméra est lue **par Python** avec le même code que `hand-gestures-system/hand_gestures.py`
  (DirectShow sous Windows, celui qui marche sur ton PC). Le navigateur reçoit seulement l'image annotée.
- Le **mode Simulation** remplace la carte par un STM32 virtuel qui parle exactement le même protocole :
  on peut faire toute la démo sans la carte.

## Installation sous Windows (une seule fois)

1. **Python 3.10, 3.11 ou 3.12** : <https://www.python.org/downloads/> — cocher *Add python.exe to PATH*.
2. **Node.js LTS** : <https://nodejs.org/> (seulement pour construire le site).
3. Téléverser le nouveau **`projet.ino`** sur la Black Pill avec l'Arduino IDE (comme d'habitude).

## Lancer la plateforme

Double-cliquer sur **`lancer_plateforme.bat`** (à la racine du repo).

- La 1re fois, il installe les modules Python et construit le site (5 à 10 minutes, Internet nécessaire).
- Ensuite il démarre en quelques secondes et ouvre **http://localhost:8000** dans le navigateur.
- La fenêtre du serveur est réduite dans la barre des tâches. La fermer arrête tout.
- Astuce présentation : appuyer sur **F11** dans le navigateur pour le plein écran.

Dans la page :

1. En haut, choisir le port de la carte (ex. `COM5`) **ou** « Simulation (sans carte) », puis **Connecter**.
   Fermer le moniteur série de l'Arduino IDE avant : un seul programme peut utiliser le port.
2. Choisir le mode :
   - **Boutons** : les 3 boutons physiques de la carte (toujours prioritaires) + des commandes à l'écran.
   - **Caméra** : la webcam s'ouvre dans la page, les doigts pilotent le bras (0 = fermer la pince,
     1 = monter, 2 = descendre, 3 = gauche, 4 = droite, 5 = ouvrir). Gardez le geste une demi-seconde : le bras finit son mouvement même si la main sort ensuite de l'image.
   - **Auto** : chaque conteneur détecté par le capteur est pris et chargé sur le navire tout seul.
3. Le panneau **État du bras** raconte tout en direct : « Bouton épaule appuyé : le bras monte »,
   « Conteneur n°1 est arrivé devant le capteur, il faut maintenant le prendre »,
   « Transport du conteneur n°1 vers le navire en cours... », « Conteneur n°1 déposé sur le navire ».
4. Le **Moniteur série** affiche tout ce que la carte envoie (les lignes `Distance: 14.2 cm` du capteur, comme dans l'Arduino IDE, les conteneurs `@CONT`...)
   et permet de taper une commande (`PING`, `STATUS`, `ARM_UP`...).
5. **Arrêt d'urgence** (bouton rouge) : tous les moteurs s'arrêtent, boutons et PC bloqués,
   jusqu'à **Reprendre**. Le bouton ↺ remet le compteur de conteneurs à zéro.

En simulation, le bouton **« Faire arriver un conteneur »** imite le capteur ultrason, et les 3 gros
boutons jaunes imitent les boutons physiques.

## Réglages

- `plateforme/backend/config.py` : angles (copiés de `projet.ino`), limite de conteneurs, et **de quel
  côté sont les conteneurs et le navire** (`COTE_CONTENEURS = "DROITE"`, `COTE_NAVIRE = "GAUCHE"`).
  Si sur la maquette c'est l'inverse, échanger les deux valeurs : la 3D et le cycle auto suivent.
- Après une modification du site (`plateforme/web`), supprimer le dossier `plateforme/web/out`
  puis relancer `lancer_plateforme.bat` pour reconstruire.

## Lancer à la main (développement)

```bat
:: Serveur (depuis la racine du repo)
.venv\Scripts\python plateforme\backend\server.py --sim        :: ou --port COM5

:: Site en mode développement (rechargement automatique), dans un 2e terminal
cd plateforme\web
npm install
npm run dev        :: puis ouvrir http://localhost:3000
```

## Problèmes fréquents

| Problème | Solution |
|---|---|
| « Impossible d'ouvrir COM5 » | Fermer le moniteur série Arduino, vérifier le port dans le Gestionnaire de périphériques. |
| Le port n'apparaît pas | Cliquer sur la liste des ports (elle se rafraîchit), rebrancher le câble USB. |
| « Impossible d'ouvrir la caméra 0 » | Fermer Teams/Zoom/Caméra, essayer « Caméra 1 » dans le panneau Caméra. |
| Commande « ignorée : un bouton physique a la priorité » | Normal : après un appui sur un bouton, le PC est ignoré pendant 2 s. |
| La page reste sur « Connexion au serveur du bras... » | La fenêtre du serveur a été fermée : relancer `lancer_plateforme.bat`. |
