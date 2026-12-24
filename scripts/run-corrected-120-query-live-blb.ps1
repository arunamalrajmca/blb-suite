$ErrorActionPreference = 'Stop'

function Stop-Run([string]$Message) {
    Write-Host ""
    Write-Host "[STOP] $Message" -ForegroundColor Red
    exit 1
}

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location $repoRoot

Write-Host "=== KJV Scripture Tools: Corrected 120-query live BLB validation ===" -ForegroundColor Cyan
Write-Host "[CHECK] Repository: $repoRoot"

$branch = (git branch --show-current).Trim()
if ($LASTEXITCODE -ne 0) { Stop-Run "Unable to read the current Git branch." }
if ($branch -ne 'tools/local-live-blb-criteria-comparison') {
    Stop-Run "Wrong branch '$branch'. Switch to tools/local-live-blb-criteria-comparison first. No files were changed."
}
Write-Host "[OK] Correct diagnostic branch."

$changes = @(git status --porcelain)
if ($LASTEXITCODE -ne 0) { Stop-Run "Unable to check Git working-tree status." }
if ($changes.Count -gt 0) {
    Write-Host ($changes -join [Environment]::NewLine)
    Stop-Run "Working tree is not clean. Commit or safely set aside these changes first. No files were changed."
}
Write-Host "[OK] Working tree clean."

$inputFile = Join-Path $repoRoot 'inputs/corrected-120-query-live-blb-input.json'
if (-not (Test-Path $inputFile)) { Stop-Run "Missing validation input: $inputFile" }
$input = Get-Content $inputFile -Raw | ConvertFrom-Json
if ($input.expectedCount -ne 120 -or $input.phrases.Count -ne 120) {
    Stop-Run "Expected exactly 120 query rows; found $($input.phrases.Count). No searches were started."
}
$phrases = @($input.phrases | ForEach-Object { [string]$_.phrase })
if (@($phrases | Select-Object -Unique).Count -ne 120) {
    Stop-Run "The input does not contain 120 distinct phrases. No searches were started."
}
if ($phrases | Where-Object { $_ -match '(?i)(^|\s)and(\s|$)' }) {
    Stop-Run "A query contains the standalone token 'and'. No searches were started."
}
Write-Host "[OK] 120 distinct KJV Criteria phrases; no standalone 'and'."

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

$env:BLB_CANDIDATE_INPUT = 'inputs/corrected-120-query-live-blb-input.json'
$env:BLB_VALIDATION_OUTPUT_DIR = 'artifacts/corrected-120-query-live-blb'
$env:BLB_SEARCH_CONCURRENCY = '2'
$env:BLB_SEARCH_TIMEOUT_MS = '45000'

Write-Host ""
Write-Host "[READY] Starting 120 actual BLB KJV Criteria searches." -ForegroundColor Green
Write-Host "[INFO] Concurrency=2; heartbeat=30 seconds."
Write-Host "[INFO] The runner opens a separate temporary Chromium profile; your normal browser profile and installed extension are untouched."
Write-Host "[INFO] Successful searches are checkpointed. Only failed or unresolved searches are retried."
Write-Host "[INFO] Keep the temporary Chromium window open until [COMPLETE]."
Write-Host "[INFO] Results: $repoRoot\artifacts\corrected-120-query-live-blb"
Write-Host ""

try {
    node (Join-Path $repoRoot 'scripts/run-refined-blb-phrase-validation.js')
    $runnerExit = $LASTEXITCODE
}
finally {
    Remove-Item Env:BLB_CANDIDATE_INPUT -ErrorAction SilentlyContinue
    Remove-Item Env:BLB_VALIDATION_OUTPUT_DIR -ErrorAction SilentlyContinue
    Remove-Item Env:BLB_SEARCH_CONCURRENCY -ErrorAction SilentlyContinue
    Remove-Item Env:BLB_SEARCH_TIMEOUT_MS -ErrorAction SilentlyContinue
}

if ($runnerExit -ne 0) {
    Stop-Run "Live BLB validation exited with code $runnerExit. Keep checkpoint.json and rerun this launcher to resume."
}
Write-Host ""
Write-Host "[OK] All 120 searches completed. Review results.json and results.csv before accepting any anchor." -ForegroundColor Green
