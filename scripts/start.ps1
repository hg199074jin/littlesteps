$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
    $env:PYTHONDONTWRITEBYTECODE = '1'
    py -3 -m littlesteps serve @args
    exit $LASTEXITCODE
} finally {
    Pop-Location
}
