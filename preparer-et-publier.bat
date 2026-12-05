@echo off
chcp 65001 >nul
cd /d "%~dp0"
rem Les dossiers des tenues sont en minuscules sur le PC, mais Git les garde avec une majuscule (Standard, Fall...).
rem Dans l'exe, les chemins tiennent compte des majuscules : sans cette correction, le jeu ne trouve pas les images.
set "GIT=git"
where git >nul 2>nul
if errorlevel 1 (
  set "GIT="
  for /d %%D in ("%LOCALAPPDATA%\GitHubDesktop\app-*") do if exist "%%D\resources\app\git\cmd\git.exe" set "GIT=%%D\resources\app\git\cmd\git.exe"
)
if not defined GIT (
  echo  [ERREUR] Git est introuvable.
  pause
  exit /b 1
)
"%GIT%" rm -r -q --cached assets/personnages
"%GIT%" add assets/personnages
echo Dossiers des personnages remis en minuscules dans Git.
echo.
call publier-logiciel.bat %*
del "%~f0"
