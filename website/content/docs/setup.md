---
title: "Installation"
group: "Getting started"
order: 3
---

# Installation

One command sets up Node.js (if it's missing) and dkit.

Windows (PowerShell):

```powershell
irm https://raw.githubusercontent.com/ikramawol/Devkit/main/scripts/install.ps1 | iex
```

macOS / Linux:

```bash
curl -fsSL https://raw.githubusercontent.com/ikramawol/Devkit/main/scripts/install.sh | bash
```

Safe to run again. If Windows PowerShell then says running scripts is disabled, run `dkit.cmd doctor`, or allow npm's scripts with `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.

Already have Node.js 22 or newer? Install with npm:

```powershell
npm install -g devsetupkit-cli
```

The package is called `devsetupkit-cli`; the command it installs is **`dkit`**:

```powershell
dkit doctor          # see what's installed
dkit --help          # all commands
```

Update with `npm install -g devsetupkit-cli@latest`, remove with `npm uninstall -g devsetupkit-cli`.

## Setup from source

Build dkit from the repository (the original instructions target Windows and PowerShell):

```powershell
git clone https://github.com/ikramawol/Devkit.git
cd Devkit
npm install
npm run build
npm link          # makes `dkit` available everywhere
```
