<#
  reset-nvidia-driver.ps1
  ------------------------------------------------------------
  Restarts the NVIDIA graphics driver after a crash, then restarts
  Ollama so your models load back onto the GPU.

  QUICK TIP: try Win + Ctrl + Shift + B first. That is Windows' own
  "reset the graphics driver" key combo (screen blinks, you hear a beep).
  Use this script when that is not enough, for example when Ollama
  is stuck on the CPU or nvidia-smi says "No devices were found".

  What it does, in order:

    1. Ask for admin (a UAC pop-up), because only admin can restart a device.
    2. Find the NVIDIA display adapter.
    3. Restart it:  pnputil /restart-device   (Windows 10 2004 and newer)
                    if that fails: Disable-PnpDevice, then Enable-PnpDevice
       Your screen goes black for a few seconds. That is normal.
    4. Wait until nvidia-smi can see the card again.
    5. Stop Ollama and start it again (as you, not as admin).

  How to run it:
    - Double-click reset-nvidia-driver.cmd (sits next to this file), or
    - Angry Blob Cat tray icon -> "GPU" -> "Reset NVIDIA driver...", or
    - Ask the cat: "reset my NVIDIA driver".

  Options:
    -Yes         skip the "Are you sure?" question
    -SkipOllama  only restart the driver (the app restarts Ollama itself)
    -LogPath     also write what happened to this text file
  ------------------------------------------------------------
#>
[CmdletBinding()]
param(
  [switch]$Yes,
  [switch]$SkipOllama,
  [string]$LogPath = ''
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Say([string]$text) {
  Write-Host $text
  if ($LogPath) { Add-Content -LiteralPath $LogPath -Value $text -Encoding UTF8 }
}

# ---------- 1. Admin check (re-launch ourselves elevated if needed) ----------
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
  [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
  Write-Host 'Asking Windows for admin rights (say Yes on the pop-up)...'
  $argList = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"")
  if ($Yes) { $argList += '-Yes' }
  if ($SkipOllama) { $argList += '-SkipOllama' }
  if ($LogPath) { $argList += @('-LogPath', "`"$LogPath`"") }
  try {
    $p = Start-Process -FilePath 'powershell.exe' -ArgumentList $argList -Verb RunAs -Wait -PassThru
    exit $p.ExitCode
  } catch {
    Write-Host 'Admin rights were not given, so nothing was changed.'
    exit 5
  }
}

if ($LogPath) { Set-Content -LiteralPath $LogPath -Value "NVIDIA reset started $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')" -Encoding UTF8 }

# ---------- 2. Find the NVIDIA display adapter ----------
$gpus = @(Get-PnpDevice -Class Display -ErrorAction SilentlyContinue |
  Where-Object { $_.FriendlyName -like '*NVIDIA*' -or $_.Manufacturer -like '*NVIDIA*' })
if ($gpus.Count -eq 0) {
  Say 'No NVIDIA display adapter was found in Device Manager. Nothing was changed.'
  exit 2
}
foreach ($g in $gpus) { Say "Found: $($g.FriendlyName)  (status: $($g.Status))" }

if (-not $Yes) {
  Write-Host ''
  Write-Host 'Your screen will go black for a few seconds and any game or app using the GPU may close.'
  $answer = Read-Host 'Restart the NVIDIA driver now? (y/n)'
  if ($answer -notmatch '^(y|yes)$') { Say 'Cancelled. Nothing was changed.'; exit 1 }
}

# ---------- 3. Restart the adapter ----------
$needsReboot = $false
foreach ($g in $gpus) {
  $id = $g.InstanceId
  Say "Restarting $($g.FriendlyName)..."
  $out = & pnputil.exe /restart-device "$id" 2>&1 | Out-String
  $code = $LASTEXITCODE
  if ($code -eq 0) {
    Say '  Restarted with pnputil.'
  } elseif ($code -eq 3010) {
    Say '  pnputil says Windows needs a reboot to finish the restart.'
    $needsReboot = $true
  } else {
    Say "  pnputil could not do it (code $code). Trying disable + enable instead..."
    try {
      Disable-PnpDevice -InstanceId $id -Confirm:$false
      Start-Sleep -Seconds 3
      Enable-PnpDevice -InstanceId $id -Confirm:$false
      Say '  Disabled and enabled again.'
    } catch {
      Say "  That failed too: $($_.Exception.Message)"
      Say '  Last resort: restart the PC.'
      exit 3
    }
  }
}

# ---------- 4. Wait for the card to come back ----------
$smi = Get-Command nvidia-smi.exe -ErrorAction SilentlyContinue
$back = $false
for ($i = 0; $i -lt 20; $i++) {
  Start-Sleep -Seconds 1
  if ($smi) {
    $name = & $smi.Source --query-gpu=name --format=csv,noheader 2>$null
    if ($LASTEXITCODE -eq 0 -and $name) { $back = $true; Say "GPU is back: $($name -join ', ')"; break }
  } else {
    $st = (Get-PnpDevice -InstanceId $gpus[0].InstanceId -ErrorAction SilentlyContinue).Status
    if ($st -eq 'OK') { $back = $true; Say 'GPU is back (Device Manager says OK).'; break }
  }
}
if (-not $back) { Say 'The GPU did not answer within 20 seconds. If the screen or apps still act strange, restart the PC.' }

# ---------- 5. Restart Ollama ----------
if (-not $SkipOllama) {
  Say 'Restarting Ollama so models load on the GPU again...'
  Get-Process -Name 'ollama app', 'ollama' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 2
  $tray = Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama app.exe'
  if (Test-Path -LiteralPath $tray) {
    # Starting through explorer.exe runs it as you, not as admin.
    Start-Process -FilePath 'explorer.exe' -ArgumentList "`"$tray`""
    Say '  Ollama started.'
  } elseif (Get-Command ollama.exe -ErrorAction SilentlyContinue) {
    Start-Process -FilePath 'ollama.exe' -ArgumentList 'serve' -WindowStyle Hidden
    Say '  Ollama started (ollama serve).'
  } else {
    Say '  Could not find Ollama. Start it from the Start menu.'
  }
}

if ($needsReboot) { Say 'Done, but Windows wants a reboot to finish.'; exit 4 }
Say 'Done.'
if (-not $Yes -and -not $LogPath) { Read-Host 'Press Enter to close' | Out-Null }
exit 0
