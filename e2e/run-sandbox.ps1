# Real Sandbox E2E: ensures the backend API is up (docker postgres must be running), then runs the sandbox project.
param([string]$Log = "$env:TEMP\e2e-sandbox.log")
$root = Split-Path $PSScriptRoot -Parent
"start $(Get-Date -Format HH:mm:ss)" | Out-File -Encoding utf8 $Log
$up = $false
try { $up = (Invoke-RestMethod http://localhost:3000/api/health -TimeoutSec 3).status -eq 'ok' } catch { $up = $false }
if (-not $up) {
  Start-Process npm.cmd -WorkingDirectory "$root\backend" -ArgumentList 'run', 'start:dev' -WindowStyle Hidden
  for ($i = 0; $i -lt 40 -and -not $up; $i++) {
    Start-Sleep 2
    try { $up = (Invoke-RestMethod http://localhost:3000/api/health -TimeoutSec 3).status -eq 'ok' } catch { $up = $false }
  }
}
"api up: $up" | Out-File -Append -Encoding utf8 $Log
& "$PSScriptRoot\run-local.ps1" -Projects 'sandbox' -Log "$Log.run"
Get-Content "$Log.run" | Out-File -Append -Encoding utf8 $Log
