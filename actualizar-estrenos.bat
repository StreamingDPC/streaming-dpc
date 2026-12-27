@echo off
chcp 65001 >nul
title Streaming DPC - Gestor Visual de Estrenos
cd /d "%~dp0"
echo =================================================================
echo   Iniciando Gestor Visual de Estrenos - Streaming DPC...
echo   (Se abrira en tu navegador. NO cierres esta ventana mientras lo usas)
echo =================================================================
powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort 3120 -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }"
timeout /t 1 /nobreak >nul
start "" http://127.0.0.1:3120
node estrenos-ui-server.js
pause
