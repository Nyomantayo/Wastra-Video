@echo off
chcp 65001 >nul
title Wastra Video
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js belum terpasang. Unduh versi 22.18 atau lebih baru dari https://nodejs.org & pause & exit /b 1)
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=18)?0:1)" || (echo Node.js di komputer ini terlalu lama. Unduh versi terbaru dari https://nodejs.org & pause & exit /b 1)
node scripts\start.ts || pause
