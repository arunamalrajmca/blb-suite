$ErrorActionPreference = 'Stop'

function Stop-Run([string]$Message) {
    Write-Host ""
    Write-Host "[STOP] $Message" -ForegroundColor Red
    exit 1
}

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location $repoRoot

Write-Host "=== KJV Scripture Tools: Source-context live BLB validation ===" -ForegroundColor Cyan
Write-Host "[CHECK] Repository: $repoRoot"

$branch = (git branch --show-current).Trim()
if ($LASTEXITCODE -ne 0) { Stop-Run "Unable to read the current Git branch." }
$allowedBranches = @('tools/local-live-blb-criteria-comparison', 'fix/source-context-blb-frame-extraction')
if ($branch -notin $allowedBranches) {
    Stop-Run "Wrong branch '$branch'. Switch to one of the designated diagnostic branches first. No files were changed."
}
Write-Host "[OK] Correct diagnostic branch: $branch"

$changes = @(git status --porcelain --untracked-files=all)
if ($LASTEXITCODE -ne 0) { Stop-Run "Unable to check Git working-tree status." }
# The runner's own untracked output is resumable state, not a source change.
# Permit only this exact diagnostic output directory; block every other change.
$unexpectedChanges = @($changes | Where-Object {
    $_ -notmatch '^\?\? artifacts/source-context-correction-live-blb(?:/|$)'
})
if ($unexpectedChanges.Count -gt 0) {
    Write-Host ($unexpectedChanges -join [Environment]::NewLine)
    Stop-Run "Working tree has changes outside the diagnostic output directory. Preserve them and resolve before running."
}
if ($changes.Count -gt 0) {
    Write-Host "[OK] Preserving existing source-context diagnostic artifacts for checkpoint resume."
} else {
    Write-Host "[OK] Working tree clean."
}

$inputFile = Join-Path $repoRoot 'source-context-correction-live-blb-input.json'
if (-not (Test-Path $inputFile)) { Stop-Run "Missing source-context input: $inputFile" }
$input = Get-Content $inputFile -Raw | ConvertFrom-Json
if ($input.expectedCount -ne 19 -or $input.phrases.Count -ne 19) {
    Stop-Run "Expected exactly 19 source-context candidates; found $($input.phrases.Count). No searches were started."
}
Write-Host "[OK] 19 individually attributed candidate searches."

$node = Get-Command node -ErrorAction SilentlyContinue
$npm = Get-Command npm -ErrorAction SilentlyContinue
if (-not $node -or -not $npm) { Stop-Run "Node.js and npm are required." }
Write-Host "[OK] Node: $(node --version)"
Write-Host "[OK] npm:  $(npm --version)"

$playwrightPackage = Join-Path $repoRoot 'node_modules/@playwright/test/package.json'
$playwrightReady = $false
if (Test-Path $playwrightPackage) {
    try {
        $installedVersion = (Get-Content $playwrightPackage -Raw | ConvertFrom-Json).version
        if ($installedVersion -eq '1.63.0') { $playwrightReady = $true }
    } catch { $playwrightReady = $false }
}
if (-not $playwrightReady) {
    Write-Host "[SETUP] Installing project dependencies without changing a lockfile..."
    npm install --no-save --package-lock=false
    if ($LASTEXITCODE -ne 0) { Stop-Run "npm install failed. No BLB searches were started." }
    if (-not (Test-Path $playwrightPackage)) { Stop-Run "Playwright package was not installed." }
    $installedVersion = (Get-Content $playwrightPackage -Raw | ConvertFrom-Json).version
    if ($installedVersion -ne '1.63.0') { Stop-Run "Expected Playwright 1.63.0 but found $installedVersion." }
} else {
    Write-Host "[OK] Playwright 1.63.0 already installed."
}

Write-Host "[SETUP] Checking/installing Playwright Chromium..."
npx playwright install chromium
if ($LASTEXITCODE -ne 0) { Stop-Run "Chromium installation failed. No BLB searches were started." }

$env:BLB_CANDIDATE_INPUT = 'source-context-correction-live-blb-input.json'
$env:BLB_VALIDATION_OUTPUT_DIR = 'artifacts/source-context-correction-live-blb'
$env:BLB_SEARCH_CONCURRENCY = '2'
$env:BLB_SEARCH_TIMEOUT_MS = '45000'

Write-Host ""
Write-Host "[READY] Starting 19 actual BLB Criteria searches." -ForegroundColor Green
Write-Host "[INFO] Concurrency=2; heartbeat=30 seconds."
Write-Host "[INFO] The runner opens a separate temporary Chromium profile; your normal browser profile is untouched."
Write-Host "[INFO] Successful searches and checkpoints are preserved. Only failed or unresolved searches are retried."
Write-Host "[INFO] Keep the temporary Chromium window open until [COMPLETE]."
Write-Host "[INFO] Results: $repoRoot\artifacts\source-context-correction-live-blb"
Write-Host ""

node (Join-Path $repoRoot 'scripts/run-refined-blb-phrase-validation.js')
$runnerExit = $LASTEXITCODE

Remove-Item Env:BLB_CANDIDATE_INPUT -ErrorAction SilentlyContinue
Remove-Item Env:BLB_VALIDATION_OUTPUT_DIR -ErrorAction SilentlyContinue
Remove-Item Env:BLB_SEARCH_CONCURRENCY -ErrorAction SilentlyContinue
Remove-Item Env:BLB_SEARCH_TIMEOUT_MS -ErrorAction SilentlyContinue

if ($runnerExit -ne 0) {
    Stop-Run "Live BLB validation exited with code $runnerExit. Keep checkpoint.json and rerun this launcher to resume."
}
Write-Host ""
Write-Host "[OK] All 19 BLB searches completed. Review results.json and results.csv before accepting any anchor." -ForegroundColor Green
