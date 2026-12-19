<#
.SYNOPSIS
  Restores a PostgreSQL custom-format dump (`pg_restore`) into a target database
  (default: `RESTORE_VERIFY_DATABASE_URL` from `.env`, never overwriting production
  unless explicitly supplied).
#>

param(
  [Parameter(Mandatory = $true)]
  [string]$DumpFile,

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

$uri = [System.Uri]$targetUrl
$userInfo = $uri.UserInfo.Split(":", 2)
$pgUser = [System.Uri]::UnescapeDataString($userInfo[0])
$pgPass = if ($userInfo.Length -gt 1) { [System.Uri]::UnescapeDataString($userInfo[1]) } else { "" }
$pgHost = $uri.Host
$pgPort = if ($uri.Port -gt 0) { [string]$uri.Port } else { "5432" }
$dbName = $uri.AbsolutePath.TrimStart("/")

$env:PGPASSWORD = $pgPass
try {
  & $PgRestorePath -h $pgHost -p $pgPort -U $pgUser --clean --if-exists --no-owner --no-acl -d $dbName $DumpFile
  if ($LASTEXITCODE -ne 0) {
    throw "pg_restore exited with code $LASTEXITCODE."
  }
} finally {
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}

Write-Host "Restore completed into database '$dbName' from: $DumpFile"
