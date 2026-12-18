# Runs the E2E suites locally and writes a plain-text log (used on Windows dev machines).
param([string]$Projects = 'mocked,layout', [string]$Log = "$env:TEMP\e2e-local.log")
Set-Location $PSScriptRoot
"start $(Get-Date -Format HH:mm:ss)" | Out-File -Encoding utf8 $Log
$args = @('playwright', 'test', '--reporter=line') + ($Projects.Split(',') | ForEach-Object { "--project=$_" })
& npx.cmd @args 2>&1 | ForEach-Object { "$_" -replace '\x1b\[[0-9;]*[mGKA]', '' } | Where-Object { $_ -notmatch 'DEP0205|trace-deprecation' } | Out-File -Append -Encoding utf8 $Log
"END exit=$LASTEXITCODE $(Get-Date -Format HH:mm:ss)" | Out-File -Append -Encoding utf8 $Log
