@echo off
chcp 65001 >nul
schtasks /End /TN "TongdaDemoServer" >nul 2>&1
schtasks /End /TN "TongdaDemoWeb" >nul 2>&1
powershell -NoProfile -Command "foreach ($p in 3000,5174) { Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue } }"
echo Stopped Tongda demo services (ports 3000 and 5174).
