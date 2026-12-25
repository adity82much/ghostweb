$ErrorActionPreference = 'Stop'
$names = @('DATABASE_URL', 'APP_ENV', 'ALLOWED_ORIGINS', 'GHOSTWEB_ADMIN_EMAIL', 'GHOSTWEB_ADMIN_PASSWORD')
$original = @{}
foreach ($name in $names) { $original[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
$location = Get-Location
$exitCode = $global:LASTEXITCODE
$global:GhostwebResetTest = @{}

function Read-Host {
    param([string]$Prompt, [switch]$AsSecureString)
    if ($Prompt -like '*DATABASE_URL*') { return ConvertTo-SecureString $global:GhostwebResetTest.Url -AsPlainText -Force }
    if ($Prompt -like 'Existing admin email*') { return 'admin@example.com' }
    if ($Prompt -like 'New password*') { return ConvertTo-SecureString $global:GhostwebResetTest.Password -AsPlainText -Force }
    throw 'Unexpected interactive prompt'
}
function go {
    if (($args -join ' ') -ne 'run ./cmd/ghostweb reset-admin-password') { throw 'Unexpected Go command' }
    if ($env:DATABASE_URL -notmatch 'sslmode=verify-full') { throw 'TLS verification was not enabled' }
    if ($env:GHOSTWEB_ADMIN_PASSWORD -ne $global:GhostwebResetTest.Password) { throw 'Password was not passed privately' }
    if ($env:GHOSTWEB_ADMIN_EMAIL -ne 'admin@example.com' -or $env:APP_ENV -ne 'production') { throw 'Incorrect target configuration' }
    $global:GhostwebResetTest.Called = $true
    $global:LASTEXITCODE = $global:GhostwebResetTest.Exit
}
try {
    foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name, "previous-$name", 'Process') }
    foreach ($case in @('success', 'short-password', 'local-database', 'command-failure')) {
        $global:GhostwebResetTest.Url = 'postgresql://example:placeholder@ep-test.us-east-1.aws.neon.tech/neondb?sslmode=require'
        $global:GhostwebResetTest.Password = 'This-is-a-test-password-123'
        $global:GhostwebResetTest.Exit = 0
        $global:GhostwebResetTest.Called = $false
        if ($case -eq 'short-password') { $global:GhostwebResetTest.Password = 'Abc12345@X' }
        if ($case -eq 'local-database') { $global:GhostwebResetTest.Url = 'postgresql://example:placeholder@127.0.0.1/test?sslmode=require' }
        if ($case -eq 'command-failure') { $global:GhostwebResetTest.Exit = 1 }
        $failed = $false
        $failure = ''
        try { & "$PSScriptRoot\reset-admin-password.ps1" }
        catch { $failed = $true; $failure = $_.Exception.Message }
        if ($failed -ne ($case -ne 'success')) { throw "Unexpected outcome for ${case}: $failure" }
        if ($global:GhostwebResetTest.Called -ne ($case -in @('success', 'command-failure'))) { throw "Unexpected command execution for $case" }
        foreach ($name in $names) {
            if ([Environment]::GetEnvironmentVariable($name, 'Process') -ne "previous-$name") { throw "Environment was not restored for $case" }
        }
        Write-Output "PASS: $case"
    }
} finally {
    foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name, $original[$name], 'Process') }
    Remove-Variable GhostwebResetTest -Scope Global
    $global:LASTEXITCODE = $exitCode
    Set-Location $location
}
