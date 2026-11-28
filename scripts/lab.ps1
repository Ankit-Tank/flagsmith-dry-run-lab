<#
.SYNOPSIS
  Windows PowerShell helper for Flagsmith Dry-Run Lab Docker Compose stack.
.EXAMPLE
  .\scripts\lab.ps1 up
  .\scripts\lab.ps1 smoke
  .\scripts\lab.ps1 logs
  .\scripts\lab.ps1 down
  .\scripts\lab.ps1 reset
#>
param(
    [Parameter(Position = 0)]
    [ValidateSet("up", "down", "reset", "logs", "smoke", "config", "build")]
    [string]$Action = "up"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
Push-Location $RepoRoot

try {
    if (-not (Test-Path ".env") -and (Test-Path ".env.example")) {
        Copy-Item ".env.example" ".env"
        Write-Host "Created .env from .env.example"
    }

    $composeFlags = @()
    if ([Console]::IsOutputRedirected) {
        $env:COMPOSE_ANSI = "never"
        $env:BUILDKIT_PROGRESS = "plain"
        $composeFlags += "--progress=plain"
    }

    switch ($Action) {
        "up" {
            docker compose @composeFlags up -d --build
            if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        }
        "build" {
            docker compose @composeFlags build
            if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        }
        "down" {
            docker compose @composeFlags down
            if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        }
        "reset" {
            docker compose @composeFlags down -v
            if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        }
        "logs" {
            docker compose @composeFlags logs -f --tail=100
            if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        }
        "config" {
            docker compose @composeFlags config -q
            if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
            Write-Host "docker-compose.yml configuration is valid."
        }
        "smoke" {
            $venvPython = Join-Path $RepoRoot "backend\.venv\Scripts\python.exe"
            if (Test-Path $venvPython) {
                & $venvPython (Join-Path $RepoRoot "scripts\smoke_test.py")
            } else {
                python (Join-Path $RepoRoot "scripts\smoke_test.py")
            }
            if ($LASTEXITCODE -ne 0) {
                exit $LASTEXITCODE
            }
        }
    }
} finally {
    Pop-Location
}
