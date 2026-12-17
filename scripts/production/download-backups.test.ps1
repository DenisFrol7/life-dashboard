$ErrorActionPreference = 'Stop'
$day = [DateTime]::UtcNow.Date
$today = 'daily-{0:yyyy-MM-dd}.zip' -f $day
$yesterday = 'daily-{0:yyyy-MM-dd}.zip' -f $day.AddDays(-1)
$boundary = 'daily-{0:yyyy-MM-dd}.zip' -f $day.AddDays(-29)
$old = 'daily-{0:yyyy-MM-dd}.zip' -f $day.AddDays(-30)
$work = Join-Path ([IO.Path]::GetTempPath()) ('life-dashboard-download-test-' + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $work
$fixtureEnv = @('LD_TEST_REMOTE', 'LD_TEST_TRACE', 'LD_TEST_CONFIRMED', 'LD_TEST_CONFIRMED_ONCE')
$previousEnv = @{}
foreach ($key in $fixtureEnv) { $previousEnv[$key] = [Environment]::GetEnvironmentVariable($key) }

try {
    $remote = Join-Path $work 'remote'
    $backupRoot = Join-Path $work 'Destination with spaces'
    $archives = Join-Path $backupRoot 'archives'
    $null = New-Item -ItemType Directory -Path $remote, $archives
    $trace = Join-Path $work 'transfers'
    $dummyKey = Join-Path $work 'dummy key'
    $null = New-Item -ItemType File -Path $trace, $dummyKey
    $fakeScp = Join-Path $work 'test-scp.ps1'
    @'
$ErrorActionPreference = 'Stop'
foreach ($option in @('-s', 'IdentitiesOnly=yes', 'BatchMode=yes', 'StrictHostKeyChecking=yes', 'ConnectTimeout=20')) {
    if ($args -cnotcontains $option) { exit 3 }
}
if ($args[-2] -cnotmatch '^ld-backup@backup\.example:/backups/(SHA256SUMS|daily-[0-9-]+\.zip)$') { exit 4 }
$name = $Matches[1]
Add-Content -LiteralPath $env:LD_TEST_TRACE -Value $name
$source = Join-Path $env:LD_TEST_REMOTE $name
if ($env:LD_TEST_CONFIRMED -and [IO.File]::Exists($env:LD_TEST_CONFIRMED) -and
    $name -eq 'SHA256SUMS' -and $args[-1].EndsWith('.confirmed')) {
    $source = $env:LD_TEST_CONFIRMED
}
if (-not [IO.File]::Exists($source)) { exit 5 }
[IO.File]::Copy($source, $args[-1])
if ($env:LD_TEST_CONFIRMED_ONCE -eq 'yes' -and $source -eq $env:LD_TEST_CONFIRMED) {
    Remove-Item -LiteralPath $source
}
exit 0
'@ | Set-Content -LiteralPath $fakeScp -Encoding Ascii
    $env:LD_TEST_REMOTE = $remote
    $env:LD_TEST_TRACE = $trace
    $manifest = Join-Path $remote 'SHA256SUMS'
    $downloader = Join-Path $PSScriptRoot 'download-backups.ps1'
    $parameters = @{
        Server = 'backup.example'
        BackupRoot = $backupRoot
        PrivateKeyPath = $dummyKey
        ScpCommand = $fakeScp
        RetryDelaySeconds = 0
    }

    function Assert-True([bool]$Condition, [string]$Message) {
        if (-not $Condition) { throw $Message }
    }
    function Save-Manifest([string[]]$Names) {
        $entries = foreach ($name in $Names) {
            $hash = (Get-FileHash -LiteralPath (Join-Path $remote $name)).Hash.ToLowerInvariant()
            "$hash  $name"
        }
        [IO.File]::WriteAllLines($manifest, [string[]]$entries)
    }
    function Invoke-Download([int]$ExpectedCode) {
        & $downloader @parameters
        if ($LASTEXITCODE -ne $ExpectedCode) { throw "Expected exit $ExpectedCode, got $LASTEXITCODE." }
    }

    [IO.File]::WriteAllText((Join-Path $remote $today), 'verified original')
    Save-Manifest @($today)
    foreach ($name in @($old, $boundary, $yesterday, 'pre-release.zip', 'daily-2026-02-31.zip')) {
        [IO.File]::WriteAllText((Join-Path $archives $name), 'local copy')
    }
    Invoke-Download 0
    $local = Join-Path $archives $today
    Assert-True ([IO.File]::ReadAllText($local) -eq 'verified original') 'Initial download failed.'
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $archives $old))) '30-day rotation did not remove the expired archive.'
    foreach ($name in @($boundary, $yesterday, 'pre-release.zip', 'daily-2026-02-31.zip')) {
        Assert-True (Test-Path -LiteralPath (Join-Path $archives $name)) "Rotation incorrectly removed $name."
    }
    Clear-Content -LiteralPath $trace
    Invoke-Download 0
    Assert-True ((@(Get-Content -LiteralPath $trace) -join ',') -eq 'SHA256SUMS,SHA256SUMS') 'Unchanged ZIP was downloaded again.'

    [IO.File]::WriteAllText((Join-Path $remote $today), 'replacement')
    Save-Manifest @($today)
    [IO.File]::WriteAllText((Join-Path $remote $today), 'bad transfer')
    Invoke-Download 1
    Assert-True ([IO.File]::ReadAllText($local) -eq 'verified original') 'Corrupt replacement overwrote a valid archive.'
    Remove-Item -LiteralPath (Join-Path $remote $today)
    Invoke-Download 1
    Assert-True ([IO.File]::ReadAllText($local) -eq 'verified original') 'Missing replacement affected a valid archive.'

    [IO.File]::WriteAllText((Join-Path $remote $today), 'replacement')
    $env:LD_TEST_CONFIRMED = Join-Path $work 'changed-manifest'
    [IO.File]::WriteAllText($env:LD_TEST_CONFIRMED, 'changed during transfer')
    Invoke-Download 1
    Assert-True ([IO.File]::ReadAllText($local) -eq 'verified original') 'Changing manifest overwrote a valid archive.'
    $env:LD_TEST_CONFIRMED_ONCE = 'yes'
    Invoke-Download 0
    Remove-Item Env:LD_TEST_CONFIRMED, Env:LD_TEST_CONFIRMED_ONCE
    Assert-True ([IO.File]::ReadAllText($local) -eq 'replacement') 'Verified replacement was not installed.'

    [IO.File]::WriteAllText((Join-Path $archives $old), 'last older backup')
    [IO.File]::WriteAllText((Join-Path $remote $yesterday), 'old remote copy')
    Save-Manifest @($yesterday)
    Invoke-Download 1
    Assert-True (Test-Path -LiteralPath (Join-Path $archives $old)) 'Stale server publication caused rotation.'

    $log = Join-Path $backupRoot 'logs\backup.log'
    [IO.File]::WriteAllText($log, ('x' * 1MB))
    [IO.File]::WriteAllText($manifest, (('0' * 64) + '  ../bad.zip'))
    Clear-Content -LiteralPath $trace
    Invoke-Download 1
    Assert-True ((@(Get-Content -LiteralPath $trace) -join ',') -eq 'SHA256SUMS,SHA256SUMS,SHA256SUMS') 'An unsafe archive name was requested.'
    Assert-True (Test-Path -LiteralPath "$log.1") 'Log rotation did not run.'
    Assert-True (-not (Get-ChildItem -LiteralPath $archives -Directory)) 'Temporary transfer directories remained.'
    Write-Host 'Windows backup transfer, retry, verified replacement, rotation and log tests passed.'
}
finally {
    foreach ($key in $fixtureEnv) { [Environment]::SetEnvironmentVariable($key, $previousEnv[$key]) }
    Remove-Item -LiteralPath $work -Recurse -Force
}
