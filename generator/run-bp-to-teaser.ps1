param()

$ErrorActionPreference = "Stop"

$RuntimeRoot = Join-Path $env:USERPROFILE ".cache\codex-runtimes\codex-primary-runtime\dependencies\node"
$NodeExe = Join-Path $RuntimeRoot "bin\node.exe"
$NodeModules = Join-Path $RuntimeRoot "node_modules"

if (-not (Test-Path -LiteralPath $NodeExe)) {
  throw "Node runtime not found: $NodeExe"
}

if (Test-Path -LiteralPath $NodeModules) {
  $pnpm = Join-Path $NodeModules ".pnpm"
  $extra = @($NodeModules)
  foreach ($name in @("pptxgenjs", "jszip", "pdfjs-dist")) {
    $match = Get-ChildItem -LiteralPath $pnpm -Directory -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -like "$name@*" } |
      Select-Object -First 1
    if ($match) {
      $extra += (Join-Path $match.FullName "node_modules")
    }
  }
  $env:NODE_PATH = ($extra -join ";")
}

& $NodeExe (Join-Path $PSScriptRoot "run-bp-to-teaser.cjs")
exit $LASTEXITCODE
