$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root
$pg = Join-Path $root '.local\postgres17\pgsql\bin\pg_ctl.exe'
& $pg status -D "$root\.local\pgdata" | Out-Null
if ($LASTEXITCODE -ne 0) {
    & $pg start -D "$root\.local\pgdata" -l "$root\.local\postgres.log" -w
    if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL start failed' }
}
if (Test-Path '.local\api.pid') {
    $oldPid = [int](Get-Content '.local\api.pid')
    $old = Get-Process -Id $oldPid -ErrorAction SilentlyContinue
    if ($old -and $old.Path -eq "$root\bin\ghostweb.exe") { Write-Host "Backend already running (PID $oldPid)"; exit 0 }
}
$process = Start-Process "$root\bin\ghostweb.exe" -WorkingDirectory $root -RedirectStandardOutput "$root\.local\api.log" -RedirectStandardError "$root\.local\api-error.log" -PassThru
Set-Content '.local\api.pid' $process.Id
Write-Host "Backend started (PID $($process.Id)). Check http://127.0.0.1:8080/readyz"
