# DKit development roadmap

The goal is to move from an Arch laptop to a Mac, open an existing project, run it with the expected Node version, and resume work in the same shell and Claude Code conversation.

Start with the checklist below. The six migration guides later in this file give detailed tests for the related tasks. At planning time, the marketplace was merged into `origin/main` at `cbb0a78`. Arch support and Claude history were on `arch-debian-support` at `e1acdfc`.

## Work order

### Milestone A — Finish the current branch

- [ ] **01. Verify Arch installation and maintenance.** Follow the [Arch test guide](#1-verify-arch-support) on a disposable Arch machine. Record failures, fix them, and repeat the apt checks on Debian. Keep new distribution work separate.
- [ ] **02. Verify Claude history on a Mac.** Follow the [history test guide](#2-verify-claude-code-history). Resume a real session and check that deselected prompts stay behind. Test the branch together with the current main branch, including the marketplace tests, before merging.

### Milestone B — Make restore safer and more predictable

- [x] **03. Require opt-in for executable settings.** Start with failing tests for shell startup files and Git settings such as `core.hooksPath`. Show them separately in preview and leave both unchecked. Verify that ordinary restore, noninteractive restore and `--yes` skip them unless explicitly selected. Check other restore entry points for the same behavior.
- [ ] **04. Preserve Node versions.** First show source and destination versions in preview. Then add same-major, exact and latest choices. Use the [Node test guide](#3-preserve-node-versions) to confirm that a project using Node 22 runs on the Mac and older backups still load.
- [ ] **05. Restore Oh My Zsh.** Reuse the opt-in controls from task 03. Follow the [Zsh test guide](#4-restore-the-zsh-environment) and verify the theme, suggestions, completion and highlighting in a fresh terminal.

### Milestone C — Expand tools and Linux coverage

- [ ] **06. Add Cursor, then Orca.** Confirm the exact Orca application and official distribution first. For each app, test detection, install and a second run that skips an existing install. Track settings and session migration separately after confirming which data each app supports.
  - Branch `more-dev-tools`: Cursor, Windsurf, Zed, Gemini CLI and OpenCode added. Install methods checked against winget, Homebrew and Arch's package lists (2026-12-30). Unit tests cover the installer per OS, install, and a second run that skips; real detection checked on Windows (OpenCode found). Cursor and Windsurf settings move like VS Code's. Orca is Stably AI's ADE (onorca.dev): winget `StablyAI.Orca`, the `stablyai/orca/orca` cask (Homebrew's own `orca` is Plotly's), AUR `stably-orca-bin`; detected on Windows. Still open: real installs on each OS, Zed/Gemini/OpenCode settings, and Codex settings and sessions.
- [ ] **07. Add Fedora and Red Hat support.** Implement DNF detection, installation, updates and removal. Test Fedora and a supported RHEL release separately. Report unavailable packages clearly. Check that existing apt and pacman tests still pass.
- [ ] **08. Add everyday apps.** Start with Brave and LibreOffice, followed by a PDF reader and Scribus. Verify each supported OS mapping and show explicit instructions where automatic installation is unavailable.
- [ ] **09. Evaluate alternative installers.** Compare Flatpak and Snap on one desktop app for availability, permissions, update behavior and removal. Pilot the better fit. Test a verified vendor binary for one CLI tool. Consider source builds only where no maintained package or binary works.
- [ ] **10. Expand Linux coverage one family at a time.** Start with openSUSE, then Alpine, Gentoo and NixOS. For each, document the supported installation model and test on a clean system before marking it supported.

### Milestone D — Move projects between computers

- [ ] **11. Transfer selected project folders.** Follow the [project test guide](#5-move-selected-projects). Verify that uncommitted and untracked work survives, conflicts are reported and a restored session finds its source folder.
- [ ] **12. Send encrypted backups over the LAN.** Start with manual IP pairing and file delivery. Add discovery and recovery after the [network tests](#6-transfer-over-the-local-network) pass. Require approval before applying the backup.

### Milestone E — Improve community sharing

- [ ] **13. Review privacy before simplifying installation.** Test the public setup preview with sample personal paths, emails and secrets in free-text descriptions and stack names. Warn before publishing sensitive text, explain that the GitHub author is public, and verify private backup contents stay out of the shared file.
- [ ] **14. Simplify marketplace installation.** Keep the existing search, likes, reviews and copyable command. Prototype a website action that opens a local preview. Verify that users can inspect, approve or cancel before anything installs.

**For every milestone**, run typecheck, lint, tests and build. Record the OS, DKit revision, commands and results for real-machine checks. Keep simulated test results separate from confirmed installations. Expand the migration matrix from Arch → macOS to Windows → macOS and macOS → Linux as test machines become available.

## Questions from users

| Question | What works on main | Next step |
| --- | --- | --- |
| How does a package installed with pacman get onto a Mac? | Restore looks up each recognized tool by ID and uses the destination installer. A Mac can use Homebrew. The backup does not contain a complete pacman package list. | [1. Verify Arch support](#1-verify-arch-support) |
| Can I install AUR apps, use Redis and update packages on Arch? | Main lacks the Arch-specific installer. | [1. Verify Arch support](#1-verify-arch-support) |
| Will my Claude Code conversations and project memory come with me? | Main carries selected Claude settings and customizations. Session migration is on the branch. | [2. Verify Claude Code history](#2-verify-claude-code-history) |
| My projects use Node 22. Will my Mac have the same version? | The scan detects versions, but the backup keeps tool IDs only. A fresh Mac gets Homebrew’s default Node. An existing detected Node can be kept. | [3. Preserve Node versions](#3-preserve-node-versions) |
| Will my Oh My Zsh theme, highlighting, suggestions and completions work? | Arch to Mac can carry the contents of `~/.zshrc` with recognized secrets redacted. Referenced plugins, themes and fonts are separate dependencies. | [4. Restore the Zsh environment](#4-restore-the-zsh-environment) |
| Does migration include my project files and unfinished work? | It includes selected configuration files. Project folders and general personal files are outside the backup. | [5. Move selected projects](#5-move-selected-projects) |
| Can I send the backup directly over Wi-Fi or Ethernet? | The file-based workflow requires getting the backup onto the other computer. There is no direct device pairing. | [6. Transfer over the local network](#6-transfer-over-the-local-network) |

## 1. Verify Arch support

**Already on the branch.** Distribution detection, pacman installs and removals, opt-in AUR support via paru or yay, confirmed system upgrades, and Valkey as the Redis-compatible option. The four AUR package names were verified in the registry. Installation still needs a real Arch test.

- [ ] On a disposable Arch machine, run the installer and check detection, installation and removal of an official package. Verify that a single-tool update never starts a system upgrade.
- [ ] Confirm that `dkit update --system` explains the scope of `sudo pacman -Syu` and honors cancellation. Confirm that installing Valkey provides the expected `redis-server` command.
- [ ] Test the default behavior without AUR access, then exercise `--allow-aur` with `flutter-bin`, `mongodb-bin`, `mongodb-compass-bin` and `postman-bin`. Verify helper review prompts and the fallback when no helper is available.
- [ ] Export from Arch and preview on macOS. Check that GitHub CLI resolves from Arch’s `github-cli` to Homebrew’s `gh`. Verify that unsupported tools are listed. Repeat an apt install on Debian to check for regressions.

**Pass when** a test log records the OS, selected tools, installer commands, outcomes and any manual steps. No pacman command runs on the Mac.

**Container test log (2026-12-24, simulated — not a confirmed real-machine install).** DKit `e1acdfc` + working tree. Arch: `archlinux:latest`, Node 26.15.1, non-root user with sudo, pacman calls logged through a wrapper. Debian: Debian 13 (`python:3.12-slim`), Node 20.19.2, root.

| Check | Command | Result |
| --- | --- | --- |
| Install official package | `dkit install gh --yes` | **Failed first**: `which` is missing from minimal Arch, so dkit reported "pacman not found". Fixed in `src/utils/run.ts` (`command -v`). After fix: `pacman -S --needed --noconfirm github-cli`, gh 2.108.0 ✓ |
| Second run skips | `dkit install gh --yes` | No pacman call ✓ |
| Single-tool update | `dkit update gh --yes` | Points to `--system`, no `-Syu` ✓ |
| System upgrade cancel | `dkit update --system`, answer n | Scope explained, nothing ran ✓ |
| Valkey | `dkit install redis --yes` | `pacman -S valkey`, `/usr/bin/redis-server` = Valkey 9.2.2 ✓ |
| AUR off by default | `dkit install postman --yes` | Listed with "add --allow-aur", nothing installed ✓ |
| No AUR helper | `dkit install postman --allow-aur --yes` | "needs an AUR helper (paru or yay)" ✓ |
| Uninstall | `dkit uninstall gh` in a terminal, answer y twice | `pacman -R github-cli`, removed ✓. With `--yes` and no terminal pacman couldn't ask and dkit showed only "pacman exited with 1". Fixed in `src/commands/maintain.ts`: dkit now stops before running pacman/apt, says why and prints the command; gh stays installed ✓ |
| apt regression | `dkit install gh --yes` on Debian | apt gh 2.46.0 ✓ |
| Arch backup → Debian | `migrate inspect`, `restore --dry-run --yes`, `restore --yes` | Checksums ✓; valkey maps to `redis-server` (apt) ✓; `user.name`, `pull.rebase` set ✓; `core.hooksPath` and `.zshrc` skipped under `--yes` ✓. Redis apt download failed on the test network, not dkit. |

Still open: an AUR install with paru/yay (helper review prompts), and the Arch → macOS preview.

## 2. Verify Claude Code history

**Already on the branch.** Encrypted migration exports include local sessions, subagents, project memory and prompts unless disabled. Restore handles long folder names, path mapping, selective prompts and projects with prompts only. Credentials stay behind. This does not include Claude.ai web chats.

- [ ] Create two disposable projects and conversations on Arch. Give one a path longer than 200 characters. Add a unique, harmless prompt to each.
- [ ] Copy the selected project’s source separately for this test. Restore its history on a Mac using `--map-path` for a changed location. Sign in and run `claude --resume` inside that project.
- [ ] Verify the selected conversation and memory, absence of the unselected prompt, and preservation of existing local sessions. Repeat restore to check for duplicates.
- [ ] Verify the exclusions for unencrypted backups, `--no-claude-history`, snapshots and sync. Run typecheck, lint and the full test suite before merging.

**Pass when** the selected conversation resumes on the Mac and the unselected project leaves no new prompts or files. Record the Claude Code versions on both machines.

**Follow-up.** Report skipped projects and oversized histories clearly. Offer per-project export before tackling large archives or conflicts between two copies of the same session.

## 3. Preserve Node versions

**First new feature.** Start with Node because DKit itself runs on Node and a successful installation can still leave projects using the wrong runtime.

- [x] Carry the version already detected in `src/manifest/manifest.ts` into optional backup metadata in `src/migrate/export.ts` and `src/migrate/bundle.ts`. Keep the existing ID list and read older backups without guessing versions. *(Already true: backups since 0.3 embed the scan manifest with versions.)*
- [x] Show the source version, destination version and proposed action in restore preview. Start with reporting only. Flag an existing Node 24 when the source used Node 22.
- [x] Support three choices for Node. **Same major** selects a compatible 22.x release, **exact** selects the recorded patch, and **latest** uses the destination default. Recommend same major when the source version is known.
- [x] Implement one version manager first. *(fnm.)* Ask before changing the active default. If the requested release is unavailable, report it and offer alternatives. Keep DKit runnable and restore global npm tools under the chosen runtime.

**Pass when** a source using 22.14.0 can restore 22.14.0 in exact mode or a 22.x release in same-major mode. Test a fresh Mac, a Mac with Node 24, an unavailable version and an older backup. Verify `node --version` in a new terminal and run a sample project’s tests.

**Container test log (2026-12-24, simulated — Linux stands in for the Mac).** Branch `node-versions`. Debian 13 with Node 20.19.2 from apt, restoring the Arch backup (Node 26.15.1) with `--yes`:

| Check | Result |
| --- | --- |
| `restore --dry-run` | "Node.js: 26.15.1 on the old machine, 20.19.2 here" and "would install Node 26 with fnm" ✓ |
| `restore --only tools,npm --yes` | fnm installed by its official script (`--skip-shell`), `fnm install 26` → v26.15.1, made default, npm step ran "with Node 26 (fnm)" ✓ |
| New terminal with the printed line | `node --version` = v26.15.1 ✓ |
| Sample project's tests | `npm test` on Node 26: pass 1, fail 0 ✓ |
| dkit still runs | `dkit --version` = 0.3.0 ✓ |
| Second restore | Same major already: no prompt, no changes ✓ |

Unit tests cover exact mode, an unavailable exact release, declining the default, keeping, and an older backup. Still open: a real Mac (fresh, and with Node 24) and the interactive exact pick on a real machine.

## 4. Restore the Zsh environment

- [x] Inventory Oh My Zsh, enabled plugins, theme, custom files, `.zprofile`, `.zshenv` and `.p10k.zsh` without executing the source configuration.
- [x] Preview dependencies and platform-specific paths. Back up local files before replacing them. Keep shell history excluded by default and review shell files for secrets.
- [x] Offer installation of Oh My Zsh, Powerlevel10k, autosuggestions, syntax highlighting and completions. Ask before downloading or enabling third-party scripts. Report any required terminal font and manual settings.

**Pass when** a fresh interactive Zsh session opens without errors and aliases, theme, highlighting, suggestions and tab completion work. Verify that restoring twice does not duplicate lines.

**Container test log (2026-12-25).** Branch `zsh-restore`. Debian 13 with zsh 5.9. The old machine had Oh My Zsh, Powerlevel10k, zsh-autosuggestions and zsh-syntax-highlighting (all `git clone`), an alias in `custom/aliases.zsh`, a secret in `.zshenv` and a secret in `.zsh_history`. Restored onto a fresh container through the real prompts (driven by `expect`):

| Check | Result |
| --- | --- |
| `migrate inspect` | Theme, plugins and the four downloads listed ✓ |
| `restore --dry-run --yes` | Would create .zshrc, .zshenv, .p10k.zsh; downloads nothing, prints the `git clone` lines; custom files held back ✓ |
| Restore, all downloads picked | Oh My Zsh cloned first, then the three add-ons; custom file written after ✓ |
| New interactive zsh | No startup errors; alias `gs`, theme powerlevel10k, autosuggestions, highlighting, git completion (`_git`) and p10k all loaded ✓ |
| Secrets and history | `.zshenv` value redacted; history not restored ✓ |
| Restore again | No download question, files byte-identical, `.zshrc` still 6 lines, no backup copies ✓ |

Add-ons installed with Homebrew, apt or pacman are now restored too (unit tests: Mac → Arch, Mac → Debian, already installed). Still open: a real Mac terminal (the Nerd Font and how the prompt looks), and a real Homebrew → pacman restore.

## 5. Move selected projects

- [ ] Let users choose project roots and destinations. Preview file counts, size, exclusions and conflicts. Reuse the same path mapping for project files and Claude sessions.
- [ ] Start with encrypted copies of selected folders, including edited and untracked source files. Exclude regenerable dependencies and caches by default. Flag secrets, ignored files, external symlinks and local Git history for review.
- [ ] Preserve destination changes and verify transferred files. Add Git cloning later for clean repositories. Warn when a clone would miss local commits or unfinished work.

**Pass when** a project with uncommitted edits and a new source file arrives intact, dependencies can be rebuilt, local destination work is preserved and Claude finds the matching conversation.

## 6. Transfer over the local network

**First milestone.** Deliver an existing encrypted `.dkit` file to the new computer. Keep receiving a file and applying it as separate decisions.

- [ ] Prototype direct connection by IP with explicit sender approval, authenticated pairing using an established protocol, encrypted transfer and integrity verification. Keep backup passwords separate from pairing codes.
- [ ] Add local device discovery, one-time pairing expiry, progress, cancellation and cleanup. Keep manual connection available when discovery is blocked.
- [ ] Add interrupted-transfer recovery. After verification, offer download only or open the existing restore preview. Never apply a received backup automatically without prior approval.

**Pass when** two machines can transfer a backup without cloud storage, reject a wrong or expired pairing code, recover from a disconnect and refuse a damaged file. Package installation may still require internet access.

