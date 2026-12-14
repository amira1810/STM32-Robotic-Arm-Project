
// ==================================================
//                  LIBRARIES
// ==================================================

#include <Servo.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <stdlib.h>
#include <stdio.h>
#include <string.h>

// ==================================================
//                  CONFIGURATION
// ==================================================

// Change the limit here
const int LIMITE_CONTENEURS = 5;

// LCD
LiquidCrystal_I2C lcd(0x27, 16, 2);

// Pins
#define PIN_TRIG   PB0
#define PIN_ECHO   PB1
#define PIN_BUZZER PB8
#define PIN_LED    PC13

// ==================================================
//                  SERVO SETTINGS
// ==================================================

const int baseDroite = 30;
const int baseGauche = 150;

const int epauleHaute = 90;
const int epauleBasse = 50;

const int pinceOuverte = 100;
const int pinceFermee = 20;

// ==================================================
//               SENSOR SETTINGS
// ==================================================

const float distanceMin = 10.0;
const float distanceMax = 20.0;

// HC-SR04 minimum recommended trigger interval
const unsigned long intervalleMesure = 70;

// Timeout in microseconds
const unsigned long timeoutEcho = 3000;

// LCD refresh interval
const unsigned long intervalleLCD = 150;

// Arret d'urgence (commande ESTOP du PC)
bool arretUrgence = false;

// ==================================================
//                  SERVO STRUCTURE
// ==================================================

struct Axe {

    const char *nom;

    uint8_t pinServo;
    uint8_t pinBouton;

    int angle1;
    int angle2;

    unsigned long intervalle;

    Servo servo;

    int angle;
    int cible;

    bool prochain1;

    int derniereLecture;
    int etatStable;

    unsigned long dernierChangement;
    unsigned long dernierPas;

    // Liaison PC
    unsigned long dernierAppuiBouton;
    bool parBouton;

    void initialiser() {

        pinMode(pinBouton, INPUT_PULLUP);

        angle = (angle1 + angle2) / 2;
        cible = angle;

        prochain1 = true;

        derniereLecture = digitalRead(pinBouton);
        etatStable = derniereLecture;

        dernierChangement = 0;
        dernierPas = 0;

        dernierAppuiBouton = 0;
        parBouton = false;
    }

    // Nouvelle cible (bouton ou PC) + message @MOVE pour la plateforme
    void allerVers(int nouvelleCible, bool depuisBouton) {

        if (!servo.attached()) {

            servo.attach(pinServo);
            servo.write(angle);
        }

        parBouton = depuisBouton;

        // garde la bascule du bouton synchronisee
        if (nouvelleCible == angle1) {
            prochain1 = false;
        } else if (nouvelleCible == angle2) {
            prochain1 = true;
        }

        cible = nouvelleCible;

        if (angle == cible) {

            Serial.print("@DONE ");
            Serial.print(nom);
            Serial.print(' ');
            Serial.println(angle);
            return;
        }

        Serial.print("@MOVE ");
        Serial.print(nom);
        Serial.print(' ');
        Serial.print(angle);
        Serial.print(' ');
        Serial.print(cible);
        Serial.println(depuisBouton ? " BTN" : " PC");
    }

    void arreter() {

        if (angle != cible) {

            cible = angle;

            Serial.print("@DONE ");
            Serial.print(nom);
            Serial.print(' ');
            Serial.println(angle);
        }
    }

    void mettreAJour(unsigned long maintenant) {

        // Read button
        int lecture = digitalRead(pinBouton);

        // Debouncing
        if (lecture != derniereLecture) {

            derniereLecture = lecture;
            dernierChangement = maintenant;
        }

        if (lecture != etatStable &&
            maintenant - dernierChangement >= 30) {

            etatStable = lecture;

            // Button pressed (ignore pendant l'arret d'urgence)
            if (etatStable == LOW && !arretUrgence) {

                int nouvelleCible = prochain1 ? angle1 : angle2;

                dernierAppuiBouton = maintenant;

                Serial.print("@BTN ");
                Serial.print(nom);
                Serial.print(' ');
                Serial.println(nouvelleCible);

                allerVers(nouvelleCible, true);
            }
        }

        // Non-blocking servo movement
        if (angle != cible &&
            maintenant - dernierPas >= intervalle) {

            dernierPas = maintenant;

            angle += (cible > angle) ? 1 : -1;

            servo.write(angle);

            if (angle == cible) {

                parBouton = false;

                Serial.print("@DONE ");
                Serial.print(nom);
                Serial.print(' ');
                Serial.println(angle);
            }
        }
    }

    bool enMouvement() {

        return angle != cible;
    }
};

