$ErrorActionPreference = 'Stop'

function Stop-Run([string]$Message) {
    Write-Host ""
    Write-Host "[STOP] $Message" -ForegroundColor Red
    exit 1
}

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location $repoRoot

Write-Host "=== KJV Scripture Tools: shell-only Criteria follow-up ===" -ForegroundColor Cyan
Write-Host "[CHECK] Repository: $repoRoot"

$branch = (git branch --show-current).Trim()
if ($LASTEXITCODE -ne 0) { Stop-Run "Unable to read the current Git branch." }
if ($branch -ne 'tools/local-live-blb-criteria-comparison') {
    Stop-Run "Wrong branch '$branch'. Switch to tools/local-live-blb-criteria-comparison first. No files were changed."
}
Write-Host "[OK] Correct diagnostic branch."

$changes = @(git status --porcelain --untracked-files=all)
if ($LASTEXITCODE -ne 0) { Stop-Run "Unable to check Git working-tree status." }
$unexpectedChanges = @($changes | Where-Object {
    -not ($_.StartsWith('?? artifacts/shell-only-criteria-followup/') -or
          $_.StartsWith('?? artifacts\shell-only-criteria-followup\'))
})
if ($unexpectedChanges.Count -gt 0) {
    Write-Host ($unexpectedChanges -join [Environment]::NewLine)
    Stop-Run "Tracked changes or unrelated untracked files are present. No files were changed."
}
Write-Host "[OK] No tracked changes or unrelated untracked files."

# Preserve the earlier unquoted run before starting the corrected URL format.
$outputDir = Join-Path $repoRoot 'artifacts/shell-only-criteria-followup'
$checkpointPath = Join-Path $outputDir 'checkpoint.json'
$reuseQuotedCheckpoint = $false
if (Test-Path $checkpointPath) {
    try {
        $savedCheckpoint = Get-Content $checkpointPath -Raw | ConvertFrom-Json
        $savedRows = @($savedCheckpoint.summary.results | Where-Object { $_ })
        $incompatibleRows = @($savedRows | Where-Object {
            $_.criteriaUrlVersion -ne 2 -or $_.url -notmatch '\?Criteria=%22'
        })
        $reuseQuotedCheckpoint = $savedRows.Count -gt 0 -and $incompatibleRows.Count -eq 0
    } catch { $reuseQuotedCheckpoint = $false }
}
if ((Test-Path $outputDir) -and -not $reuseQuotedCheckpoint) {
    $archiveRoot = Join-Path (Split-Path $repoRoot -Parent) 'blb-suite-artifacts-preserved'
    New-Item -ItemType Directory -Path $archiveRoot -Force | Out-Null
    $archiveName = 'shell-only-criteria-followup-unquoted-' + (Get-Date -Format 'yyyyMMdd-HHmmss')
    $archiveDir = Join-Path $archiveRoot $archiveName
    if (Test-Path $archiveDir) { Stop-Run "Archive destination already exists: $archiveDir. No files were changed." }
    Move-Item $outputDir $archiveDir
    Write-Host "[PRESERVED] Previous unquoted results archived at $archiveDir" -ForegroundColor Yellow
} elseif ($reuseQuotedCheckpoint) {
    Write-Host "[RESUME] Existing quoted-URL checkpoint detected; successful corrected searches will be preserved."
}

$inputFile = Join-Path $repoRoot 'shell-only-criteria-followup-input.json'
if (-not (Test-Path $inputFile)) { Stop-Run "Missing source-context input: $inputFile" }
$input = Get-Content $inputFile -Raw | ConvertFrom-Json
if ($input.expectedCount -ne 44 -or $input.phrases.Count -ne 44) {
    Stop-Run "Expected exactly 44 connector-safe shell-only Criteria follow-up anchors; found $($input.phrases.Count). No searches were started."
}
Write-Host "[OK] 44 exact-KJV searches across 19 source points."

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

$env:BLB_CANDIDATE_INPUT = 'shell-only-criteria-followup-input.json'
$env:BLB_VALIDATION_OUTPUT_DIR = 'artifacts/shell-only-criteria-followup'
$env:BLB_SEARCH_CONCURRENCY = '2'
$env:BLB_SEARCH_TIMEOUT_MS = '45000'

Write-Host ""
Write-Host "[READY] Starting 44 actual BLB Criteria searches." -ForegroundColor Green
Write-Host "[INFO] Concurrency=2; heartbeat=30 seconds."
Write-Host "[INFO] Every Criteria phrase is double-quoted; URLs retain BLB's t=KJV and result-section fragment."
Write-Host "[INFO] Previous URL-format checkpoints are intentionally not reusable unless they match the canonical quoted KJV URL."
Write-Host "[INFO] The runner opens a separate temporary Chromium profile; your normal browser profile is untouched."
Write-Host "[INFO] Successful searches and checkpoints are preserved. Only failed or unresolved searches are retried."
Write-Host "[INFO] Keep the temporary Chromium window open until [COMPLETE]."
Write-Host "[INFO] Results: $repoRoot\artifacts\shell-only-criteria-followup"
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
Write-Host "[OK] All 44 BLB searches completed. Review results.json and results.csv before accepting any anchor." -ForegroundColor Green

})
if ($unexpectedChanges.Count -gt 0) {
    Write-Host ($unexpectedChanges -join [Environment]::NewLine)
    Stop-Run "Tracked changes or unrelated untracked files are present. No files were changed."
}
Write-Host "[OK] No tracked changes or unrelated untracked files."

