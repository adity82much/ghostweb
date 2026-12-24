# Creates and drops only a randomly named restore-test database. Never restores over live data.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root
. .\scripts\pg-tools.ps1
$uri = (Get-Content '.env' | Where-Object { $_ -match '^DATABASE_URL=' }).Substring(13)
$pg = Join-Path $root '.local\postgres17\pgsql\bin'
$restoreDb = 'ghostweb_restore_test_' + [guid]::NewGuid().ToString('N')
$dump = Join-Path $root ".local\$restoreDb.dump"
$created = $false
function Check-PgExit($label) { if ($LASTEXITCODE -ne 0) { throw "$label failed" } }
try {
    Set-LocalPgEnvironment $uri
    & "$pg\pg_dump.exe" -Fc -f $dump
    Check-PgExit 'Backup'
    $appUser = $env:PGUSER
    $env:PGUSER = 'ghostweb_bootstrap'
    $env:PGPASSWORD = (Get-Content '.local\bootstrap-password' -Raw).Trim()
    & "$pg\createdb.exe" -O $appUser $restoreDb
    Check-PgExit 'Create isolated restore database'
    $created = $true
    Set-LocalPgEnvironment $uri
    $env:PGDATABASE = $restoreDb
    & "$pg\pg_restore.exe" -d $restoreDb --no-owner --no-privileges --exit-on-error $dump
    Check-PgExit 'Restore'
    & "$pg\psql.exe" -X -v ON_ERROR_STOP=1 -c 'SELECT (SELECT count(*) FROM admins) AS admins, (SELECT count(*) FROM schema_migrations) AS migrations;'
    Check-PgExit 'Query restored database'
    Write-Output 'PASS: local pg_dump/pg_restore round trip into a separate temporary database.'
} finally {
    if ($created) {
        Set-LocalPgEnvironment $uri
        $env:PGUSER = 'ghostweb_bootstrap'
        $env:PGPASSWORD = (Get-Content '.local\bootstrap-password' -Raw).Trim()
        & "$pg\dropdb.exe" $restoreDb
        Check-PgExit 'Remove restore-test database'
    }
    Clear-LocalPgEnvironment
    if (Test-Path $dump) { Remove-Item $dump }
}
