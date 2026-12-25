@echo off
chcp 65001 >nul
title Wastra Video
cd /d "%~dp0"
if "%~1"=="buka" goto buka

where node >nul 2>nul || (echo Node.js belum terpasang. Unduh versi 22.18 atau lebih baru dari https://nodejs.org & pause & exit /b 1)
where ffmpeg >nul 2>nul || (echo FFmpeg belum terpasang. Jalankan: winget install Gyan.FFmpeg & pause & exit /b 1)

rem Editor sudah menyala: cukup buka jendelanya.
curl -s -o nul --max-time 2 http://127.0.0.1:3600/api/health && (call :buka & exit /b 0)

if not exist node_modules (
  echo Memasang komponen, hanya sekali di awal...
  call npm install || (pause & exit /b 1)
)
rem Tampilan dibuat saat pertama kali, lalu dibuat ulang setiap kali kodenya berubah.
node scripts\web-current.ts || (
  echo Menyiapkan tampilan terbaru...
  call npm run build || (pause & exit /b 1)
)

echo.
echo Biarkan jendela ini terbuka selama mengedit. Tutup jendela ini untuk mematikan editor.
echo.
rem Jendela aplikasi sendiri (Edge selalu ada di Windows 11); bila gagal, buka di browser biasa.
start "" /b cmd /c ""%~f0" buka"
node server/index.ts
pause
exit /b

:buka
rem Tunggu sampai editor siap (paling lama sekitar 30 detik), baru buka jendelanya.
for /l %%i in (1,1,30) do (
  curl -s -o nul --max-time 2 http://127.0.0.1:3600/api/health && goto jendela
  ping -n 2 127.0.0.1 >nul
)
:jendela
start "" msedge --app=http://127.0.0.1:3600 --start-maximized 2>nul || start "" http://127.0.0.1:3600
exit /b 0