# Preserve the earlier unquoted run before starting the corrected URL format.
$outputDir = Join-Path $repoRoot 'artifacts/shell-only-criteria-followup'
$checkpointPath = Join-Path $outputDir 'checkpoint.json'
$reuseQuotedCheckpoint = $false
if (Test-Path $checkpointPath) {
    try {
        $savedCheckpoint = Get-Content $checkpointPath -Raw | ConvertFrom-Json
        $savedRows = @($savedCheckpoint.summary.results | Where-Object { $_ })
        $incompatibleRows = @($savedRows | Where-Object {
            $_.criteriaUrlVersion -ne 3 -or $_.url -notmatch '\\?Criteria=%22.*&t=KJV#s=s_primary_0_1
        })
        $reuseQuotedCheckpoint = $savedRows.Count -gt 0 -and $incompatibleRows.Count -eq 0
    } catch { $reuseQuotedCheckpoint = $false }
}
if ((Test-Path $outputDir) -and -not $reuseQuotedCheckpoint) {
    $archiveRoot = Join-Path (Split-Path $repoRoot -Parent) 'blb-suite-artifacts-preserved'
    New-Item -ItemType Directory -Path $archiveRoot -Force | Out-Null
    $archiveName = 'shell-only-criteria-followup-unquoted-' + (Get-Date -Format 'yyyyMMdd-HHmmss')
    $archiveDir = Join-Path $archiveRoot $archiveName
    if (Test-Path $archiveDir) { Stop-Run "Archive destination already exists: $archiveDir. No files were changed." }
    Move-Item $outputDir $archiveDir
    Write-Host "[PRESERVED] Previous unquoted results archived at $archiveDir" -ForegroundColor Yellow
} elseif ($reuseQuotedCheckpoint) {
    Write-Host "[RESUME] Existing quoted-URL checkpoint detected; successful corrected searches will be preserved."
}

$inputFile = Join-Path $repoRoot 'shell-only-criteria-followup-input.json'
if (-not (Test-Path $inputFile)) { Stop-Run "Missing source-context input: $inputFile" }
$input = Get-Content $inputFile -Raw | ConvertFrom-Json
if ($input.expectedCount -ne 44 -or $input.phrases.Count -ne 44) {
    Stop-Run "Expected exactly 44 connector-safe shell-only Criteria follow-up anchors; found $($input.phrases.Count). No searches were started."
}
Write-Host "[OK] 44 exact-KJV searches across 19 source points."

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

$env:BLB_CANDIDATE_INPUT = 'shell-only-criteria-followup-input.json'
$env:BLB_VALIDATION_OUTPUT_DIR = 'artifacts/shell-only-criteria-followup'
$env:BLB_SEARCH_CONCURRENCY = '2'
$env:BLB_SEARCH_TIMEOUT_MS = '45000'

