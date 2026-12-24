# Development only: create a random local owner credential, never a production default.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root
if (!(Test-Path '.env') -or !(Get-Content '.env' | Where-Object { $_ -eq 'APP_ENV=development' }) -or ($env:APP_ENV -and $env:APP_ENV -ne 'development')) { throw 'This helper is for the local development environment only.' }
$path = Join-Path $root '.local\owner-credentials.json'
if (Test-Path $path) { Write-Output 'Local owner credential already exists; left unchanged.'; exit 0 }
$bytes = New-Object byte[] 24
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
$password = -join ($bytes | ForEach-Object { $_.ToString('x2') })
$env:GHOSTWEB_ADMIN_EMAIL = 'owner@ghostweb.local'
$env:GHOSTWEB_ADMIN_PASSWORD = $password
try {
    & '.\bin\ghostweb.exe' create-admin
    if ($LASTEXITCODE -ne 0) { throw 'Local owner creation failed; no credentials were overwritten.' }
    @{ email = $env:GHOSTWEB_ADMIN_EMAIL; password = $password } | ConvertTo-Json | Set-Content $path -Encoding ascii
    $identity = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
    & icacls.exe $path /inheritance:r /grant:r "${identity}:(F)" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not restrict local credential file permissions' }
    Write-Output 'Local owner created. Credentials are in .local\owner-credentials.json (not printed or committed).'
} finally { Remove-Item Env:GHOSTWEB_ADMIN_PASSWORD,Env:GHOSTWEB_ADMIN_EMAIL -ErrorAction SilentlyContinue; $password = $null }
