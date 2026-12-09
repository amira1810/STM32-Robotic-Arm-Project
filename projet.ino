
/*
  BRAS ROBOTIQUE - STM32F411 BLACK PILL

  BASE + EPAULE + PINCE
  HC-SR04 + BUZZER + LCD I2C

  NON-BLOCKING VERSION
*/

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

// ==================================================
//                  SERVO STRUCTURE
// ==================================================

struct Axe {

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

    void initialiser() {

        pinMode(pinBouton, INPUT_PULLUP);

        angle = (angle1 + angle2) / 2;
        cible = angle;

        prochain1 = true;

        derniereLecture = digitalRead(pinBouton);
        etatStable = derniereLecture;

        dernierChangement = 0;
        dernierPas = 0;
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

            // Button pressed
            if (etatStable == LOW) {

                cible = prochain1 ? angle1 : angle2;

                prochain1 = !prochain1;

                if (!servo.attached()) {

                    servo.attach(pinServo);
                    servo.write(angle);
                }
            }
        }

        // Non-blocking servo movement
        if (angle != cible &&
            maintenant - dernierPas >= intervalle) {

            dernierPas = maintenant;

            angle += (cible > angle) ? 1 : -1;

            servo.write(angle);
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
    uint8_t pinServo,
    uint8_t pinBouton,
    int angle1,
    int angle2,
    unsigned long intervalle
) {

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

        snprintf(
            ligne2,
            sizeof(ligne2),
            "D:%.1fcm B:%s",
            distanceActuelle,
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

                Serial.print("PROGRESS: ");

                Serial.print(nombreConteneurs);

                Serial.print("/");

                Serial.println(LIMITE_CONTENEURS);

                if (nombreConteneurs == LIMITE_CONTENEURS) {

                    Serial.println("LIMIT REACHED!");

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
        PA2,
        PB12,
        baseDroite,
        baseGauche,
        25
    );

    configurer(
        epaule,
        PA3,
        PB13,
        epauleHaute,
        epauleBasse,
        25
    );

    configurer(
        pince,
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

    Serial.println("==========================");

    afficherLCD();
}

// ==================================================
//                        LOOP
// ==================================================

void loop() {

    unsigned long maintenant = millis();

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
