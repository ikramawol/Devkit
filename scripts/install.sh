#!/usr/bin/env bash
# Bootstrap script: installs Node.js 22+ (if needed) and dkit, then points you at `dkit doctor`.
#   curl -fsSL https://raw.githubusercontent.com/ikramawol/Devkit/main/scripts/install.sh | bash
# Safe to run again: every step checks before acting.
set -Eeuo pipefail

fail() { echo "dkit install: $*" >&2; exit 1; }
step() { STEP=$1; echo "$1..."; }
node_major() { node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }

# Same rule as dkit's apt installs: as root run directly (often no sudo there), otherwise through sudo.
as_root() {
  if [ "$(id -u)" -eq 0 ]; then "$@"
  elif command -v sudo >/dev/null; then sudo "$@"
  else fail "needs admin rights: run as root, or install sudo"; fi
}

# Everything runs inside main, so a half-downloaded script runs nothing.
main() {
  STEP="starting"
  trap 'fail "stopped while ${STEP,}"' ERR

  [ "$(uname -s)" = Linux ] || fail "this system isn't supported yet (Linux only for now)"
  command -v apt-get >/dev/null || fail "only apt-based Linux (Ubuntu, Debian) is supported"

  if [ "$(node_major)" -ge 22 ]; then
    echo "Node.js $(node --version) found, skipping Node install."
  else
    as_root true # stop here, before any change, if there are no admin rights
    # The distro's nodejs is too old (18 on Ubuntu 24.04), so use NodeSource's Node 22 apt repo; Node stays apt-managed.
    step "Adding the NodeSource Node.js 22 apt repo"
    curl -fsSL https://deb.nodesource.com/setup_22.x | as_root bash -
    step "Installing Node.js 22 with apt"
    as_root apt-get install -y nodejs
    [ "$(node_major)" -ge 22 ] ||
      fail "Node.js 22 is installed, but an older $(command -v node) comes first on your PATH. Remove it (nvm, fnm?) and run this again."
  fi

  step "Installing dkit from npm"
  # A user-owned Node (nvm, fnm) installs globals without admin rights; apt's Node needs them.
  if [ -w "$(npm prefix -g)" ]; then npm install -g devsetupkit-cli
  else as_root npm install -g devsetupkit-cli; fi

  local version
  version=$(dkit --version)
  echo "dkit $version is installed. Next: run dkit doctor"
}

main "$@"
