<#
.SYNOPSIS
  Safely provisions isolated DDPos PostgreSQL databases and least-privilege roles
  on the local PostgreSQL 18 instance (127.0.0.1:5432), without touching any
  other existing databases (e.g. ProjectManagement).

.NOTES
  Prompts securely for the local PostgreSQL admin password (masked input),
  generates random passwords for ddpos_migrator and ddpos_app, writes local
  gitignored .env, and does not echo any passwords to stdout.
#>

param(
  [switch]$UseTrust,
  [string]$AdminUser = "postgres"
)

$ErrorActionPreference = "Stop"

$PsqlPath = "C:\Program Files\PostgreSQL\18\bin\psql.exe"
if (-not (Test-Path -LiteralPath $PsqlPath)) {
  throw "psql.exe not found at $PsqlPath. Update `$PsqlPath to your PostgreSQL bin directory."
}

$PgHost = "127.0.0.1"
$PgPort = "5432"
$AdminPass = ""

if (-not $UseTrust) {
  $inputUser = Read-Host "PostgreSQL admin username [$AdminUser]"
  if (-not [string]::IsNullOrWhiteSpace($inputUser)) {
    $AdminUser = $inputUser
  }

  $AdminPassSecure = Read-Host "PostgreSQL password for '$AdminUser' (hidden)" -AsSecureString
  $Bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($AdminPassSecure)
  try {
    $AdminPass = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($Bstr)
  } finally {
    [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($Bstr)
  }
}

function New-RandomPassword([int]$Length = 32) {
  $chars = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"
  $bytes = New-Object byte[] $Length
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try {
    $rng.GetBytes($bytes)
  } finally {
    $rng.Dispose()
  }
  $sb = New-Object System.Text.StringBuilder
  for ($i = 0; $i -lt $Length; $i++) {
    [void]$sb.Append($chars[$bytes[$i] % $chars.Length])
  }
  return $sb.ToString()
}

$MigratorPass = New-RandomPassword 32
$AppPass = New-RandomPassword 32
$BootstrapManagerPass = New-RandomPassword 20

$env:PGPASSWORD = $AdminPass
try {
  Write-Host "Verifying PostgreSQL admin connection..."
  & $PsqlPath -h $PgHost -p $PgPort -U $AdminUser -d postgres -v ON_ERROR_STOP=1 -q -c "SELECT 1;" | Out-Null
  if ($LASTEXITCODE -ne 0) {
    throw "Failed to connect to PostgreSQL as '$AdminUser'."
  }

  Write-Host "Creating/updating least-privilege roles (ddpos_migrator, ddpos_app)..."
  $roleSql = @"
DO `$`$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ddpos_migrator') THEN
    CREATE ROLE ddpos_migrator LOGIN PASSWORD '$MigratorPass' NOSUPERUSER NOCREATEDB NOCREATEROLE;
  ELSE
    ALTER ROLE ddpos_migrator WITH LOGIN PASSWORD '$MigratorPass' NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ddpos_app') THEN
    CREATE ROLE ddpos_app LOGIN PASSWORD '$AppPass' NOSUPERUSER NOCREATEDB NOCREATEROLE;
  ELSE
    ALTER ROLE ddpos_app WITH LOGIN PASSWORD '$AppPass' NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;
END
`$`$;
"@
  $roleSql | & $PsqlPath -h $PgHost -p $PgPort -U $AdminUser -d postgres -v ON_ERROR_STOP=1 -q | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Failed to create/update DDPos roles." }

  $databases = @("ddpos_dev", "ddpos_test", "ddpos_restore_verify")
  foreach ($db in $databases) {
    $rawExists = & $PsqlPath -h $PgHost -p $PgPort -U $AdminUser -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = '$db';"
    $exists = if ($null -ne $rawExists) { "$rawExists".Trim() } else { "" }
    if ($exists -ne "1") {
      Write-Host "Creating isolated database '$db' (owner: ddpos_migrator)..."
      & $PsqlPath -h $PgHost -p $PgPort -U $AdminUser -d postgres -v ON_ERROR_STOP=1 -q -c "CREATE DATABASE $db OWNER ddpos_migrator;" | Out-Null
      if ($LASTEXITCODE -ne 0) { throw "Failed to create database '$db'." }
    } else {
      Write-Host "Database '$db' already exists; ensuring owner and grants..."
      & $PsqlPath -h $PgHost -p $PgPort -U $AdminUser -d postgres -v ON_ERROR_STOP=1 -q -c "ALTER DATABASE $db OWNER TO ddpos_migrator;" | Out-Null
    }

    & $PsqlPath -h $PgHost -p $PgPort -U $AdminUser -d postgres -v ON_ERROR_STOP=1 -q -c "REVOKE ALL ON DATABASE $db FROM PUBLIC; GRANT CONNECT ON DATABASE $db TO ddpos_app;" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Failed to set database-level grants on '$db'." }

    $schemaSql = @"
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO ddpos_app;
GRANT ALL ON SCHEMA public TO ddpos_migrator;
ALTER DEFAULT PRIVILEGES FOR ROLE ddpos_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ddpos_app;
ALTER DEFAULT PRIVILEGES FOR ROLE ddpos_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO ddpos_app;
"@
    $schemaSql | & $PsqlPath -h $PgHost -p $PgPort -U $AdminUser -d $db -v ON_ERROR_STOP=1 -q | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Failed to configure schema privileges on '$db'." }
  }
} finally {
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
  $AdminPass = $null
}

$RepoRoot = Split-Path -Parent $PSScriptRoot
$EnvPath = Join-Path $RepoRoot ".env"

$envContent = @"
# Generated locally by scripts/setup-local-postgres.ps1 (gitignored)
DATABASE_URL="postgresql://ddpos_app:$AppPass@$PgHost`:$PgPort/ddpos_dev?schema=public"
MIGRATION_DATABASE_URL="postgresql://ddpos_migrator:$MigratorPass@$PgHost`:$PgPort/ddpos_dev?schema=public"
TEST_DATABASE_URL="postgresql://ddpos_migrator:$MigratorPass@$PgHost`:$PgPort/ddpos_test?schema=public"
RESTORE_VERIFY_DATABASE_URL="postgresql://ddpos_migrator:$MigratorPass@$PgHost`:$PgPort/ddpos_restore_verify?schema=public"

PG_POOL_MAX="10"
PG_IDLE_TIMEOUT_MS="30000"
PG_CONNECTION_TIMEOUT_MS="5000"
PG_STATEMENT_TIMEOUT_MS="15000"

BOOTSTRAP_MANAGER_USERNAME="manager"
BOOTSTRAP_MANAGER_PASSWORD="$BootstrapManagerPass"
BOOTSTRAP_STORE_NAME="Marvelle Cake"
BOOTSTRAP_STORE_ADDRESS=""
BOOTSTRAP_STORE_CONTACT=""
BOOTSTRAP_STORE_RECEIPT_FOOTER="Thank you for shopping at Marvelle Cake"
"@

[System.IO.File]::WriteAllText($EnvPath, $envContent, (New-Object System.Text.UTF8Encoding($false)))
Write-Host ""
Write-Host "Provisioning complete:"
Write-Host "  - Roles: ddpos_migrator, ddpos_app (NOSUPERUSER)"
Write-Host "  - Databases: ddpos_dev, ddpos_test, ddpos_restore_verify"
Write-Host "  - Local .env written to: $EnvPath (gitignored)"
Write-Host "  - No other existing databases were touched."