// ==================================================
//                  SERVO OBJECTS
// ==================================================

Axe base;
Axe epaule;
Axe pince;

// ==================================================
//                SERVO CONFIGURATION
// ==================================================

void configurer(
    Axe &a,
    const char *nom,
    uint8_t pinServo,
    uint8_t pinBouton,
    int angle1,
    int angle2,
    unsigned long intervalle
) {

    a.nom = nom;

    a.pinServo = pinServo;
    a.pinBouton = pinBouton;

    a.angle1 = angle1;
    a.angle2 = angle2;

    a.intervalle = intervalle;

    a.initialiser();
}

// ==================================================
//              CONTAINER MANAGEMENT
// ==================================================

int nombreConteneurs = 0;

bool objetDetecte = false;

float distanceActuelle = -1;

int compteurPresent = 0;
int compteurAbsent = 0;

unsigned long derniereMesure = 0;
unsigned long dernierAffichageLCD = 0;

// ==================================================
//                  BUZZER
// ==================================================

bool buzzerActif = false;

unsigned long finConfirmation = 0;

const unsigned long dureeConfirmation = 180;

bool affichageForce = true;

// ==================================================
//                LCD FUNCTIONS
// ==================================================

void afficherLigne(byte ligne, const char *message) {

    lcd.setCursor(0, ligne);

    lcd.print(message);

    int longueur = strlen(message);

    for (int i = longueur; i < 16; i++) {

        lcd.print(' ');
    }
}

void afficherLCD() {

    char ligne1[17];
    char ligne2[17];

    // Always display the final counter
    snprintf(
        ligne1,
        sizeof(ligne1),
        "C:%d/%d %s",
        nombreConteneurs,
        LIMITE_CONTENEURS,
        nombreConteneurs >= LIMITE_CONTENEURS
            ? "DONE"
            : "RUN"
    );

    afficherLigne(0, ligne1);

    // Distance and buzzer status
    if (distanceActuelle < 0) {

        snprintf(
            ligne2,
            sizeof(ligne2),
            "D:--.-cm B:%s",
            buzzerActif ? "ON" : "OFF"
        );

    } else {

        // %f ne marche pas avec snprintf sur STM32 (chaine vide) :
        // on affiche la distance avec des entiers.
        int dixiemes = (int)(distanceActuelle * 10.0f + 0.5f);

        snprintf(
            ligne2,
            sizeof(ligne2),
            "D:%d.%dcm B:%s",
            dixiemes / 10,
            dixiemes % 10,
            buzzerActif ? "ON" : "OFF"
        );
    }

    afficherLigne(1, ligne2);
}

// ==================================================
//               ULTRASONIC SENSOR
// ==================================================

float mesurerDistance() {

    digitalWrite(PIN_TRIG, LOW);
    delayMicroseconds(2);

    digitalWrite(PIN_TRIG, HIGH);
    delayMicroseconds(10);

    digitalWrite(PIN_TRIG, LOW);

    // Short timeout to reduce blocking
    unsigned long duree = pulseIn(
        PIN_ECHO,
        HIGH,
        timeoutEcho
    );

    if (duree == 0) {

        return -1;
    }

    return duree * 0.0343 / 2.0;
}

// ==================================================
//              CONTAINER DETECTION
// ==================================================

void majDetection(unsigned long maintenant) {

    // Measure every 70 ms
    if (maintenant - derniereMesure < intervalleMesure) {

        return;
    }

    derniereMesure = maintenant;

    float d = mesurerDistance();

    distanceActuelle = d;

    // Print distance immediately after measurement
    if (d < 0) {

        Serial.println("Distance: NO ECHO");

    } else {

        Serial.print("Distance: ");
        Serial.print(d, 1);
        Serial.println(" cm");
    }

    // ==============================================
    //          OBJECT INSIDE DETECTION ZONE
    // ==============================================

    if (d >= distanceMin && d <= distanceMax) {

        compteurAbsent = 0;

        if (compteurPresent < 3) {

            compteurPresent++;
        }

        // 3 consecutive measurements
        if (compteurPresent >= 3 && !objetDetecte) {

            objetDetecte = true;

            // Count the object
            if (nombreConteneurs < LIMITE_CONTENEURS) {

                nombreConteneurs++;

                // Confirmation beep, including final object
                finConfirmation =
                    millis() + dureeConfirmation;

                affichageForce = true;

                Serial.println("-----------------------");

                Serial.print("CONTAINER DETECTED: ");

                Serial.println(nombreConteneurs);

                Serial.print("@CONT ");
                Serial.print(nombreConteneurs);
                Serial.print(' ');
                Serial.println(LIMITE_CONTENEURS);

                Serial.print("PROGRESS: ");

                Serial.print(nombreConteneurs);

                Serial.print("/");

                Serial.println(LIMITE_CONTENEURS);

                if (nombreConteneurs == LIMITE_CONTENEURS) {

                    Serial.println("LIMIT REACHED!");

                    Serial.println("@FULL");

                    Serial.println("COUNTING COMPLETED.");
                }

                Serial.println("-----------------------");
            }
        }
    }

    // ==============================================
    //          OBJECT OUTSIDE DETECTION ZONE
    // ==============================================

    else {

        compteurPresent = 0;

        if (compteurAbsent < 3) {

            compteurAbsent++;
        }

        // Re-arm detection after object leaves
        if (compteurAbsent >= 3) {

            if (objetDetecte) {

                Serial.println("@CLEAR");
            }

            objetDetecte = false;
        }
    }
}

