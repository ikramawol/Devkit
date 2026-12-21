#!/usr/bin/env bash
# Bootstrap script: installs Node.js 22+ (if needed) and dkit, then points you at `dkit doctor`.
#   curl -fsSL https://raw.githubusercontent.com/ikramawol/Devkit/main/scripts/install.sh | bash
# Safe to run again: every step checks before acting.
set -Eeuo pipefail

fail() { echo "dkit install: $*" >&2; exit 1; }
step() { STEP=$1; echo "$1..."; }
node_major() { node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }

# Same rule as dkit's apt and pacman installs: as root run directly (often no sudo there), otherwise through sudo.
as_root() {
  if [ "$(id -u)" -eq 0 ]; then "$@"
  elif command -v sudo >/dev/null; then sudo "$@"
  else fail "needs admin rights: run as root, or install sudo"; fi
}

check_node_on_path() {
  [ "$(node_major)" -ge 22 ] ||
    fail "Node.js 22+ is installed, but an older $(command -v node) comes first on your PATH. Remove it (nvm, fnm?) and run this again."
}

# Puts brew on PATH for this run, whether or not the user's shell profile does: Apple Silicon, then Intel.
load_brew() {
  local b
  for b in /opt/homebrew/bin/brew /usr/local/bin/brew; do
    if [ -x "$b" ]; then eval "$("$b" shellenv)"; return 0; fi
  done
  return 1
}

# Everything runs inside main, so a half-downloaded script runs nothing.
main() {
  STEP="starting"
  trap 'fail "stopped at: $STEP"' ERR # macOS /bin/bash is 3.2: no ${STEP,}

  local os
  os=$(uname -s)
  case "$os" in
    Darwin) ;;
    Linux)
      command -v apt-get >/dev/null || command -v pacman >/dev/null ||
        fail "only Debian/Ubuntu (apt) and Arch (pacman) based Linux are supported" ;;
    *) fail "this system isn't supported (macOS, and Debian/Ubuntu or Arch based Linux only)" ;;
  esac

  if [ "$(node_major)" -ge 22 ]; then
    echo "Node.js $(node --version) found, skipping Node install."
  elif [ "$os" = Darwin ]; then
    if ! load_brew; then
      step "Installing Homebrew"
      # Piped through curl, stdin isn't a terminal, so give Homebrew's install script the tty for its password prompt.
      /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)" </dev/tty
      load_brew
    fi
    # Homebrew only prints this step; without it a new Apple Silicon terminal finds no brew, node or dkit.
    # shortcut: zsh only (macOS's default shell), add ~/.bash_profile if bash users report it.
    if [ "${HOMEBREW_PREFIX:-}" = /opt/homebrew ] && ! grep -qs 'brew shellenv' ~/.zprofile; then
      echo 'eval "$(/opt/homebrew/bin/brew shellenv)"' >>~/.zprofile
    fi
    step "Installing Node.js with Homebrew"
    brew install node # also upgrades an outdated Homebrew node
    check_node_on_path
  elif command -v pacman >/dev/null; then
    as_root true # stop here, before any change, if there are no admin rights
    # Arch is rolling, so its own nodejs is current. No -y: syncing without upgrading everything is a partial upgrade.
    step "Installing Node.js with pacman"
    as_root pacman -S --needed --noconfirm nodejs npm ||
      fail "pacman couldn't install Node.js. Bring the system up to date (sudo pacman -Syu), then run this again."
    check_node_on_path
  else
    as_root true # stop here, before any change, if there are no admin rights
    # The distro's nodejs is too old (18 on Ubuntu 24.04), so use NodeSource's Node 22 apt repo; Node stays apt-managed.
    step "Adding the NodeSource Node.js 22 apt repo"
    curl -fsSL https://deb.nodesource.com/setup_22.x | as_root bash -
    step "Installing Node.js 22 with apt"
    as_root apt-get install -y nodejs
    check_node_on_path
  fi

  step "Installing dkit from npm"
  # A user-owned Node (nvm, fnm, Homebrew) installs globals without admin rights; apt's and pacman's Node need them.
  if [ -w "$(npm prefix -g)" ]; then npm install -g devsetupkit-cli
  else as_root npm install -g devsetupkit-cli; fi

  local version
  version=$(dkit --version)
  echo "dkit $version is installed. Next: run dkit doctor"
}

main "$@"
