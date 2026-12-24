$ErrorActionPreference = 'Stop'

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$input = Join-Path $repoRoot 'inputs/corrected-119-query-editorial-changed-phrase-validation-input.json'
$runner = Join-Path $repoRoot 'scripts/run-refined-blb-phrase-validation.js'
$output = 'artifacts/corrected-119-query-editorial-change-validation'

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw 'Node.js is required. Install Node.js, reopen PowerShell, and rerun this script.'
}
if (-not (Test-Path $input)) { throw "Changed-phrase input is missing: $input" }
if (-not (Test-Path $runner)) { throw "Live BLB runner is missing: $runner" }

$inputData = Get-Content $input -Raw | ConvertFrom-Json
if ($inputData.expectedCount -ne 21 -or $inputData.phrases.Count -ne 21) {
    throw "Expected exactly 21 changed phrases; found $($inputData.phrases.Count). No searches started."
}

$env:BLB_CANDIDATE_INPUT = 'inputs/corrected-119-query-editorial-changed-phrase-validation-input.json'
$env:BLB_VALIDATION_OUTPUT_DIR = $output
$env:BLB_SEARCH_CONCURRENCY = '2'
$env:BLB_SEARCH_TIMEOUT_MS = '45000'

Write-Host '[READY] Editorial changed-phrase validation' -ForegroundColor Green
Write-Host '[INFO] Searches: 21 changed phrases only; unchanged baseline searches will not be repeated.'
Write-Host '[INFO] Concurrency: 2; heartbeat: every 30 seconds.'
Write-Host '[INFO] Results: ' (Join-Path $repoRoot $output)
Write-Host '[INFO] Keep the temporary Chromium window open until [COMPLETE].'
Write-Host ''

Push-Location $repoRoot
try {
    node $runner
    $runnerExit = $LASTEXITCODE
}
finally {
    Pop-Location
    Remove-Item Env:BLB_CANDIDATE_INPUT -ErrorAction SilentlyContinue
    Remove-Item Env:BLB_VALIDATION_OUTPUT_DIR -ErrorAction SilentlyContinue
    Remove-Item Env:BLB_SEARCH_CONCURRENCY -ErrorAction SilentlyContinue
    Remove-Item Env:BLB_SEARCH_TIMEOUT_MS -ErrorAction SilentlyContinue
}
if ($runnerExit -ne 0) {
    throw "Live BLB validation exited with code $runnerExit. Keep the checkpoint and retry only unresolved searches."
}
Write-Host '[OK] All 21 changed-phrase searches completed. Review results.json and results.csv before accepting any anchor.' -ForegroundColor Green
