$ErrorActionPreference = "Stop"

$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$postgresBin = "C:\Program Files\PostgreSQL\18\bin"
$dataRoot = Join-Path $env:LOCALAPPDATA "Robotic\PostgreSQL"
$dataDirectory = Join-Path $dataRoot "data"
$logFile = Join-Path $dataRoot "postgres.log"
$envFile = Join-Path $projectRoot ".env"
$pgCtl = Join-Path $postgresBin "pg_ctl.exe"
$initDb = Join-Path $postgresBin "initdb.exe"
$psql = Join-Path $postgresBin "psql.exe"

foreach ($tool in @($pgCtl, $initDb, $psql)) {
    if (-not (Test-Path -LiteralPath $tool)) {
        throw "PostgreSQL 18 command-line tools were not found at $postgresBin. Install PostgreSQL 18 first."
    }
}

if (-not (Test-Path -LiteralPath $envFile)) {
    function New-DatabaseSecret {
        $bytes = [byte[]]::new(32)
        $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
        try {
            $rng.GetBytes($bytes)
            return [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
        }
        finally {
            $rng.Dispose()
        }
    }

    $superPassword = New-DatabaseSecret
    $appPassword = New-DatabaseSecret
    $envLines = @(
        "POSTGRES_DB=robotic"
        "POSTGRES_USER=robotic_app"
        "POSTGRES_PASSWORD=$appPassword"
        "POSTGRES_SUPERUSER_PASSWORD=$superPassword"
        "POSTGRES_PORT=5432"
        "POSTGRES_BIN=$($postgresBin -replace '\\','/')"
        "POSTGRES_DATA_DIR=$($dataDirectory -replace '\\','/')"
        "DATABASE_URL=postgresql://robotic_app:$appPassword@127.0.0.1:5432/robotic"
    )
    [IO.File]::WriteAllLines($envFile, $envLines, [Text.UTF8Encoding]::new($false))
}

$settings = @{}
foreach ($line in Get-Content -LiteralPath $envFile) {
    if ($line -match '^\s*([^#\s=]+)\s*=\s*(.*?)\s*$') {
        $settings[$Matches[1]] = $Matches[2]
    }
}
foreach ($requiredSetting in @("POSTGRES_DB", "POSTGRES_USER", "POSTGRES_PASSWORD", "POSTGRES_SUPERUSER_PASSWORD")) {
    if (-not $settings.ContainsKey($requiredSetting) -or $settings[$requiredSetting] -match '^replace_with_') {
        throw "Set $requiredSetting in .env before continuing."
    }
}

New-Item -ItemType Directory -Path $dataRoot -Force | Out-Null
if (-not (Test-Path -LiteralPath (Join-Path $dataDirectory "PG_VERSION"))) {
    if ((Get-ChildItem -LiteralPath $dataDirectory -Force -ErrorAction SilentlyContinue | Measure-Object).Count -gt 0) {
        throw "The PostgreSQL data folder exists but is not initialized: $dataDirectory"
    }
    New-Item -ItemType Directory -Path $dataDirectory -Force | Out-Null
    $passwordFile = Join-Path $dataRoot "initdb-password.tmp"
    try {
        [IO.File]::WriteAllText($passwordFile, $settings["POSTGRES_SUPERUSER_PASSWORD"], [Text.UTF8Encoding]::new($false))
        & $initDb -D $dataDirectory -U postgres --encoding=UTF8 --auth-local=scram-sha-256 --auth-host=scram-sha-256 "--pwfile=$passwordFile"
        if ($LASTEXITCODE -ne 0) {
            throw "PostgreSQL cluster initialization failed."
        }
    }
    finally {
        Remove-Item -LiteralPath $passwordFile -Force -ErrorAction SilentlyContinue
    }
}

& $pgCtl -D $dataDirectory status *> $null
if ($LASTEXITCODE -ne 0) {
    & $pgCtl -D $dataDirectory -l $logFile -o "-h 127.0.0.1 -p 5432" start
    if ($LASTEXITCODE -ne 0) {
        throw "PostgreSQL failed to start. Check $logFile."
    }
}

$env:PGPASSWORD = $settings["POSTGRES_SUPERUSER_PASSWORD"]
& $psql -X -v ON_ERROR_STOP=1 -v "app_user=$($settings['POSTGRES_USER'])" -v "app_password=$($settings['POSTGRES_PASSWORD'])" -v "database_name=$($settings['POSTGRES_DB'])" --host 127.0.0.1 --port 5432 --username postgres --dbname postgres --file (Join-Path $PSScriptRoot "bootstrap_local.sql")
if ($LASTEXITCODE -ne 0) {
    Remove-Item Env:\PGPASSWORD -ErrorAction SilentlyContinue
    throw "Could not create the local database role and database."
}

$env:PGPASSWORD = $settings["POSTGRES_PASSWORD"]
$schemaPresent = & $psql -X --tuples-only --no-align -v ON_ERROR_STOP=1 --host 127.0.0.1 --port 5432 --username $settings["POSTGRES_USER"] --dbname $settings["POSTGRES_DB"] --command "SELECT to_regclass('public.workspaces') IS NOT NULL"
if ($LASTEXITCODE -ne 0) {
    Remove-Item Env:\PGPASSWORD -ErrorAction SilentlyContinue
    throw "Could not connect to the local robotic database."
}
if ($schemaPresent.Trim() -ne "t") {
    & $psql -X -v ON_ERROR_STOP=1 --host 127.0.0.1 --port 5432 --username $settings["POSTGRES_USER"] --dbname $settings["POSTGRES_DB"] --file (Join-Path $PSScriptRoot "migrations\001_initial_schema.sql")
    if ($LASTEXITCODE -ne 0) {
        Remove-Item Env:\PGPASSWORD -ErrorAction SilentlyContinue
        throw "The initial database migration failed."
    }
}
$transportSchemaPresent = & $psql -X --tuples-only --no-align -v ON_ERROR_STOP=1 --host 127.0.0.1 --port 5432 --username $settings["POSTGRES_USER"] --dbname $settings["POSTGRES_DB"] --command "SELECT to_regclass('public.workspace_zones') IS NOT NULL"
if ($LASTEXITCODE -ne 0) {
    Remove-Item Env:\PGPASSWORD -ErrorAction SilentlyContinue
    throw "Could not check whether the transport-zone migration has been applied."
}
if ($transportSchemaPresent.Trim() -ne "t") {
    & $psql -X -v ON_ERROR_STOP=1 --host 127.0.0.1 --port 5432 --username $settings["POSTGRES_USER"] --dbname $settings["POSTGRES_DB"] --file (Join-Path $PSScriptRoot "migrations\002_transport_zone_trucks.sql")
    if ($LASTEXITCODE -ne 0) {
        Remove-Item Env:\PGPASSWORD -ErrorAction SilentlyContinue
        throw "The transport-zone and truck migration failed."
    }
}
Remove-Item Env:\PGPASSWORD -ErrorAction SilentlyContinue

$python = Join-Path $projectRoot ".venv\Scripts\python.exe"
if (-not (Test-Path -LiteralPath $python)) {
    & py -m venv (Join-Path $projectRoot ".venv")
    if ($LASTEXITCODE -ne 0) {
        throw "Could not create the local Python environment."
    }
}
& $python -m pip install -r (Join-Path $PSScriptRoot "requirements.txt")
if ($LASTEXITCODE -ne 0) {
    throw "Could not install the PostgreSQL importer dependencies."
}
$env:PGPASSWORD = $settings["POSTGRES_PASSWORD"]
$activeImport = & $psql -X --tuples-only --no-align -v ON_ERROR_STOP=1 --host 127.0.0.1 --port 5432 --username $settings["POSTGRES_USER"] --dbname $settings["POSTGRES_DB"] --command "SELECT EXISTS (SELECT 1 FROM workspace_imports i JOIN workspaces w ON w.id = i.workspace_id WHERE w.code = 'ROBOTIC-MAIN' AND i.is_active AND i.schema_version >= 2)"
Remove-Item Env:\PGPASSWORD -ErrorAction SilentlyContinue
if ($LASTEXITCODE -ne 0) {
    throw "Could not check whether the bundled map has already been imported."
}
if ($activeImport.Trim() -ne "t") {
    & $python (Join-Path $PSScriptRoot "import_initial_map.py")
    if ($LASTEXITCODE -ne 0) {
        throw "The sample workspace map could not be imported."
    }
}

Write-Output "Local PostgreSQL is initialized. Connection details are stored in the ignored .env file."
