$ErrorActionPreference = "Stop"

$postgresBin = "C:\Program Files\PostgreSQL\18\bin"
$dataDirectory = Join-Path $env:LOCALAPPDATA "Robotic\PostgreSQL\data"
$pgCtl = Join-Path $postgresBin "pg_ctl.exe"

if (-not (Test-Path -LiteralPath $pgCtl)) {
    throw "PostgreSQL 18 was not found at $postgresBin."
}
if (-not (Test-Path -LiteralPath (Join-Path $dataDirectory "PG_VERSION"))) {
    Write-Output "The local PostgreSQL database is not initialized."
    exit 0
}

& $pgCtl -D $dataDirectory -m fast stop
if ($LASTEXITCODE -ne 0) {
    throw "PostgreSQL failed to stop cleanly."
}
