[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidatePattern('^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$')]
    [string]$Version,
    [ValidatePattern('^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$')]
    [string]$PreviousVersion,
    [string]$PostgresBase = 'postgres:17-alpine'
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

function Invoke-Docker {
    & docker @args
    if ($LASTEXITCODE -ne 0) { throw "Docker failed: $($args[0]) (exit code $LASTEXITCODE)" }
}

function Get-ImageId([string]$Image) {
    $result = Invoke-Docker image inspect --platform linux/amd64 --format '{{.Id}} {{.Os}}/{{.Architecture}}' $Image
    if ($result -cnotmatch '^(sha256:[0-9a-f]{64}) linux/amd64$') {
        throw "Expected a linux/amd64 image: $Image"
    }
    return $Matches[1]
}

$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$releases = Join-Path $root 'production-releases'
$release = Join-Path $releases $Version
if (Test-Path -LiteralPath $release) { throw "Release already exists: $release" }
if ($Version -ceq $PreviousVersion) { throw 'PreviousVersion must differ from Version' }
[void][IO.Directory]::CreateDirectory($releases)
$staging = Join-Path $releases ('.build-' + [guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($staging)
$previousAssets = Join-Path $staging 'previous-assets'
[void][IO.Directory]::CreateDirectory($previousAssets)
$previousContainer = $null

try {
    $postgresId = Get-ImageId $PostgresBase
    $postgresVersion = Invoke-Docker run --rm --network none --entrypoint postgres $PostgresBase --version
    if ($postgresVersion -cnotmatch '^postgres \(PostgreSQL\) 17\.') { throw 'A PostgreSQL 17 base image is required' }
    $postgres = 'life-dashboard-postgres:17-' + $postgresId.Substring(7, 16)
    Invoke-Docker image tag $PostgresBase $postgres

    if ($PreviousVersion) {
        $previousContainer = (Invoke-Docker create "life-dashboard-frontend:$PreviousVersion").Trim()
        Invoke-Docker cp "${previousContainer}:/opt/life-dashboard/build-assets/." $previousAssets
    }

    $backend = "life-dashboard-backend:$Version"
    $frontend = "life-dashboard-frontend:$Version"
    $versionLabel = "org.opencontainers.image.version=$Version"
    Invoke-Docker buildx build --platform linux/amd64 --load --label $versionLabel -t $backend (Join-Path $root 'backend')
    Invoke-Docker buildx build --platform linux/amd64 --load --label $versionLabel -t $frontend `
        --build-context "previous-assets=$previousAssets" `
        --build-context "nginx-config=$(Join-Path $root 'docker/nginx')" (Join-Path $root 'frontend')

    $releaseEnv = Join-Path $staging 'release.env'
    [IO.File]::WriteAllLines($releaseEnv, @(
        "RELEASE_VERSION=$Version"
        "BACKEND_IMAGE=$backend"
        "FRONTEND_IMAGE=$frontend"
        "POSTGRES_IMAGE=$postgres"
        "BACKEND_IMAGE_ID=$(Get-ImageId $backend)"
        "FRONTEND_IMAGE_ID=$(Get-ImageId $frontend)"
        "POSTGRES_IMAGE_ID=$postgresId"
    ), [Text.Encoding]::ASCII)

    $tarPath = Join-Path $staging 'images.tar'
    $archive = Join-Path $staging 'images.tar.gz'
    Invoke-Docker image save --platform linux/amd64 --output $tarPath $backend $frontend $postgres
    $source = [IO.File]::OpenRead($tarPath)
    try {
        $output = [IO.File]::Create($archive)
        try {
            $gzip = [IO.Compression.GZipStream]::new($output, [IO.Compression.CompressionLevel]::Fastest, $true)
            try { $source.CopyTo($gzip) } finally { $gzip.Dispose() }
        } finally { $output.Dispose() }
    } finally { $source.Dispose() }
    $checksums = foreach ($name in 'release.env', 'images.tar.gz') {
        $hash = (Get-FileHash -LiteralPath (Join-Path $staging $name) -Algorithm SHA256).Hash.ToLowerInvariant()
        "$hash  $name"
    }
    [IO.File]::WriteAllLines((Join-Path $staging 'SHA256SUMS'), $checksums, [Text.Encoding]::ASCII)
    Remove-Item -LiteralPath $tarPath
    Get-ChildItem -LiteralPath $previousAssets -File | Remove-Item -ErrorAction Stop
    Remove-Item -LiteralPath $previousAssets
    Move-Item -LiteralPath $staging -Destination $release
    Write-Output "Release ready: $release"
} finally {
    if ($previousContainer) { Invoke-Docker container rm $previousContainer | Out-Null }
    if (Test-Path -LiteralPath $staging) {
        $resolved = (Resolve-Path -LiteralPath $staging).Path
        $parent = (Resolve-Path -LiteralPath $releases).Path
        if ((Split-Path -Parent $resolved) -cne $parent -or (Split-Path -Leaf $resolved) -cnotmatch '^\.build-[0-9a-f]{32}$') {
            throw "Unexpected build staging directory: $resolved"
        }
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
