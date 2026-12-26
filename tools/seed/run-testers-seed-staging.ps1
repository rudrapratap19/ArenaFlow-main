param(
  [Parameter(Mandatory = $true)]
  [ValidateSet("arenaflow-staging")]
  [string]$ConfirmStaging,
  [Parameter(Mandatory = $true)]
  [string]$CredentialsPath,
  [string]$Password = ""
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..")
Set-Location $RepoRoot

if (-not (Test-Path $CredentialsPath)) {
  Write-Host "Credentials file not found: $CredentialsPath" -ForegroundColor Red
  exit 1
}

# Explicitly ensure emulator env vars are cleared.
Remove-Item Env:FIRESTORE_EMULATOR_HOST -ErrorAction SilentlyContinue
Remove-Item Env:FIREBASE_AUTH_EMULATOR_HOST -ErrorAction SilentlyContinue

$env:GOOGLE_APPLICATION_CREDENTIALS = (Resolve-Path $CredentialsPath).Path
if ($Password -ne "") {
  $env:SEED_TESTER_PASSWORD = $Password
}

Write-Host "Seeding 15 tester accounts (all 4 sports) into $ConfirmStaging..." -ForegroundColor Cyan
node tools/seed/testers-seed-staging.mjs --confirm-staging $ConfirmStaging
if ($LASTEXITCODE -ne 0) {
  exit $LASTEXITCODE
}

Write-Host "Done! Remember to delete your temporary admin JSON key if no longer needed." -ForegroundColor Yellow
Write-Host "Credentials cheat sheet: $(Join-Path $env:USERPROFILE 'Downloads\arenaflow-staging-tester-creds.txt')" -ForegroundColor Green
