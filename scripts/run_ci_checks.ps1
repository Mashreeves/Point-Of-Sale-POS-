# Till POS — CI-Style Verification Suite (Windows PowerShell)
$ErrorActionPreference = "Stop"

function Invoke-Step($Title, [scriptblock]$Cmd) {
    Write-Host "=== $Title ===" -ForegroundColor Cyan
    & $Cmd
    if ($LASTEXITCODE -ne 0) {
        Write-Error "CI Gate Failed at: $Title (exit code $LASTEXITCODE)"
        exit $LASTEXITCODE
    }
}

Invoke-Step "[1/5] Django System & Deployment Checks" {
    & ".venv\Scripts\python.exe" manage.py check
}

Invoke-Step "[2/5] Migration Drift Check (makemigrations --check)" {
    & ".venv\Scripts\python.exe" manage.py makemigrations --check --dry-run
}

Invoke-Step "[3/5] OpenAPI 3.0 Schema Validation (--fail-on-warn)" {
    & ".venv\Scripts\python.exe" manage.py spectacular --validate --fail-on-warn --file docs\openapi-v1.yaml
}

Invoke-Step "[4/5] Backend Pytest Suite (SQLite3 WAL, Isolation, RBAC, Security, Audit)" {
    & ".venv\Scripts\python.exe" -m pytest -v
}

Invoke-Step "[5/5] Frontend Pure ES-Module Unit Tests (Node)" {
    node --test frontend\tests\core.test.mjs
}

Write-Host "ALL CI QUALITY GATES PASSED." -ForegroundColor Green
