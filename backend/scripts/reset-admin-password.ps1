$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)

# All secrets are entered interactively, never in command arguments or files.
# The database URL is mandatory so this cannot silently target a local .env.
$names = @('DATABASE_URL', 'APP_ENV', 'ALLOWED_ORIGINS', 'GHOSTWEB_ADMIN_EMAIL', 'GHOSTWEB_ADMIN_PASSWORD')
$previous = @{}
foreach ($name in $names) { $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
$databaseSecret = $null
$passwordSecret = $null
function Read-PrivateValue([string]$prompt, [ref]$secret) {
    $secret.Value = Read-Host $prompt -AsSecureString
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret.Value)
    try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}
try {
    $databaseUrl = Read-PrivateValue 'Paste the Neon DATABASE_URL used by Render (hidden)' ([ref]$databaseSecret)
    $uri = $null
    if (![Uri]::TryCreate($databaseUrl, [UriKind]::Absolute, [ref]$uri) -or $uri.Scheme -notin @('postgres', 'postgresql') -or $uri.IsLoopback -or $uri.Host -notlike '*.neon.tech') {
        throw 'Use your hosted Neon PostgreSQL URL, not a psql command or local database URL.'
    }
    $databaseUrl = [regex]::Replace($databaseUrl, '([?&])sslmode=require(?=&|$)', '${1}sslmode=verify-full')
    if ($databaseUrl -notmatch '[?&]sslmode=verify-full(?:&|$)') {
        throw 'The Neon connection URL must include sslmode=verify-full.'
    }
    $env:DATABASE_URL = $databaseUrl
    $env:APP_ENV = 'production'
    $env:ALLOWED_ORIGINS = 'https://ghostweb-adv1.vercel.app'
    $env:GHOSTWEB_ADMIN_EMAIL = Read-Host 'Existing admin email'
    $env:GHOSTWEB_ADMIN_PASSWORD = Read-PrivateValue 'New password (14-72 bytes; hidden)' ([ref]$passwordSecret)
    if ([Text.Encoding]::UTF8.GetByteCount($env:GHOSTWEB_ADMIN_PASSWORD) -lt 14 -or [Text.Encoding]::UTF8.GetByteCount($env:GHOSTWEB_ADMIN_PASSWORD) -gt 72) {
        throw 'Password must be 14-72 bytes. ASCII letters, numbers and symbols each count as one byte.'
    }
    go run ./cmd/ghostweb reset-admin-password
    if ($LASTEXITCODE -ne 0) { throw 'Password reset failed. No account was deleted or recreated.' }
    Write-Host 'Password is set. Sign in at https://ghostweb-i0vj.onrender.com/admin/ using this email and password.'
} finally {
    foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process') }
    $databaseUrl = $null
    if ($databaseSecret) { $databaseSecret.Dispose() }
    if ($passwordSecret) { $passwordSecret.Dispose() }
}
