[CmdletBinding()]
param(
  [ValidateSet('All', 'Chrome', 'Brave')]
  [string]$Browser = 'All',
  [switch]$Headed,
  [string]$TestFile = 'tests/browser/generic-selection-extraction.spec.js'
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$extensionPath = Join-Path $repoRoot 'extension'
$testPath = Join-Path $repoRoot $TestFile

if (-not (Test-Path -LiteralPath (Join-Path $repoRoot 'node_modules/@playwright/test'))) {
  throw "Playwright dependencies are missing. Run 'npm install' from $repoRoot first."
}
if (-not (Test-Path -LiteralPath $extensionPath)) { throw "Unpacked extension directory not found: $extensionPath" }
if (-not (Test-Path -LiteralPath $testPath)) { throw "Playwright test file not found: $testPath" }

function Find-BrowserExecutable {
  param([ValidateSet('Chrome', 'Brave')][string]$Name)
  $candidates = [System.Collections.Generic.List[string]]::new()
  $commandName = if ($Name -eq 'Chrome') { 'chrome.exe' } else { 'brave.exe' }
  $command = Get-Command $commandName -ErrorAction SilentlyContinue
  if ($command -and $command.Source) { $candidates.Add($command.Source) }

  $appPathKeys = if ($Name -eq 'Chrome') {
    @('HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe',
      'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe')
  } else {
    @('HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\brave.exe',
      'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\brave.exe')
  }
  foreach ($key in $appPathKeys) {
    if (Test-Path $key) {
      $value = (Get-Item $key).GetValue('')
      if ($value) { $candidates.Add([string]$value) }
    }
  }

  $programRoots = @($env:ProgramFiles, [Environment]::GetEnvironmentVariable('ProgramFiles(x86)'), $env:LOCALAPPDATA) |
    Where-Object { $_ } | Select-Object -Unique
  foreach ($root in $programRoots) {
    if ($Name -eq 'Chrome') {
      $candidates.Add((Join-Path $root 'Google/Chrome/Application/chrome.exe'))
    } else {
      $candidates.Add((Join-Path $root 'BraveSoftware/Brave-Browser/Application/brave.exe'))
    }
  }
  foreach ($candidate in $candidates | Select-Object -Unique) {
    if ($candidate -and (Test-Path -LiteralPath $candidate -PathType Leaf)) {
      return (Resolve-Path -LiteralPath $candidate).Path
    }
  }
  return $null
}

$browsers = if ($Browser -eq 'All') { @('Chrome', 'Brave') } else { @($Browser) }
$available = foreach ($name in $browsers) {
  $executable = Find-BrowserExecutable -Name $name
  if ($executable) {
    [pscustomobject]@{ Name = $name; Executable = $executable }
  } elseif ($Browser -ne 'All') {
    throw "$name was not found. Install it or add its executable to PATH."
  } else {
    Write-Host "SKIP: $name is not installed."
  }
}
if (-not $available) { throw 'No supported installed browser was found. Install Chrome or Brave, then retry.' }

$previous = @{
  Executable = $env:BLB_BROWSER_EXECUTABLE_PATH
  Headless = $env:BLB_BROWSER_HEADLESS
  Extension = $env:BLB_EXTENSION_PATH
  HeadfulExtension = $env:BLB_HEADFUL_EXTENSION_TESTS
}
$failed = [System.Collections.Generic.List[string]]::new()
try {
  $env:BLB_EXTENSION_PATH = $extensionPath
  $env:BLB_HEADFUL_EXTENSION_TESTS = '0'
  $env:BLB_BROWSER_HEADLESS = if ($Headed) { '0' } else { '1' }
  foreach ($target in $available) {
    Write-Host ''
    Write-Host "=== $($target.Name) ===" -ForegroundColor Cyan
    Write-Host "Executable: $($target.Executable)"
    Write-Host 'Profile: isolated temporary Playwright profile (normal browser profile is not used)'
    Write-Host "Test: $TestFile"
    $env:BLB_BROWSER_EXECUTABLE_PATH = $target.Executable
    & npx.cmd playwright test $TestFile --workers=1 --reporter=line
    if ($LASTEXITCODE -ne 0) {
      $failed.Add($target.Name)
      Write-Host "FAIL: $($target.Name) (exit $LASTEXITCODE)" -ForegroundColor Red
    } else {
      Write-Host "PASS: $($target.Name)" -ForegroundColor Green
    }
  }
} finally {
  $env:BLB_BROWSER_EXECUTABLE_PATH = $previous.Executable
  $env:BLB_BROWSER_HEADLESS = $previous.Headless
  $env:BLB_EXTENSION_PATH = $previous.Extension
  $env:BLB_HEADFUL_EXTENSION_TESTS = $previous.HeadfulExtension
}
Write-Host ''
if ($failed.Count -gt 0) { throw "Browser smoke test failures: $($failed -join ', ')" }
Write-Host 'All requested installed-browser smoke tests passed.' -ForegroundColor Green
