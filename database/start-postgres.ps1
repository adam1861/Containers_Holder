$ErrorActionPreference = "Stop"

$postgresBin = "C:\Program Files\PostgreSQL\18\bin"
$dataDirectory = Join-Path $env:LOCALAPPDATA "Robotic\PostgreSQL\data"
$logFile = Join-Path $env:LOCALAPPDATA "Robotic\PostgreSQL\postgres.log"
$pgCtl = Join-Path $postgresBin "pg_ctl.exe"

if (-not (Test-Path -LiteralPath $pgCtl)) {
    throw "PostgreSQL 18 was not found at $postgresBin. Install PostgreSQL 18 first."
}
if (-not (Test-Path -LiteralPath (Join-Path $dataDirectory "PG_VERSION"))) {
    throw "The local database is not initialized. Run database/setup-local.ps1 first."
}

& $pgCtl -D $dataDirectory status *> $null
if ($LASTEXITCODE -eq 0) {
    Write-Output "Local PostgreSQL is already running."
    exit 0
}

& $pgCtl -D $dataDirectory -l $logFile -o "-h 127.0.0.1 -p 5432" start
if ($LASTEXITCODE -ne 0) {
    throw "PostgreSQL failed to start. Check $logFile."
}
