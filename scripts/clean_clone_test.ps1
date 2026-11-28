<#
.SYNOPSIS
  Clean-clone verification test following ONLY the README Quickstart.
.DESCRIPTION
  Clones the repository into an isolated temporary folder, copies .env.example
  to .env, starts the full Docker Compose stack, runs scripts/smoke_test.py,
  and tears down containers, volumes, and the temporary folder.
.EXAMPLE
  .\scripts\clean_clone_test.ps1
  .\scripts\clean_clone_test.ps1 -RepoSource "https://github.com/Ankit-Tank/flagsmith-dry-run-lab.git"
#>
param(
    [string]$RepoSource = "",
    [int]$TimeoutSeconds = 180,
    [string]$FlagsmithHostPort = ""
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
if ([string]::IsNullOrWhiteSpace($RepoSource)) {
    $RepoSource = $RepoRoot
}

$TmpDir = Join-Path ([System.IO.Path]::GetTempPath()) ("dryrun-clean-clone-" + [System.Guid]::NewGuid().ToString("N").Substring(0, 8))
$CloneDir = Join-Path $TmpDir "flagsmith-dry-run-lab"
$ApiPort = if ($env:API_HOST_PORT) { $env:API_HOST_PORT } else { "8005" }
$ApiUrl = "http://localhost:$ApiPort"

New-Item -ItemType Directory -Path $TmpDir -Force | Out-Null

$composeFlags = @()
if ([Console]::IsOutputRedirected) {
    $env:COMPOSE_ANSI = "never"
    $env:BUILDKIT_PROGRESS = "plain"
    $composeFlags += "--progress=plain"
}

try {
    Write-Host "Cloning '$RepoSource' into '$CloneDir'..."
    git clone --depth 1 $RepoSource $CloneDir
    if ($LASTEXITCODE -ne 0) {
        throw "git clone failed with exit code $LASTEXITCODE."
    }

    Push-Location $CloneDir
    try {
        Write-Host "Following README Quickstart: Copy-Item .env.example .env && docker compose up -d --build"
        Copy-Item ".env.example" ".env"
        if (-not [string]::IsNullOrWhiteSpace($FlagsmithHostPort)) {
            $envContent = (Get-Content ".env") -replace '^FLAGSMITH_HOST_PORT=.*$', "FLAGSMITH_HOST_PORT=$FlagsmithHostPort"
            Set-Content -Path ".env" -Value $envContent -Encoding UTF8
            Write-Host "Applied FlagsmithHostPort override: FLAGSMITH_HOST_PORT=$FlagsmithHostPort"
        }

        docker compose @composeFlags up -d --build
        if ($LASTEXITCODE -ne 0) {
            throw "docker compose up -d --build failed with exit code $LASTEXITCODE."
        }

        Write-Host "Running scripts/smoke_test.py..."
        $venvPython = Join-Path $RepoRoot "backend\.venv\Scripts\python.exe"
        $hostHasHttpx = $false
        if (Get-Command python -ErrorAction SilentlyContinue) {
            python -c "import httpx" 2>$null
            if ($LASTEXITCODE -eq 0) {
                $hostHasHttpx = $true
            }
        }

        if ($hostHasHttpx) {
            python "scripts/smoke_test.py" --api-url $ApiUrl --timeout $TimeoutSeconds
        } elseif (Test-Path $venvPython) {
            & $venvPython "scripts/smoke_test.py" --api-url $ApiUrl --timeout $TimeoutSeconds
        } else {
            Write-Host "Host Python lacks httpx; running smoke_test.py inside the seed container image..."
            docker compose run --rm --no-deps --entrypoint python seed smoke_test.py --api-url "http://simulator-api:8005" --timeout $TimeoutSeconds
        }

        if ($LASTEXITCODE -ne 0) {
            throw "scripts/smoke_test.py failed with exit code $LASTEXITCODE."
        }

        Write-Host "Clean-clone verification PASSED."
    } finally {
        Write-Host "Tearing down Docker Compose stack in '$CloneDir'..."
        $prevPref = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        cmd /c "docker compose down -v --remove-orphans >nul 2>&1"
        $ErrorActionPreference = $prevPref
        Pop-Location
    }
} finally {
    if (Test-Path $TmpDir) {
        Remove-Item -Recurse -Force $TmpDir -ErrorAction SilentlyContinue
    }
}

