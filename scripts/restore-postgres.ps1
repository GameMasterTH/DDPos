<#
.SYNOPSIS
  Atomically restores a trusted custom-format dump into local ddpos_restore_verify.
#>

param(
  [Parameter(Mandatory = $true)]
  [string]$DumpFile,

  [ValidateSet("RESTORE_VERIFY_DATABASE_URL")]
  [string]$TargetUrlEnvKey = "RESTORE_VERIFY_DATABASE_URL"
)

$ErrorActionPreference = "Stop"

$PgRestorePath = "C:\Program Files\PostgreSQL\18\bin\pg_restore.exe"
if (-not (Test-Path -LiteralPath $PgRestorePath)) {
  throw "pg_restore.exe not found at $PgRestorePath."
}

if (-not (Test-Path -LiteralPath $DumpFile)) {
  throw "Dump file not found: $DumpFile"
}

$RepoRoot = Split-Path -Parent $PSScriptRoot
$EnvPath = Join-Path $RepoRoot ".env"
if (-not (Test-Path -LiteralPath $EnvPath)) {
  throw "Missing .env file at $EnvPath."
}

$targetUrl = $null
foreach ($line in [System.IO.File]::ReadAllLines($EnvPath)) {
  if ($line -match "^\s*$([regex]::Escape($TargetUrlEnvKey))\s*=\s*""?([^""\r\n]+)""?\s*$") {
    $targetUrl = $Matches[1]
    break
  }
}
if (-not $targetUrl) {
  throw "Environment key '$TargetUrlEnvKey' not found in .env."
}

try { $uri = [System.Uri]$targetUrl } catch { throw "Invalid restore URL." }
if ($uri.Scheme -notin @("postgresql", "postgres") -or $uri.Host -ne "127.0.0.1" -or
    $uri.AbsolutePath -cne "/ddpos_restore_verify" -or $uri.Fragment -or
    $uri.Query -cnotin @("", "?schema=public") -or -not $uri.UserInfo) {
  throw "Only local ddpos_restore_verify with the public schema is permitted."
}
$userInfo = $uri.UserInfo.Split(":", 2)
$pgUser = [System.Uri]::UnescapeDataString($userInfo[0])
$pgPass = if ($userInfo.Length -gt 1) { [System.Uri]::UnescapeDataString($userInfo[1]) } else { "" }
$pgHost = $uri.Host
$pgPort = if ($uri.Port -gt 0) { [string]$uri.Port } else { "5432" }
$dbName = $uri.AbsolutePath.TrimStart("/")

if (-not $pgUser -or $env:PGSERVICE -or $env:PGHOSTADDR -or $env:PGOPTIONS) {
  throw "Explicit role and clean PostgreSQL connection environment required."
}
$previousPassword = $env:PGPASSWORD
$psql = Join-Path (Split-Path -Parent $PgRestorePath) "psql.exe"
$connection = @("-w", "-h", $pgHost, "-p", $pgPort, "-U", $pgUser, "-d", $dbName)
$env:PGPASSWORD = $pgPass
try {
  $identity = & $psql @connection -X -At -v ON_ERROR_STOP=1 -c "SELECT current_database(), current_user, host(inet_server_addr()), inet_server_port(), current_setting('is_superuser')"
  if ($LASTEXITCODE -ne 0 -or $identity -cne "$dbName|$pgUser|$pgHost|$pgPort|off") {
    throw "Restore target identity check failed."
  }
  $archive = (Get-Item -LiteralPath $DumpFile).FullName
  & $PgRestorePath @connection --single-transaction --exit-on-error --clean --if-exists --no-owner --no-acl $archive
  if ($LASTEXITCODE -ne 0) {
    throw "pg_restore exited with code $LASTEXITCODE."
  }
} finally {
  $env:PGPASSWORD = $previousPassword
}

Write-Host "Restore completed into database '$dbName' from: $DumpFile"