Write-Host ""
Write-Host "[READY] Starting 44 actual BLB Criteria searches." -ForegroundColor Green
Write-Host "[INFO] Concurrency=2; heartbeat=30 seconds."
Write-Host "[INFO] Every Criteria phrase is double-quoted; URLs contain only Criteria (no t=KJV or result fragment)."
Write-Host "[INFO] Previous unquoted-URL checkpoints are intentionally not reusable."
Write-Host "[INFO] The runner opens a separate temporary Chromium profile; your normal browser profile is untouched."
Write-Host "[INFO] Successful searches and checkpoints are preserved. Only failed or unresolved searches are retried."
Write-Host "[INFO] Keep the temporary Chromium window open until [COMPLETE]."
Write-Host "[INFO] Results: $repoRoot\artifacts\shell-only-criteria-followup"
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
Write-Host "[OK] All 44 BLB searches completed. Review results.json and results.csv before accepting any anchor." -ForegroundColor Green

        })
        $reuseQuotedCheckpoint = $savedRows.Count -gt 0 -and $incompatibleRows.Count -eq 0
    } catch { $reuseQuotedCheckpoint = $false }
}
if ((Test-Path $outputDir) -and -not $reuseQuotedCheckpoint) {
    $archiveRoot = Join-Path (Split-Path $repoRoot -Parent) 'blb-suite-artifacts-preserved'
    New-Item -ItemType Directory -Path $archiveRoot -Force | Out-Null
    $archiveName = 'shell-only-criteria-followup-unquoted-' + (Get-Date -Format 'yyyyMMdd-HHmmss')
    $archiveDir = Join-Path $archiveRoot $archiveName
    if (Test-Path $archiveDir) { Stop-Run "Archive destination already exists: $archiveDir. No files were changed." }
    Move-Item $outputDir $archiveDir
    Write-Host "[PRESERVED] Previous unquoted results archived at $archiveDir" -ForegroundColor Yellow
} elseif ($reuseQuotedCheckpoint) {
    Write-Host "[RESUME] Existing quoted-URL checkpoint detected; successful corrected searches will be preserved."
}

$inputFile = Join-Path $repoRoot 'shell-only-criteria-followup-input.json'
if (-not (Test-Path $inputFile)) { Stop-Run "Missing source-context input: $inputFile" }
$input = Get-Content $inputFile -Raw | ConvertFrom-Json
if ($input.expectedCount -ne 44 -or $input.phrases.Count -ne 44) {
    Stop-Run "Expected exactly 44 connector-safe shell-only Criteria follow-up anchors; found $($input.phrases.Count). No searches were started."
}
Write-Host "[OK] 44 exact-KJV searches across 19 source points."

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

$env:BLB_CANDIDATE_INPUT = 'shell-only-criteria-followup-input.json'
$env:BLB_VALIDATION_OUTPUT_DIR = 'artifacts/shell-only-criteria-followup'
$env:BLB_SEARCH_CONCURRENCY = '2'
$env:BLB_SEARCH_TIMEOUT_MS = '45000'

Write-Host ""
Write-Host "[READY] Starting 44 actual BLB Criteria searches." -ForegroundColor Green
Write-Host "[INFO] Concurrency=2; heartbeat=30 seconds."
Write-Host "[INFO] Every Criteria phrase is double-quoted; URLs contain only Criteria (no t=KJV or result fragment)."
Write-Host "[INFO] Previous unquoted-URL checkpoints are intentionally not reusable."
Write-Host "[INFO] The runner opens a separate temporary Chromium profile; your normal browser profile is untouched."
Write-Host "[INFO] Successful searches and checkpoints are preserved. Only failed or unresolved searches are retried."
Write-Host "[INFO] Keep the temporary Chromium window open until [COMPLETE]."
Write-Host "[INFO] Results: $repoRoot\artifacts\shell-only-criteria-followup"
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
Write-Host "[OK] All 44 BLB searches completed. Review results.json and results.csv before accepting any anchor." -ForegroundColor Green
