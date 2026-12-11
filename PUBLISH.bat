@echo off
rem Push all changes in this folder to GitHub. GitHub Pages updates in about 1 minute.
cd /d "%~dp0"
git add -A
git diff --cached --quiet
if not errorlevel 1 (
  echo Nothing changed. Already up to date.
  pause
  exit /b 0
)
git commit -q -m "Update"
git push origin main
if errorlevel 1 (
  echo PUSH FAILED. Nothing was published.
) else (
  echo Published. It takes about 1 minute to appear at:
  echo https://htpk.github.io/tilt-board-game/
  echo https://htpk.github.io/tilt-board-game/simulator.html
)
pause
