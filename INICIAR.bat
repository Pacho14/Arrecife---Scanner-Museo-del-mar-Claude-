@echo off
chcp 65001 >nul
title Arrecife Scanner
echo.
echo    ╭──────────────────────────────────────────────╮
echo    │    ARRECIFE · Scanner AR Dinamico            │
echo    ╰──────────────────────────────────────────────╯
echo.

cd /d "%~dp0"

if not exist node_modules (
    echo  [!] Dependencias no encontradas. Instalando...
    call npm install
    if errorlevel 1 (
        echo.
        echo  [!] Error instalando dependencias. Verifica que Node.js este instalado.
        pause
        exit /b 1
    )
)

echo  Iniciando servidor en http://localhost:3000
echo  Scanner :  http://localhost:3000/
echo  Arrecife:  http://localhost:3000/reef
echo  QR Codes:  http://localhost:3000/qr
echo.

start "" "http://localhost:3000/"
timeout /t 2 /nobreak >nul
start "" "http://localhost:3000/reef"

node server.js

pause
