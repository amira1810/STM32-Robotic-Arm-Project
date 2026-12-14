"""
Reglages de la plateforme. Ils doivent correspondre a projet.ino.
"""

# Port HTTP de la plateforme (http://localhost:8000)
HTTP_HOST = "127.0.0.1"
HTTP_PORT = 8000

# Liaison serie (meme valeur que Serial.begin dans le .ino)
SERIAL_BAUD = 115200

LIMITE_CONTENEURS = 5

# Angles des servos (copies de projet.ino)
BASE_DROITE = 30
BASE_GAUCHE = 150
EPAULE_HAUTE = 90
EPAULE_BASSE = 50
PINCE_OUVERTE = 100
PINCE_FERMEE = 20

# Position de depart (projet.ino : chaque axe au milieu de ses deux positions)
DEPART = {
    "BASE": (BASE_DROITE + BASE_GAUCHE) // 2,
    "EPAULE": (EPAULE_HAUTE + EPAULE_BASSE) // 2,
    "PINCE": (PINCE_OUVERTE + PINCE_FERMEE) // 2,
}

# Vitesse des servos en ms par degre (projet.ino)
VITESSE_MS = {"BASE": 25, "EPAULE": 25, "PINCE": 10}

# De quel cote sont les conteneurs et le navire.
# "DROITE" = base a BASE_DROITE (30), "GAUCHE" = base a BASE_GAUCHE (150).
COTE_CONTENEURS = "DROITE"
COTE_NAVIRE = "GAUCHE"

# Commande -> (axe, angle cible)
COMMANDES = {
    "BASE_RIGHT": ("BASE", BASE_DROITE),
    "BASE_LEFT": ("BASE", BASE_GAUCHE),
    "ARM_UP": ("EPAULE", EPAULE_HAUTE),
    "ARM_DOWN": ("EPAULE", EPAULE_BASSE),
    "GRIP_OPEN": ("PINCE", PINCE_OUVERTE),
    "GRIP_CLOSE": ("PINCE", PINCE_FERMEE),
}

# Positions 1 et 2 de chaque axe (bascule du bouton physique)
POSITIONS = {
    "BASE": (BASE_DROITE, BASE_GAUCHE),
    "EPAULE": (EPAULE_HAUTE, EPAULE_BASSE),
    "PINCE": (PINCE_OUVERTE, PINCE_FERMEE),
}


def angle_cote(cote):
    return BASE_DROITE if cote == "DROITE" else BASE_GAUCHE


def commande_cote(cote):
    return "BASE_RIGHT" if cote == "DROITE" else "BASE_LEFT"


# Cycle automatique : prendre le conteneur et le poser sur le navire
def cycle_automatique():
    return [
        ("GRIP_OPEN", "Ouverture de la pince"),
        (commande_cote(COTE_CONTENEURS), "Rotation vers les conteneurs"),
        ("ARM_DOWN", "Descente vers le conteneur"),
        ("GRIP_CLOSE", "Saisie du conteneur"),
        ("ARM_UP", "Levage du conteneur"),
        (commande_cote(COTE_NAVIRE), "Transport vers le navire"),
        ("ARM_DOWN", "Descente sur le navire"),
        ("GRIP_OPEN", "Dépôt du conteneur"),
        ("ARM_UP", "Remontée du bras"),
        (commande_cote(COTE_CONTENEURS), "Retour en position d'attente"),
    ]
