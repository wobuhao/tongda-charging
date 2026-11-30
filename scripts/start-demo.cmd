@echo off
schtasks /Run /TN "TongdaDemoServer" >nul 2>&1
schtasks /Run /TN "TongdaDemoWeb" >nul 2>&1
echo Started Tongda demo services:
echo   Admin Web: http://127.0.0.1:5174/
echo   API Health: http://127.0.0.1:3000/api/health
