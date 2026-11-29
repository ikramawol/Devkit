# Bootstrap script: installs Node.js 22+ (if needed) and dkit, then points you at `dkit doctor`.
#   irm https://raw.githubusercontent.com/ikramawol/Devkit/main/scripts/install.ps1 | iex
# Safe to run again: every step checks before acting. Works in Windows PowerShell 5.1 and PowerShell 7.
# Everything runs inside one script block: iex runs in your own session, so nothing leaks into it,
# no `exit` closes your window, and a half-downloaded script fails to parse instead of running part-way.
& {
  $ErrorActionPreference = 'Stop'
  $step = 'starting'

  function Get-NodeMajor {
    if (-not (Get-Command node -ErrorAction SilentlyContinue)) { return 0 }
    [int]((node --version) -replace '^v(\d+).*', '$1')
  }

  # Runs a command and stops on a missing command or a non-zero exit code.
  function Invoke-Checked($exe) {
    if (-not (Get-Command $exe -ErrorAction SilentlyContinue)) { throw "stopped at: $step ($exe not found)" }
    & $exe @args
    if ($LASTEXITCODE -ne 0) { throw "stopped at: $step" }
  }

  try {
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
      throw 'winget is required. Install App Installer from the Microsoft Store: https://apps.microsoft.com/detail/9NBLGGH4NNS1'
    }

    if ((Get-NodeMajor) -ge 22) {
      Write-Host "Node.js $(node --version) found, skipping Node install."
    } else {
      $step = 'Installing Node.js with winget'
      Write-Host "$step..."
      # Same id as dkit's catalog. winget upgrades an older install of it.
      winget install --id OpenJS.NodeJS.LTS --exact --silent --accept-package-agreements --accept-source-agreements --disable-interactivity
      # Already installed / no newer version: dkit treats these as success too.
      if ($LASTEXITCODE -notin 0, 3010, -1978335189, -1978335135) { throw "stopped at: $step" }
      # Node's setup changed PATH for new windows only; load it into this one.
      $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
      $major = Get-NodeMajor
      if ($major -eq 0) { throw "stopped at: $step (node not found after install)" }
      if ($major -lt 22) {
        throw "Node.js 22+ is installed, but an older $((Get-Command node).Source) comes first on your PATH. Remove it (nvm-windows, fnm?) and run this again."
      }
    }

    $step = 'Installing dkit from npm'
    Write-Host "$step..."
    # npm's .ps1 shims are blocked by the default Restricted execution policy; the .cmd shims aren't.
    Invoke-Checked npm.cmd install -g devsetupkit-cli
    $version = Invoke-Checked dkit.cmd --version
    Write-Host "dkit $version is installed. Next: run dkit doctor"
    if ((Get-ExecutionPolicy) -in 'Restricted', 'AllSigned') {
      Write-Host "If PowerShell says running scripts is disabled, run dkit.cmd doctor, or allow npm's scripts with: Set-ExecutionPolicy -Scope CurrentUser RemoteSigned"
    }
  } catch {
    Write-Host "dkit install: $($_.Exception.Message)" -ForegroundColor Red
    $global:LASTEXITCODE = 1 # no `exit`: under iex it would close the user's window
  }
}
