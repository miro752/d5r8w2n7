@echo off
rem Copie le reseau de neurones de Deep_Brk dans le dossier hors ligne
if exist "C:\deep_brk\reseau3.bin" (copy /Y "C:\deep_brk\reseau3.bin" "%~dp0data\reseau.bin" && echo Reseau copie : OK) else if exist "G:\deep_brk\reseau3.bin" (copy /Y "G:\deep_brk\reseau3.bin" "%~dp0data\reseau.bin" && echo Reseau copie : OK) else echo reseau3.bin introuvable : copiez-le a la main dans data et renommez-le reseau.bin
pause
