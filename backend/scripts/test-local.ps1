$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
$line = Get-Content '.env' | Where-Object { $_ -match '^DATABASE_URL=' }
$env:TEST_DATABASE_URL = $line.Substring('DATABASE_URL='.Length)
try {
    # Integration tests use a new random schema and drop only that schema afterwards.
    go test -count=1 -cover ./...
    if ($LASTEXITCODE -ne 0) { throw 'Tests failed' }
    go vet ./...
    if ($LASTEXITCODE -ne 0) { throw 'go vet failed' }
    & "$PSScriptRoot\reset-admin-password.test.ps1"
    if (Get-Command node -ErrorAction SilentlyContinue) {
        node --test web/ghostweb-form.test.cjs
        if ($LASTEXITCODE -ne 0) { throw 'Frontend integration tests failed' }
        node --check internal/api/assets/app.js
        if ($LASTEXITCODE -ne 0) { throw 'Dashboard JavaScript syntax check failed' }
    }
} finally { Remove-Item Env:TEST_DATABASE_URL -ErrorAction SilentlyContinue }