// ==================================================
//                  BUZZER MANAGEMENT
// ==================================================

void majBuzzer(unsigned long maintenant) {

    bool confirmation =
        (long)(maintenant - finConfirmation) < 0;

    bool detection =
        objetDetecte &&
        nombreConteneurs < LIMITE_CONTENEURS;

    // Confirmation beep OR continuous detection buzzer
    buzzerActif = confirmation || detection;

    digitalWrite(
        PIN_BUZZER,
        buzzerActif ? HIGH : LOW
    );
}

// ==================================================
//            LIAISON SERIE AVEC LE PC
// ==================================================

// Les boutons sont prioritaires : commandes du PC ignorees pendant 2 s
const unsigned long LOCKOUT_PC_MS = 2000;

unsigned long dernierEnvoiPos = 0;

void envoyerPositions() {

    Serial.print("@POS ");
    Serial.print(base.angle);
    Serial.print(' ');
    Serial.print(epaule.angle);
    Serial.print(' ');
    Serial.println(pince.angle);
}

void envoyerEtat() {

    Serial.print("@STATE ");
    Serial.print(base.angle);
    Serial.print(' ');
    Serial.print(epaule.angle);
    Serial.print(' ');
    Serial.print(pince.angle);
    Serial.print(' ');
    Serial.print(nombreConteneurs);
    Serial.print(' ');
    Serial.print(LIMITE_CONTENEURS);
    Serial.print(' ');
    Serial.println(arretUrgence ? 1 : 0);
}

bool boutonRecent(Axe &a, unsigned long maintenant) {

    if (a.dernierAppuiBouton != 0 &&
        maintenant - a.dernierAppuiBouton < LOCKOUT_PC_MS) {
        return true;
    }

    return a.parBouton && a.enMouvement();
}

void repondre(const char *type, const char *cmd) {

    Serial.print(type);
    Serial.print(' ');
    Serial.println(cmd);
}

void traiterCommande(const char *cmd, unsigned long maintenant) {

    if (strcmp(cmd, "PING") == 0)   { Serial.println("@PONG"); return; }
    if (strcmp(cmd, "STATUS") == 0) { envoyerEtat(); return; }

    if (strcmp(cmd, "ESTOP") == 0) {
        arretUrgence = true;
        base.arreter();
        epaule.arreter();
        pince.arreter();
        Serial.println("@ESTOP");
        return;
    }

    if (strcmp(cmd, "RESUME") == 0) {
        arretUrgence = false;
        Serial.println("@RESUME");
        return;
    }

    if (strcmp(cmd, "RESET") == 0) {
        nombreConteneurs = 0;
        objetDetecte = false;
        compteurPresent = 0;
        affichageForce = true;
        Serial.println("@RESET");
        return;
    }

    bool connue =
        strcmp(cmd, "BASE_RIGHT") == 0 || strcmp(cmd, "BASE_LEFT") == 0 ||
        strcmp(cmd, "ARM_UP") == 0     || strcmp(cmd, "ARM_DOWN") == 0 ||
        strcmp(cmd, "GRIP_OPEN") == 0  || strcmp(cmd, "GRIP_CLOSE") == 0 ||
        strcmp(cmd, "STOP") == 0;

    if (!connue) {
        repondre("@ERR", cmd);
        return;
    }

    if (arretUrgence ||
        boutonRecent(base, maintenant) ||
        boutonRecent(epaule, maintenant) ||
        boutonRecent(pince, maintenant)) {
        repondre("@LOCK", cmd);
        return;
    }

    if      (strcmp(cmd, "BASE_RIGHT") == 0) base.allerVers(baseDroite, false);
    else if (strcmp(cmd, "BASE_LEFT")  == 0) base.allerVers(baseGauche, false);
    else if (strcmp(cmd, "ARM_UP")     == 0) epaule.allerVers(epauleHaute, false);
    else if (strcmp(cmd, "ARM_DOWN")   == 0) epaule.allerVers(epauleBasse, false);
    else if (strcmp(cmd, "GRIP_OPEN")  == 0) pince.allerVers(pinceOuverte, false);
    else if (strcmp(cmd, "GRIP_CLOSE") == 0) pince.allerVers(pinceFermee, false);
    else {
        // STOP : seulement les mouvements lances par le PC
        if (!base.parBouton) base.arreter();
        if (!epaule.parBouton) epaule.arreter();
        if (!pince.parBouton) pince.arreter();
    }

    repondre("@ACK", cmd);
}

