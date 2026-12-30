---
title: "Migrate"
group: "Guides"
order: 6
---

# Migrate to a new PC or OS

On the old machine:

```powershell
dkit migrate export              # asks for a password, writes dkit-backup-<pc>-<date>.dkit
dkit migrate export -o E:\       # straight to a USB drive
```

Copy the file to the new machine, then:

```powershell
dkit migrate inspect dkit-backup-....dkit             # what's inside, and is it intact (changes nothing)
dkit migrate compare dkit-backup-....dkit             # what differs on this PC: tools, extensions, settings files
dkit migrate restore dkit-backup-....dkit --dry-run   # see every change first
dkit migrate restore dkit-backup-....dkit             # pick sections, then apply
dkit migrate restore backup.dkit --only editors,git   # just some sections
```

The backup is one compressed, **encrypted** file:

- **Encryption:** AES-256-GCM, with the key derived from your password by scrypt. It's built into Node, so there's nothing extra to install.
- **The password can't be recovered.** Without it the backup can't be opened.
- **Damage and tampering:** any change to the file is detected and the backup is refused, rather than half-restored.
- **Scripts:** set `DKIT_BACKUP_PASSWORD` instead of typing the password. `--no-encrypt` makes an unencrypted (still compressed and checksummed) file.
- **Old backups:** `.json` backups from dkit 0.2 still restore.

What's carried over:

| Section | Contents |
|---|---|
| `tools` | Every catalog tool you had, reinstalled with the new OS's installer |
| `apps` | Other apps winget knows about (Windows → Windows, none preselected) |
| `editors` | VS Code, Antigravity, Cursor and Windsurf extensions, settings, keybindings, tasks, snippets |
| `git` | Global Git config and global gitignore. Settings that can run programs (hooks, editors, `!` aliases, includes) are listed separately and are off unless you pick them |
| `claude` | `~/.claude` settings, CLAUDE.md, commands, agents, skills, output styles, user MCP servers |
| `claude-history` | Claude Code chat history: every project's sessions (subagents included), project memory, and your prompt history. Encrypted backups from `dkit migrate export` only |
| `npm` | Global npm packages |
| `ssh` | `~/.ssh/config` (never keys) |
| `shell` | PowerShell profile, or .bashrc/.zshrc plus .zprofile, .zshenv, .p10k.zsh and Oh My Zsh custom files (only restored on a matching OS; shell history never). It runs at every terminal start, so it's off unless you pick it or pass `--only shell` |

**Claude Code chat history.** `dkit migrate export` includes it unless you add `--no-claude-history`. It's left out of unencrypted backups, because transcripts can contain secrets from tool output, and out of snapshots and sync, because it can be hundreds of MB. Claude Code files each project's sessions under the project's folder path, so on restore:

- Each project moves from your old home folder to the new one (`C:\Users\me\code\api` → `/Users/me/code/api`), and the paths recorded in its sessions are updated to match. Projects elsewhere: `--map-path "D:\work=/Users/me/work"` (repeatable).
- Choose which projects to restore, including those marked “prompts only”. DevKit keeps existing sessions and memory files and merges only the selected projects’ prompts into your local history without duplicates.
- Then open the project and run `claude --resume`. If the project folder isn't on the new machine yet, clone it to that path first.
- Not carried over: login credentials (sign in again), file-rewind snapshots (they point at the old machine's files), and live session state.

Moving between Windows, macOS and Linux:

- **Tools:** reinstalled with the new OS's installer (winget ↔ Homebrew ↔ apt/pacman). Tools with no installer there are listed for you to install.
- **Node.js version:** restore shows the old machine's Node version next to this one's. When the major version differs (22 there, 24 here) or Node is missing, it asks: the newest release of the same major (recommended, and what `--yes` picks), the exact old release, or keeping what's here. The pick is installed with [fnm](https://github.com/Schniz/fnm) (installed first if needed), and dkit asks before making it the default. If the exact release isn't available, it offers the same major instead. Global npm packages are then installed under that Node. dkit doesn't edit your shell profile: it prints the one line that turns fnm on in new terminals. Backups from before dkit recorded versions are left alone.
- **Oh My Zsh:** export records your theme, plugins, and the add-ons you cloned with git (Powerlevel10k, zsh-autosuggestions, zsh-syntax-highlighting, zsh-completions...), reading files only. Restore offers to download Oh My Zsh and those add-ons from their https addresses, none selected (`--yes` downloads nothing and prints the `git clone` lines instead). Files you already have are backed up before being replaced, and restoring twice changes nothing. Add-ons installed with Homebrew, apt or pacman instead (with or without Oh My Zsh) are offered with the new machine's installer, and when the folders differ (Mac ↔ Linux) restore prints the `source` lines to use; it doesn't edit your .zshrc. Powerlevel10k needs a Nerd Font in your terminal: restore reminds you.
- **Shell profile:** a PowerShell profile can't run on macOS or Linux, and a .bashrc/.zshrc can't run on Windows. dkit converts environment variables and simple aliases into `~/.dkit/converted/profile.sh` (or `profile.ps1`), and tells you the one line to add to your own profile to load it. Anything more complex is left out and counted, not guessed.
- **Git:** `core.autocrlf` becomes the new OS's usual setting (`true` on Windows, `input` elsewhere). Windows-only editors like Notepad++ aren't set on macOS or Linux.
- **MCP servers and settings that point at the old OS's folders** (like `C:\Tools\mcp.exe`) are listed for you instead of being applied.

On Linux, apt and pacman installs use `sudo`, or run directly when you're root (in containers, for example). On Arch, VS Code settings are read from and written to `~/.config/Code - OSS` when that's the folder in use (Arch's `code` package). Inside WSL, Windows programs on the PATH (`/mnt/c/...`) don't count as Linux tools, except VS Code-based editors (VS Code, Antigravity, Cursor, Windsurf), which you use from Windows.

Safety rules:

- Secret values (tokens, API keys, passwords) are replaced with `<REDACTED>` on export, including keys set in your shell profile (`$env:OPENAI_API_KEY = "..."`, `export GITHUB_TOKEN=...`); restore tells you which to fill back in
- Never exported: SSH private keys, login sessions, Claude credentials, database data. Claude Code chat history only goes into encrypted `dkit migrate export` backups
- Every file that would be overwritten is copied to `*.dkit-backup-<time>` first
- Every file has a checksum; a damaged backup is refused
- Paths from the old OS (like `C:\Tools\vim.exe` on Linux) are flagged instead of applied
