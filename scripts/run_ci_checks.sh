#!/usr/bin/env bash
# Till POS — CI-Style Verification Suite (Linux VPS / CI)
set -euo pipefail

echo "=== [1/5] Django System Checks ==="
python manage.py check

echo "=== [2/5] Migration Drift Check ==="
python manage.py makemigrations --check --dry-run

echo "=== [3/5] OpenAPI 3.0 Schema Validation ==="
python manage.py spectacular --validate --fail-on-warn --file /dev/null

echo "=== [4/5] Backend Pytest Suite ==="
pytest

echo "=== [5/5] Frontend Unit Tests ==="
node --test frontend/tests/core.test.mjs

echo "ALL CI QUALITY GATES PASSED."
