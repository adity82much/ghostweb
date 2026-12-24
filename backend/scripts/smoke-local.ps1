param([string]$BaseUrl = 'http://127.0.0.1:8080')
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root
$credentialsFile = Join-Path $root '.local\owner-credentials.json'
if (!(Test-Path $credentialsFile)) { throw 'Set up the local owner account first, or test manually with the dashboard.' }
$credentials = Get-Content $credentialsFile -Raw | ConvertFrom-Json
$health = Invoke-RestMethod "$BaseUrl/readyz"
if ($health.status -ne 'ready') { throw 'Database is not ready' }
$page = Invoke-WebRequest "$BaseUrl/admin/" -UseBasicParsing
if ($page.Content -notmatch 'GhostWeb / Studio') { throw 'Dashboard is not being served' }
if (!$page.Headers['Content-Security-Policy']) { throw 'Dashboard CSP missing' }
$login = Invoke-RestMethod "$BaseUrl/v1/admin/login" -Method Post -Headers @{ Origin = $BaseUrl } -ContentType 'application/json' -Body ($credentials | ConvertTo-Json)
$headers = @{ Authorization = "Bearer $($login.access_token)" }
$requestId = $null
try {
    $key = [guid]::NewGuid().ToString()
    $payload = @{ name = 'Local smoke test'; email = 'smoke@example.com'; services = @('Blogs'); writing_sample = 'Synthetic test content, removed after this check.' } | ConvertTo-Json
    $receipt = Invoke-RestMethod "$BaseUrl/v1/sample-requests" -Method Post -ContentType 'application/json' -Headers @{ 'Idempotency-Key' = $key; Origin = 'https://ghostweb-adv1.vercel.app' } -Body $payload
    $requestId = $receipt.id
    $repeat = Invoke-RestMethod "$BaseUrl/v1/sample-requests" -Method Post -ContentType 'application/json' -Headers @{ 'Idempotency-Key' = $key } -Body $payload
    if ($repeat.id -ne $requestId) { throw 'Idempotency failed' }
    $request = Invoke-RestMethod "$BaseUrl/v1/admin/requests/$requestId" -Headers $headers
    if ($request.name -ne 'Local smoke test') { throw 'Stored request mismatch' }
    $draft = @{ title = 'Smoke-test draft'; content = 'Synthetic content'; scorecard = @{ seo = 90; originality = $null; methodology = 'Synthetic test score, not a real content assessment.' } } | ConvertTo-Json -Depth 4
    $saved = Invoke-RestMethod "$BaseUrl/v1/admin/requests/$requestId/drafts" -Method Post -Headers $headers -ContentType 'application/json' -Body $draft
    if ($saved.version -ne 1) { throw 'Draft versioning failed' }
    Write-Output 'PASS: live readiness, dashboard/CSP, login, submission, idempotency, private read, and draft creation.'
} finally {
    if ($requestId) { Invoke-RestMethod "$BaseUrl/v1/admin/requests/$requestId" -Method Delete -Headers $headers | Out-Null }
    Invoke-RestMethod "$BaseUrl/v1/admin/logout" -Method Post -Headers $headers | Out-Null
    Write-Output 'Synthetic request removed; smoke-test session revoked.'
}