// Lecture non bloquante : on ne lit que ce qui est deja arrive
void lireSerie(unsigned long maintenant) {

    static char tampon[24];
    static uint8_t n = 0;

    while (Serial.available() > 0) {

        char c = Serial.read();

        if (c == '\r') {
            continue;
        }

        if (c == '\n') {

            tampon[n] = '\0';

            if (n > 0) {
                traiterCommande(tampon, maintenant);
            }

            n = 0;

        } else if (n < sizeof(tampon) - 1) {

            if (c >= 'a' && c <= 'z') {
                c = c - 'a' + 'A';
            }

            tampon[n++] = c;

        } else {

            n = 0;   // ligne trop longue : jetee
        }
    }
}

// ==================================================
//                       SETUP
// ==================================================

void setup() {

    Serial.begin(115200);

    // I2C configuration
    Wire.setSDA(PB7);
    Wire.setSCL(PB6);

    Wire.begin();

    // LCD
    lcd.init();
    lcd.backlight();

    afficherLigne(0, "BRAS ROBOTIQUE");
    afficherLigne(1, "INITIALISATION");

    // Ultrasonic sensor
    pinMode(PIN_TRIG, OUTPUT);
    digitalWrite(PIN_TRIG, LOW);

    pinMode(PIN_ECHO, INPUT);

    // Buzzer
    pinMode(PIN_BUZZER, OUTPUT);
    digitalWrite(PIN_BUZZER, LOW);

    // LED (active LOW)
    pinMode(PIN_LED, OUTPUT);
    digitalWrite(PIN_LED, HIGH);

    // Configure servos
    configurer(
        base,
        "BASE",
        PA2,
        PB12,
        baseDroite,
        baseGauche,
        25
    );

    configurer(
        epaule,
        "EPAULE",
        PA3,
        PB13,
        epauleHaute,
        epauleBasse,
        25
    );

    configurer(
        pince,
        "PINCE",
        PA1,
        PB14,
        pinceOuverte,
        pinceFermee,
        10
    );

    // Initialize counter
    nombreConteneurs = 0;

    Serial.println();
    Serial.println("==========================");

    Serial.println("ROBOTIC ARM SYSTEM");

    Serial.print("CONTAINER LIMIT: ");

    Serial.println(LIMITE_CONTENEURS);

    Serial.println("SYSTEM READY!");

    Serial.print("@READY ");
    Serial.println(LIMITE_CONTENEURS);

    envoyerEtat();

    Serial.println("==========================");

    afficherLCD();
}

// ==================================================
//                        LOOP
// ==================================================

void loop() {

    unsigned long maintenant = millis();

    // ==============================================
    //            COMMANDES DU PC (SERIE)
    // ==============================================

    lireSerie(maintenant);

    // ==============================================
    //              BUTTONS AND SERVOS
    // ==============================================

    base.mettreAJour(maintenant);

    epaule.mettreAJour(maintenant);

    pince.mettreAJour(maintenant);

    // ==============================================
    //              DISTANCE AND COUNTING
    // ==============================================

    majDetection(maintenant);

    // ==============================================
    //                  BUZZER
    // ==============================================

    majBuzzer(millis());

    // ==============================================
    //                    LED
    // ==============================================

    bool bouge =
        base.enMouvement() ||
        epaule.enMouvement() ||
        pince.enMouvement();

    digitalWrite(
        PIN_LED,
        bouge ? LOW : HIGH
    );

    // Angles pour la vue 3D : 10 fois par seconde pendant un mouvement
    if (bouge && millis() - dernierEnvoiPos >= 100) {

        dernierEnvoiPos = millis();
        envoyerPositions();
    }

    // ==============================================
    //                 LCD REFRESH
    // ==============================================

    maintenant = millis();

    if (affichageForce ||
        maintenant - dernierAffichageLCD >= intervalleLCD) {

        afficherLCD();

        dernierAffichageLCD = maintenant;

        affichageForce = false;
    }
}
