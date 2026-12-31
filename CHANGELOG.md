# Changelog

## 0.4.0

Arch Linux support, moving to a new machine without losing your Claude Code history, Node.js version or zsh setup, community setups, a one-line installer, and six new AI editors and assistants.

- **New tools: Cursor, Windsurf, Zed, Orca, Gemini CLI and OpenCode** (`dkit install cursor windsurf zed orca gemini opencode`). Orca is Stably AI's agent development environment: winget on Windows, its own Homebrew tap on macOS, the AUR on Arch (with `--allow-aur`), and its download page elsewhere. Cursor and Zed install with winget on Windows; Zed with Homebrew on macOS, its official script on Linux and pacman on Arch (where the command is `zeditor`); Gemini CLI and OpenCode with npm. Cursor and Windsurf have no Homebrew cask, and Windsurf isn't in winget, so dkit links their download pages there. `dkit migrate` carries Cursor's and Windsurf's extensions, settings, keybindings, tasks and snippets, like VS Code's.
- **Restore brings back your zsh setup**: backups now include .zprofile, .zshenv, .p10k.zsh and your Oh My Zsh custom files (secrets removed, shell history left out), plus your theme, plugins and the add-ons you cloned with git. Restore offers to download Oh My Zsh and those add-ons (none selected: they run at every terminal start), only from https addresses, and reminds you about Powerlevel10k's font. `dkit migrate inspect` shows the setup.
- **Restore brings back zsh add-ons installed with Homebrew, apt or pacman** (zsh-autosuggestions, zsh-syntax-highlighting, zsh-completions, zsh-history-substring-search, Powerlevel10k), with or without Oh My Zsh. Restore offers them with this machine's installer (none selected), names any it has no package for, and, when moving between Mac and Linux, prints the `source` lines for the new machine (your .zshrc isn't edited).
- **Restore points out Mac paths on Linux, and Linux paths on a Mac** (`/opt/homebrew/...`, `/Users/...`, `/home/...`) in restored settings and shell files. Before, only Windows paths were caught.
- **Restore keeps your Node.js version**: the Tools step shows the old machine's Node version next to this one's. When the major differs or Node is missing, pick the newest release of the same major (recommended, the `--yes` choice), the exact old release, or keep what's here. dkit installs the pick with fnm (a new catalog tool, `dkit install fnm`), asks before making it the default, offers the same major when an exact release isn't available, and installs global npm packages under it. Your shell profile isn't edited: restore prints the line to add. Backups from before dkit recorded versions are left alone (no guessing).
- **`dkit uninstall` explains itself without a terminal**: apt and pacman ask before removing anything, so in a script or CI dkit now stops before running them, says why, and prints the command to run yourself (before, it failed with "pacman exited with 1").
- **Works on minimal Linux installs without `which`** (fresh Arch, containers): dkit finds commands with the shell's `command -v`. Before, every pacman install there failed with "pacman not found".
- **Restore no longer runs code you didn't pick**: Git settings that can start a program (`core.hooksPath`, `core.editor`, `!` aliases, `include.path`...) are shown in their own list with none selected, and the shell profile is unchecked in the section picker. `--yes`, runs without a terminal, and `sync pull` skip them. Pick them, or use `--only shell`, to restore them. Skipped Git settings are listed at the end.
- **Arch Linux support**: on Arch and its relatives (Manjaro, EndeavourOS), tools install with pacman instead of apt, from the official repos. dkit tells the distro apart from `/etc/os-release`; Debian, Ubuntu and their relatives keep using apt. Updates are checked with `pacman -Qu`, and uninstall uses `pacman -R`. Arch doesn't support updating one package on its own, so the new `dkit update --system` upgrades the whole system (`sudo pacman -Syu`) after asking. VS Code installs as Arch's `code` package. Redis installs as Valkey, the Redis-compatible fork in Arch's repos (it provides `redis-server`).
- **AUR, if you want it**: `--allow-aur` (on `dkit install` and `dkit migrate restore`) installs Flutter, MongoDB, MongoDB Compass and Postman from the AUR with paru or yay. It's off by default: AUR packages are community build scripts, and dkit never passes `--noconfirm`, so you review each one. AUR tools are found with `pacman -Qm`, removed with `pacman -R`, and updated with your helper.
- **Postman and MongoDB Compass are found on Linux** (by their path, without starting them), so a backup from Linux includes them and restores them with Homebrew or winget.
- **VS Code - OSS settings are migrated**: on Linux, settings in `~/.config/Code - OSS` (Arch's VS Code) are backed up and restored, so an Arch → macOS move keeps your settings, keybindings and snippets.
- **Arch everywhere else too**: the one-line installer works on Arch (Node.js from pacman). Snapshot scheduling names Arch's cron (`cronie`) when it's missing or stopped. After installing PostgreSQL or Docker on Arch, dkit shows the steps Arch leaves to you (creating the database, starting the services).
- **Claude Code chat history moves with you**: `dkit migrate export` now carries every project's sessions (subagent transcripts included), project memory and prompt history, gzipped inside the encrypted backup (`--no-claude-history` to leave it out; never in unencrypted backups, snapshots or sync). Restore files each project under its folder on the new machine (old home → new home, or `--map-path old=new`), updates the recorded paths so `claude --resume` finds them, lets you pick projects, and never overwrites a session that's already there. Login credentials still stay behind.
- **Restore lists tools it can't install here** instead of leaving them out silently.
- **Community setups**: `dkit setup list`, `info` and `install` browse and install setups other people shared, and `dkit setup share` publishes yours with a pull request to [ikramawol/dkit-setups](https://github.com/ikramawol/dkit-setups). A setup holds only catalog tools and stacks (no extensions, settings, names or paths), and you pick what to install. Like and review setups on their GitHub discussion.
- **One-line installer**: a single command sets up Node.js (if it's missing) and dkit on a fresh computer. `irm https://raw.githubusercontent.com/ikramawol/Devkit/main/scripts/install.ps1 | iex` on Windows, `curl -fsSL https://raw.githubusercontent.com/ikramawol/Devkit/main/scripts/install.sh | bash` on macOS and Linux. Installing with npm still works.

### Also in 0.4.0: fixes found while restoring a real backup onto a second PC

(Planned as 0.3.1, which was never published.)

- **Extensions that fail to install are tried again** after a 10-second pause. Failures were usually the VS Code Marketplace limiting fast downloads, not missing extensions.
- **The real reason is shown** when an extension still won't install (VS Code's own message, without Node's warnings). "It may not exist for this OS" now only appears when restoring from another OS.
- **A stray Enter can't cancel an install anymore.** Anything typed before a yes/no question appears is ignored, and the question is asked again.
- **"Checking N tool(s) on this machine…"** is shown while dkit looks at what's installed, so it no longer looks frozen.

## 0.3.0

The biggest release yet: dkit now describes, backs up, syncs and maintains your setup, onboards teams, and starts projects in JavaScript, Python, Go and Flutter.

**Requires Node.js 22 or newer** (Node.js 20 is no longer maintained).

### New commands

- **`dkit stack`**: create a whole project in one command: the tools, the framework's official starter, then your libraries. 12 built-in stacks, plus your own (`dkit stack save`) and your team's.
- **`dkit scan` / `dkit status`**: describe this PC as a portable manifest (tools, versions, editor extensions, npm packages, Git preferences, no personal details), and compare any PC with it. `--check` for CI.
- **`dkit migrate inspect` / `compare`**: see what's in a backup, and how it differs from this PC, without changing anything.
- **`dkit team`**: share a setup through a Git repository (`init`, `add`, `status`, `update`, `list`, `remove`). A new teammate runs two commands.
- **`dkit snapshot`**: automatic encrypted backups, daily or weekly, keeping the last few. The password is kept in Windows DPAPI, the macOS Keychain or the Linux keyring, so the job runs on its own.
- **`dkit sync`**: keep several PCs in step through your cloud folder (OneDrive, Dropbox, Google Drive, iCloud Drive). Encrypted, one file per PC; `pull` only ever adds tools.
- **`dkit diagnose`**: find waiting updates, duplicate installs, tools missing from PATH, and dead PATH folders. Read-only.
- **`dkit update` / `dkit uninstall`**: update or remove tools with the installer they came from (winget, Homebrew, apt, npm). Settings and data are left in place.
- **`dkit info <tool>`**: everything dkit knows about one tool, including its support level.

### More tools, libraries and project types

- **Project libraries**, added with the project's own package manager: Hono, Express, Better Auth, Kysely, Drizzle, Prisma, dbmate, pg, ioredis, Stripe, Resend.
- **Python, Go and Flutter projects**: FastAPI, SQLAlchemy and psycopg (pip inside the project's `.venv`, recorded in `requirements.txt`), Gin, pgx and go-redis (`go get`), flutter_bloc and get_it (`flutter pub add`).
- **New tools**: pnpm, Yarn, Bun, Go, Flutter and Redis (Memurai on Windows), for 24 in total.
- **New stacks**: Next.js + Drizzle + Better Auth, React + Vite + Hono, NestJS + Prisma + Redis, Express + Kysely, Next.js SaaS (Better Auth, Stripe, Resend), FastAPI + SQLAlchemy, Go Gin + Redis, Flutter + BLoC + GetIt, alongside the original four.

### Backups and moving between OSes

- Backups are now one encrypted `.dkit` file (AES-256-GCM). Damaged or tampered files are refused, never half-restored.
- Secret values in settings and shell profiles are replaced with `<REDACTED>` on export; SSH keys are never exported.
- Moving between Windows, macOS and Linux: tools reinstall with the new OS's installer, Git line-ending settings are adjusted, and PowerShell profiles are converted to bash/zsh and back.

### Safer installs

- dkit checks and sets up what a tool needs first, like Windows features and WSL 2 for Docker Desktop.
- Every install, update and restore shows its plan first; `--dry-run` almost everywhere.
- Stack, team and manifest files can only name catalog items, never commands, so a file from someone else can't run anything.

### Fixes

- WSL: Docker comes from Docker Desktop's WSL integration instead of apt; Windows programs showing through on PATH no longer count as Linux tools; VS Code settings are no longer written into Linux, where the Windows editor wouldn't use them.
- `dkit --version` now always matches the installed package.
- Faster `dkit doctor`, and Git Bash is detected reliably.
- JSON files saved with a byte-order mark (Notepad, PowerShell 5) are read correctly.

### Project

- Tests run on Windows, macOS and Linux on every pull request (GitHub Actions).
- A new website with full docs lives in [`website/`](website/).

## 0.2.2

- README updated for the `devsetupkit-cli` package name.

## 0.2.1

- Skip synced skills and backup copies on export.
