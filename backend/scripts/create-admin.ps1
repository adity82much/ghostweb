$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
$env:GHOSTWEB_ADMIN_EMAIL = Read-Host 'Admin email'
$secure = Read-Host 'Admin password (14-72 bytes)' -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
    $env:GHOSTWEB_ADMIN_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
    & '.\bin\ghostweb.exe' create-admin
    if ($LASTEXITCODE -ne 0) { throw 'Admin creation failed' }
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
    Remove-Item Env:GHOSTWEB_ADMIN_PASSWORD,Env:GHOSTWEB_ADMIN_EMAIL -ErrorAction SilentlyContinue
}
