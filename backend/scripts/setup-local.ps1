param([int]$Port = 55432)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root
function Check-Exit($Label) { if ($LASTEXITCODE -ne 0) { throw "$Label failed (exit $LASTEXITCODE)" } }
function Secret {
    $bytes = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return -join ($bytes | ForEach-Object { $_.ToString('x2') })
}
New-Item -ItemType Directory -Force '.local\downloads','bin' | Out-Null
$identity = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
& icacls.exe "$root\.local" /inheritance:r /grant:r "${identity}:(OI)(CI)F" | Out-Null
Check-Exit 'Restrict local data permissions'
$pg = Join-Path $root '.local\postgres17\pgsql\bin'
if (!(Test-Path "$pg\postgres.exe")) {
    $zip = Join-Path $root '.local\downloads\postgresql-17.12.zip'
    # Official EDB PostgreSQL Windows binaries; no service registration or admin rights.
    Invoke-WebRequest 'https://get.enterprisedb.com/postgresql/postgresql-17.12-1-windows-x64-binaries.zip' -OutFile $zip
    Expand-Archive $zip -DestinationPath '.local\postgres17' -Force
}
& "$pg\postgres.exe" --version
Check-Exit 'PostgreSQL binaries'
$data = Join-Path $root '.local\pgdata'
$bootstrap = Join-Path $root '.local\bootstrap-password'
if (!(Test-Path "$data\PG_VERSION")) {
    if (Test-Path '.env') { throw 'Existing .env found without local database; refusing to overwrite it. Move it yourself or use an external database.' }
    $pgPass = Secret
    Set-Content -Path $bootstrap -Value $pgPass -Encoding ascii
    & "$pg\initdb.exe" -D $data -U ghostweb_bootstrap --pwfile=$bootstrap --auth=scram-sha-256 --encoding=UTF8 --locale=C
    Check-Exit 'initdb'
    Add-Content "$data\postgresql.conf" "`nlisten_addresses = '127.0.0.1'`nport = $Port`ntimezone = 'UTC'"
}
& "$pg\pg_ctl.exe" status -D $data | Out-Null
if ($LASTEXITCODE -ne 0) {
    & "$pg\pg_ctl.exe" start -D $data -l "$root\.local\postgres.log" -w
    Check-Exit 'PostgreSQL start'
}
if (!(Test-Path '.env')) {
    $appPass = Secret
    $env:PGPASSWORD = (Get-Content $bootstrap -Raw).Trim()
    try {
        & "$pg\psql.exe" -h 127.0.0.1 -p $Port -U ghostweb_bootstrap -d postgres -v ON_ERROR_STOP=1 -c "CREATE ROLE ghostweb LOGIN PASSWORD '$appPass';"
        Check-Exit 'Create application role'
        & "$pg\createdb.exe" -h 127.0.0.1 -p $Port -U ghostweb_bootstrap -O ghostweb ghostweb
        Check-Exit 'Create application database'
    } finally { Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue }
    @"
APP_ENV=development
HTTP_ADDR=127.0.0.1:8080
DATABASE_URL=postgres://ghostweb:${appPass}@127.0.0.1:${Port}/ghostweb?sslmode=disable
ALLOWED_ORIGINS=https://ghostweb-adv1.vercel.app,http://localhost:3000,http://localhost:5173
SESSION_HOURS=12
TRUST_PROXY=false
RESEND_API_KEY=
MAIL_FROM=
STUDIO_EMAIL=
"@ | Set-Content '.env' -Encoding ascii
}
# Credentials and customer data are user-only on this Windows machine.
& icacls.exe "$root\.env" /inheritance:r /grant:r "${identity}:(F)" | Out-Null
Check-Exit 'Restrict env permissions'
& icacls.exe "$root\.local" /inheritance:r /grant:r "${identity}:(OI)(CI)F" | Out-Null
Check-Exit 'Restrict local data permissions'
go mod download
Check-Exit 'Download Go dependencies'
go build -o bin\ghostweb.exe ./cmd/ghostweb
Check-Exit 'Build backend'
& '.\bin\ghostweb.exe' migrate
Check-Exit 'Migrations'
Write-Host 'Ready. Run scripts\create-admin.ps1, then scripts\start-local.ps1.'
