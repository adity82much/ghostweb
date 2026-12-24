# Dot-source this helper for native libpq tools; a URI in PGDATABASE alone is
# not expanded consistently by those tools. Passwords never enter command-line arguments.
function Set-LocalPgEnvironment([string]$DatabaseUrl) {
    $parsed = [uri]$DatabaseUrl
    if (!$parsed.IsLoopback -or $parsed.Scheme -notin @('postgres', 'postgresql')) { throw 'This helper is restricted to loopback development databases.' }
    $auth = $parsed.UserInfo -split ':', 2
    if ($auth.Count -ne 2) { throw 'Database URL must include a username and password' }
    $env:PGHOST = $parsed.Host
    $env:PGPORT = $parsed.Port.ToString()
    $env:PGUSER = [uri]::UnescapeDataString($auth[0])
    $env:PGPASSWORD = [uri]::UnescapeDataString($auth[1])
    $env:PGDATABASE = [uri]::UnescapeDataString($parsed.AbsolutePath.TrimStart('/'))
    $env:PGSSLMODE = 'disable'
}
function Clear-LocalPgEnvironment {
    Remove-Item Env:PGHOST,Env:PGPORT,Env:PGUSER,Env:PGPASSWORD,Env:PGDATABASE,Env:PGSSLMODE -ErrorAction SilentlyContinue
}
