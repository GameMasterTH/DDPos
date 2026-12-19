<#
.SYNOPSIS
  Creates a logical PostgreSQL custom-format backup (`pg_dump -Fc`) of the DDPos
  database configured in `.env` (`MIGRATION_DATABASE_URL` or `DATABASE_URL`).
#>

param(
  [string]$OutputDir = ""
)

$ErrorActionPreference = "Stop"

$PgDumpPath = "C:\Program Files\PostgreSQL\18\bin\pg_dump.exe"
if (-not (Test-Path -LiteralPath $PgDumpPath)) {
  throw "pg_dump.exe not found at $PgDumpPath."
}

$RepoRoot = Split-Path -Parent $PSScriptRoot
$EnvPath = Join-Path $RepoRoot ".env"
if (-not (Test-Path -LiteralPath $EnvPath)) {
  throw "Missing .env file at $EnvPath."
}

$dbUrl = $null
foreach ($line in [System.IO.File]::ReadAllLines($EnvPath)) {
  if ($line -match '^\s*MIGRATION_DATABASE_URL\s*=\s*"?([^"\r\n]+)"?\s*$') {
    $dbUrl = $Matches[1]
    break
  }
}
if (-not $dbUrl) {
  foreach ($line in [System.IO.File]::ReadAllLines($EnvPath)) {
    if ($line -match '^\s*DATABASE_URL\s*=\s*"?([^"\r\n]+)"?\s*$') {
      $dbUrl = $Matches[1]
      break
    }
  }
}
if (-not $dbUrl) {
  throw "No MIGRATION_DATABASE_URL or DATABASE_URL found in .env."
}

$uri = [System.Uri]$dbUrl
$userInfo = $uri.UserInfo.Split(":", 2)
$pgUser = [System.Uri]::UnescapeDataString($userInfo[0])
$pgPass = if ($userInfo.Length -gt 1) { [System.Uri]::UnescapeDataString($userInfo[1]) } else { "" }
$pgHost = $uri.Host
$pgPort = if ($uri.Port -gt 0) { [string]$uri.Port } else { "5432" }
$dbName = $uri.AbsolutePath.TrimStart("/")

if ([string]::IsNullOrWhiteSpace($OutputDir)) {
  $OutputDir = Join-Path $RepoRoot "backups"
}
[System.IO.Directory]::CreateDirectory($OutputDir) | Out-Null

$stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$outFile = Join-Path $OutputDir "${dbName}_${stamp}.dump"

$env:PGPASSWORD = $pgPass
try {
  & $PgDumpPath -h $pgHost -p $pgPort -U $pgUser -Fc --no-owner --no-acl -f $outFile $dbName
  if ($LASTEXITCODE -ne 0) {
    throw "pg_dump exited with code $LASTEXITCODE."
  }
} finally {
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}

Write-Host "Backup created successfully: $outFile"
