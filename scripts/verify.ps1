# Local quality gate: lint, type check, unit coverage, integration tests and frontend tests.
param([string]$Log = "$env:TEMP\verify.log")
$root = Split-Path $PSScriptRoot -Parent
"start $(Get-Date -Format HH:mm:ss)" | Out-File -Encoding utf8 $Log
function Run([string]$Name, [string]$Dir, [scriptblock]$Block) {
  Set-Location (Join-Path $root $Dir)
  $out = & $Block 2>&1 | ForEach-Object { "$_" -replace '\x1b\[[0-9;]*m', '' }
  $status = if ($LASTEXITCODE -eq 0) { 'OK' } else { 'FAIL' }
  "[$status] $Name" | Out-File -Append -Encoding utf8 $Log
  $out | Select-String -Pattern 'Tests:|Statements|Branches|Functions|Lines  |problem|error|threshold|FAIL ' | Select-Object -First 15 | ForEach-Object { "    $_" } | Out-File -Append -Encoding utf8 $Log
}
Run 'backend lint' 'backend' { npm.cmd run lint }
Run 'backend tsc' 'backend' { npx.cmd tsc --noEmit -p tsconfig.json }
Run 'backend unit coverage' 'backend' { npm.cmd run test:cov -- --coverageReporters=text-summary --coverageReporters=json-summary }
Run 'backend integration' 'backend' { npm.cmd run test:integration }
Run 'frontend lint' 'frontend' { npm.cmd run lint }
Run 'frontend coverage' 'frontend' { npm.cmd run test:cov -- --coverageReporters=text-summary --coverageReporters=json-summary }
Run 'frontend build' 'frontend' { npm.cmd run build }
"END $(Get-Date -Format HH:mm:ss)" | Out-File -Append -Encoding utf8 $Log
