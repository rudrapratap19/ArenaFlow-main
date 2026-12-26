param(
  [string]$Password = ""
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..")
Set-Location $RepoRoot

$env:FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080"
$env:FIREBASE_AUTH_EMULATOR_HOST = "127.0.0.1:9099"
if ($Password -ne "") {
  $env:SEED_TESTER_PASSWORD = $Password
}

# Quick check that local emulators are actually running before wiping/seeding.
foreach ($port in @(8080, 9099)) {
  $ok = $false
  try {
    $tcp = New-Object System.Net.Sockets.TcpClient
    $ar = $tcp.BeginConnect("127.0.0.1", $port, $null, $null)
    $ok = $ar.AsyncWaitHandle.WaitOne(1000, $false) -and $tcp.Connected
    $tcp.Close()
  } catch {
    $ok = $false
  }
  if (-not $ok) {
    Write-Host "Local emulator is not running on 127.0.0.1:$port." -ForegroundColor Red
    Write-Host "Start Firebase emulators (auth, firestore) first, then re-run this script." -ForegroundColor Yellow
    exit 1
  }
}

Write-Host "Wiping old local emulator seed data and seeding 15 tester accounts across 4 sports..." -ForegroundColor Cyan
node tools/seed/testers-seed.mjs
if ($LASTEXITCODE -ne 0) {
  exit $LASTEXITCODE
}

$credsFile = Join-Path $env:USERPROFILE "Downloads\arenaflow-tester-creds.txt"
Write-Host ""
Write-Host "Done! Login credentials saved to:" -ForegroundColor Green
Write-Host "  $credsFile" -ForegroundColor White
