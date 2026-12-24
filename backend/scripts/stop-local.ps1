$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
if (Test-Path "$root\.local\api.pid") {
    $apiPid = [int](Get-Content "$root\.local\api.pid")
    $process = Get-Process -Id $apiPid -ErrorAction SilentlyContinue
    if ($process -and $process.Path -eq "$root\bin\ghostweb.exe") { Stop-Process -Id $apiPid }
    Remove-Item "$root\.local\api.pid"
}
$pg = Join-Path $root '.local\postgres17\pgsql\bin\pg_ctl.exe'
if (Test-Path $pg) {
    & $pg status -D "$root\.local\pgdata" | Out-Null
    if ($LASTEXITCODE -eq 0) { & $pg stop -D "$root\.local\pgdata" -m fast -w }
}
