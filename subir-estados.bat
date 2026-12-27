@echo off
chcp 65001 >nul
title Streaming DPC - Publicador Visual de Estados WhatsApp
cd /d "%~dp0"
echo =================================================================
echo   Iniciando Publicador Visual de Estados WhatsApp - Streaming DPC...
echo   (Se abrira en tu navegador. NO cierres esta ventana mientras lo usas)
echo =================================================================
powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort 3120 -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }"
timeout /t 1 /nobreak >nul
start "" http://127.0.0.1:3120/#whatsapp
node estrenos-ui-server.js
pause
