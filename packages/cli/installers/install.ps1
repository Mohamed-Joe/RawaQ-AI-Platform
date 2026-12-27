# RawaQ AI installer for Windows PowerShell. Installs the `rawaq` command from npm, then runs `rawaq install`.
# Database: set RAWAQ_ADMIN_DATABASE_URL (creates a restricted app role; URL not stored) or RAWAQ_DATABASE_URL.
$ErrorActionPreference = "Stop"
foreach ($c in "node", "npm") { if (-not (Get-Command $c -ErrorAction SilentlyContinue)) { throw "Missing: $c. Install Node.js 22 or newer (npm included) first." } }
$major = [int](node -p "process.versions.node.split('.')[0]")
if ($major -lt 22) { throw "Node.js 22 or newer is required (found $(node -v))." }
$prefix = if ($env:RAWAQ_NPM_PREFIX) { $env:RAWAQ_NPM_PREFIX } else { Join-Path $env:LOCALAPPDATA "rawaq-npm" }
Write-Host "Installing rawaq-ai into $prefix (no system-wide changes)..."
npm install --global --prefix $prefix rawaq-ai
if ($LASTEXITCODE -ne 0) { throw "npm install failed." }
$env:Path = "$prefix;$env:Path"
if (-not $env:RAWAQ_ADMIN_DATABASE_URL -and -not $env:RAWAQ_DATABASE_URL) {
  Write-Host "Installed. Set RAWAQ_ADMIN_DATABASE_URL or RAWAQ_DATABASE_URL, then run: rawaq install"
} else { & (Join-Path $prefix "rawaq.cmd") install }
Write-Host "Add to your user PATH: $prefix"
