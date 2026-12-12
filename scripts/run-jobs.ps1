# Calls the local durable-jobs tick. Used by Windows Task Scheduler every 5 min.
$ErrorActionPreference = "SilentlyContinue"

$root = Split-Path -Parent $PSScriptRoot
$envFile = Join-Path $root ".env.local"
$log = Join-Path $env:TEMP "opencode\sahbi-jobs.log"

$secret = ""
if (Test-Path $envFile) {
  $line = Get-Content $envFile | Where-Object { $_ -match '^SAHBI_MCP_SECRET=' } | Select-Object -First 1
  if ($line) { $secret = ($line -replace '^SAHBI_MCP_SECRET=', '').Trim() }
}

if (-not $secret) {
  Add-Content -Path $log -Value "$(Get-Date -Format o) SKIP no secret"
  exit 1
}

try {
  $result = Invoke-RestMethod -Uri "http://localhost:3000/api/jobs/run" `
    -Headers @{ Authorization = "Bearer $secret" } -TimeoutSec 60
  Add-Content -Path $log -Value "$(Get-Date -Format o) OK $($result | ConvertTo-Json -Compress)"
} catch {
  Add-Content -Path $log -Value "$(Get-Date -Format o) FAIL $($_.Exception.Message)"
}
