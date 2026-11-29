#!/usr/bin/env bash
# Bootstrap script: installs Node.js 22+ (if needed) and dkit, then points you at `dkit doctor`.
#   curl -fsSL https://raw.githubusercontent.com/ikramawol/Devkit/main/scripts/install.sh | bash
# Safe to run again: every step checks before acting.
set -euo pipefail

fail() { echo "dkit install: $*" >&2; exit 1; }

# Everything runs inside main, so a half-downloaded script runs nothing.
main() {
  trap 'fail "this step failed: $BASH_COMMAND"' ERR

  [ "$(uname -s)" = Linux ] || fail "this system isn't supported yet (Linux only for now)"
  command -v apt-get >/dev/null || fail "only apt-based Linux (Ubuntu, Debian) is supported"

  # Same rule as dkit's apt installs: as root run directly (often no sudo there), otherwise through sudo.
  if [ "$(id -u)" -eq 0 ]; then as_root() { "$@"; }
  elif command -v sudo >/dev/null; then as_root() { sudo "$@"; }
  else fail "needs admin rights: run as root, or install sudo"; fi

  local major
  major=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)
  if [ "$major" -ge 22 ]; then
    echo "Node.js $(node --version) found, skipping Node install."
  else
    # The distro's nodejs is too old (18 on Ubuntu 24.04), so use NodeSource's Node 22 apt repo; Node stays apt-managed.
    echo "Installing Node.js 22 from NodeSource..."
    curl -fsSL https://deb.nodesource.com/setup_22.x | as_root bash -
    as_root apt-get install -y nodejs
  fi

  echo "Installing dkit from npm..."
  # A user-owned Node (nvm, fnm) installs globals without admin rights; apt's Node needs them.
  if [ -w "$(npm prefix -g)" ]; then npm install -g devsetupkit-cli
  else as_root npm install -g devsetupkit-cli; fi

  echo "dkit $(dkit --version) is installed. Next: run dkit doctor"
}

main "$@"
