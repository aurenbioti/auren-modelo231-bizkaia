@echo off
cd /d "%~dp0"
echo ATENCION: envios REALES habilitados (PresentationType = Normal).
set PERMITIR_NORMAL=1
if not exist node_modules ( call npm install )
start "" http://localhost:8231
node server.js
pause
