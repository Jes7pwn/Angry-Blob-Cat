@echo off
rem Double-click me to reset the NVIDIA driver and restart Ollama.
rem (Quick tip: try Win + Ctrl + Shift + B first.)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0reset-nvidia-driver.ps1"
