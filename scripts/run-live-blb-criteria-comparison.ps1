$ErrorActionPreference = 'Stop'

function Stop-Run([string]$Message) {
    Write-Host ""
    Write-Host "[STOP] $Message" -ForegroundColor Red
    exit 1
}

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location $repoRoot

Write-Host "=== KJV Scripture Tools: Live BLB comparison ===" -ForegroundColor Cyan
Write-Host "[CHECK] Repository: $repoRoot"

$branch = (git branch --show-current).Trim()
if ($LASTEXITCODE -ne 0) { Stop-Run "Unable to read the current Git branch." }
if ($branch -ne 'tools/local-live-blb-criteria-comparison') {
    Stop-Run "Wrong branch '$branch'. Switch to tools/local-live-blb-criteria-comparison first. No files were changed."
}
Write-Host "[OK] Correct comparison branch."

$changes = @(git status --porcelain)
if ($LASTEXITCODE -ne 0) { Stop-Run "Unable to check Git working-tree status." }
if ($changes.Count -gt 0) {
    Write-Host ($changes -join [Environment]::NewLine)
    Stop-Run "Working tree is not clean. Commit or safely set aside these changes before running; this launcher will not overwrite them."
}
Write-Host "[OK] Working tree clean."

$node = Get-Command node -ErrorAction SilentlyContinue
$npm = Get-Command npm -ErrorAction SilentlyContinue
if (-not $node -or -not $npm) {
    Stop-Run "Node.js and npm are required. Install Node.js, reopen PowerShell, and run this command again."
}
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
    Write-Host "[SETUP] Installing project dependencies without creating or changing a lockfile..."
    npm install --no-save --package-lock=false
    if ($LASTEXITCODE -ne 0) { Stop-Run "npm install failed. Review the error above; no comparison searches were started." }
    if (-not (Test-Path $playwrightPackage)) { Stop-Run "Playwright installation did not produce the expected package." }
    $installedVersion = (Get-Content $playwrightPackage -Raw | ConvertFrom-Json).version
    if ($installedVersion -ne '1.63.0') { Stop-Run "Expected Playwright 1.63.0 but found $installedVersion." }
} else {
    Write-Host "[OK] Playwright 1.63.0 already installed."
}

Write-Host "[SETUP] Checking/installing Playwright Chromium..."
npx playwright install chromium
if ($LASTEXITCODE -ne 0) { Stop-Run "Playwright Chromium installation failed. No comparison searches were started." }

$runner = Join-Path $repoRoot 'scripts/live-blb-criteria-comparison.js'
$fixture = Join-Path $repoRoot 'tests/fixtures/holy-spirit-250-point-selection.txt'
if (-not (Test-Path $runner)) { Stop-Run "Comparison runner is missing: $runner" }
if (-not (Test-Path $fixture)) { Stop-Run "Source fixture is missing: $fixture" }

Write-Host ""
Write-Host "[READY] Starting the phrase-set preflight and live comparison." -ForegroundColor Green
Write-Host "[INFO] Expected phrase counts: 8 production + 136 experimental = 140 unique searches."
Write-Host "[INFO] Progress is printed after each search and every 30 seconds."
Write-Host "[INFO] Keep the temporary Chromium window open until the runner prints [COMPLETE]." 
Write-Host "[INFO] Press Ctrl+C to stop; completed successful searches are checkpointed and reused on the next run."
Write-Host "[INFO] Results folder: $repoRoot\artifacts\live-blb-criteria-comparison"
Write-Host ""

node $runner
$runnerExit = $LASTEXITCODE
if ($runnerExit -ne 0) {
    Stop-Run "Comparison runner exited with code $runnerExit. Checkpoint files, if created, are retained for resuming."
}
Write-Host ""
Write-Host "[OK] Runner exited successfully. Review results.json and results.csv in the artifacts folder." -ForegroundColor Green
