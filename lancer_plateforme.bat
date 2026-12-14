@echo off
REM ==================================================================
REM  Plateforme web du bras robotique - lancement en un double-clic
REM  1re fois : installe Python (venv) + construit le site (5-10 min)
REM  Ensuite  : demarre en quelques secondes et ouvre le navigateur
REM
REM  Options : lancer_plateforme.bat --sim        (demarre en simulation)
REM            lancer_plateforme.bat --port COM5  (se connecte a la carte)
REM ==================================================================
chcp 65001 >nul
cd /d "%~dp0"

REM ---------- 1) Environnement Python ----------
if not exist ".venv\Scripts\python.exe" (
    echo [1/3] Creation de l'environnement Python...
    py -3 -m venv .venv 2>nul || python -m venv .venv
    if not exist ".venv\Scripts\python.exe" (
        echo ERREUR : Python est introuvable. Installez Python 3.10, 3.11 ou 3.12 depuis python.org
        echo          en cochant "Add python.exe to PATH".
        pause
        exit /b 1
    )
)
if not exist ".venv\.installe" (
    echo [1/3] Installation des modules Python ^(FastAPI, pyserial, MediaPipe, OpenCV^)...
    ".venv\Scripts\python.exe" -m pip install --upgrade pip
    ".venv\Scripts\python.exe" -m pip install -r plateforme\backend\requirements.txt || (pause & exit /b 1)
    echo ok> ".venv\.installe"
)

REM ---------- 2) Site web (Next.js) ----------
if not exist "plateforme\web\out\index.html" (
    echo [2/3] Construction du site web ^(Node.js necessaire^)...
    where npm >nul 2>nul || (
        echo ERREUR : Node.js est introuvable. Installez la version LTS depuis nodejs.org
        pause
        exit /b 1
    )
    pushd plateforme\web
    call npm install || (popd & pause & exit /b 1)
    call npm run build || (popd & pause & exit /b 1)
    popd
)

REM ---------- 3) Demarrage ----------
echo [3/3] Demarrage de la plateforme : http://localhost:8000
echo       (la fenetre est reduite dans la barre des taches ; fermez-la pour tout arreter)
start "Bras robotique - serveur" /min cmd /c ""%~dp0.venv\Scripts\python.exe" "%~dp0plateforme\backend\server.py" %* || pause"
timeout /t 2 >nul
exit /b 0
