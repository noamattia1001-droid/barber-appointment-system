# Scheduled task: send barber pitch message via AXN WhatsApp
# Runs 2026-08-19 09:00, logs to send-barber-pitch.log

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$msgFile = Join-Path $root "barber-pitch-msg.json"
$logFile = Join-Path $root "send-barber-pitch.log"

function Write-Log($msg) {
  $line = "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] $msg"
  Add-Content -Path $logFile -Value $line -Encoding utf8
}

try {
  Write-Log "Starting send. Reading $msgFile"
  $payload = Get-Content -Path $msgFile -Raw -Encoding utf8

  # Wait up to 60s for AXN to be reachable (in case PC just woke up)
  $ok = $false
  for ($i = 0; $i -lt 30; $i++) {
    try {
      $health = Invoke-RestMethod -Uri "http://localhost:4600/api/health" -TimeoutSec 3 -ErrorAction Stop
      if ($health.ok) { $ok = $true; break }
    } catch {}
    Start-Sleep -Seconds 2
  }
  if (-not $ok) { Write-Log "ERROR: AXN not reachable after 60s"; exit 1 }
  Write-Log "AXN is up. WhatsApp status: $($health.whatsapp.status)"

  # Send message
  $resp = Invoke-RestMethod -Uri "http://localhost:4600/api/whatsapp/send" `
    -Method POST -ContentType "application/json; charset=utf-8" `
    -Body ([System.Text.Encoding]::UTF8.GetBytes($payload))

  if ($resp.ok) {
    Write-Log "SUCCESS: sent to 0547522947"
  } else {
    Write-Log "FAILED: $($resp | ConvertTo-Json -Compress)"
    exit 2
  }
} catch {
  Write-Log "EXCEPTION: $($_.Exception.Message)"
  exit 3
}
