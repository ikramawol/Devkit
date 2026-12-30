import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Runner } from "../utils/run.js";
import type { Logger } from "../utils/logger.js";
import type { PlatformInfo } from "../core/platform.js";
import { editorUserDir } from "../core/platform.js";
import { CATALOG } from "../core/catalog.js";
import { scanEnvironment } from "../manifest/manifest.js";
import { inventoryZsh, zshExtraFiles } from "./zsh.js";
import { listExtensions, readGitConfig, shellProfiles } from "../manifest/discover.js";
import { EDITORS, EDITOR_DIRS, EDITOR_FILES } from "./editors.js";
import { collectClaudeHistory } from "./claude-history.js";
import {
  type Backup, type BundledFile, bundleFile, collectDir, redactJson, redactJsonc, redactShell,
} from "./bundle.js";

export interface ExportDeps {
  runner: Runner;
  platform: PlatformInfo;
  log: Logger;
  exists?: (p: string) => boolean;
  /**
   * Include Claude Code chat history and project memory (`dkit migrate export`, encrypted only:
   * transcripts can hold secrets from tool output). Snapshots and sync leave it out.
   */
  claudeHistory?: boolean;
}

const read = (p: string) => (existsSync(p) ? readFileSync(p) : null);

// What we take from ~/.claude. Sessions, history, caches and credentials stay behind.
const CLAUDE_FILES = ["settings.json", "CLAUDE.md", "keybindings.json"];
const CLAUDE_DIRS = ["commands", "agents", "skills", "output-styles"];
// Inside those: skills Claude syncs from your account by itself (it re-downloads them after sign-in).
const CLAUDE_SKIP: Record<string, string[]> = { skills: ["synced"] };

export function createBackup(deps: ExportDeps): Backup {
  const { runner, platform, log } = deps;
  const notes: string[] = [];

  // 1. The manifest (same as `dkit scan`): tools and versions, extensions, npm packages, Git preferences.
  // Machine tools only: project libraries live in each project's package.json, not on the machine.
  log.step("Checking installed tools");
  const manifest = scanEnvironment(deps);
  const tools = manifest.tools.map((t) => t.id);
  log.ok(`${tools.length} tools: ${tools.join(", ")}`);

  // 2. Other apps (Windows): everything winget can see, minus what the catalog covers.
  const extraApps: Backup["extraApps"] = { source: "winget", ids: [] };
  if (platform.os === "windows" && runner.which("winget")) {
    log.step("Listing other apps with winget");
    const dir = mkdtempSync(path.join(os.tmpdir(), "dkit-"));
    const file = path.join(dir, "winget.json");
    const r = runner.run("winget", ["export", "-o", file, "--accept-source-agreements", "--disable-interactivity"]);
    if (existsSync(file)) {
      try {
        const data = JSON.parse(readFileSync(file, "utf8"));
        const known = new Set(CATALOG.map((i) => (i.install.windows?.type === "winget" ? i.install.windows.id : "")));
        for (const src of data.Sources ?? [])
          for (const p of src.Packages ?? [])
            if (p.PackageIdentifier && !known.has(p.PackageIdentifier)) extraApps.ids.push(p.PackageIdentifier);
        log.ok(`${extraApps.ids.length} other apps recorded`);
      } catch {
        log.warn("Could not read winget's export");
      }
    } else if (!r.ok) log.warn("winget export failed; other apps were not recorded");
    rmSync(dir, { recursive: true, force: true });
  }

  // 3. Editors: extensions and user settings.
  const editors: Backup["editors"] = [];
  for (const ed of EDITORS) {
    const userDir = editorUserDir(platform, ed.dirName);
    const hasCli = !!runner.which(ed.cli);
    if (!hasCli && !existsSync(userDir)) continue;
    log.step(`Reading ${ed.name}`);
    const extensions = manifest.editors.find((e) => e.id === ed.id)?.extensions ?? (hasCli ? listExtensions(runner, ed.cli) ?? [] : []);
    if (!hasCli) notes.push(`${ed.name}: \`${ed.cli}\` command not found, so extensions were not recorded.`);

    const files: BundledFile[] = [];
    for (const f of EDITOR_FILES) {
      const buf = read(path.join(userDir, f));
      if (!buf) continue;
      const { text, redacted } = redactJsonc(buf.toString("utf8"));
      if (redacted.length) notes.push(`${ed.name} ${f}: removed secret values (${redacted.join(", ")}). Re-enter them after restore.`);
      files.push(bundleFile(f, Buffer.from(text, "utf8")));
    }
    for (const d of EDITOR_DIRS) files.push(...collectDir(path.join(userDir, d), d));
    editors.push({ id: ed.id, name: ed.name, extensions, files });
    log.ok(`${ed.name}: ${extensions.length} extensions, ${files.length} settings files`);
  }

  // 4. Git global config.
  const git: Backup["git"] = { config: [] };
  const gitConfig = readGitConfig(runner); // secrets already left out
  if (gitConfig) {
    log.step("Reading Git config");
    for (const [key, value] of gitConfig) {
      if (key === "core.excludesfile") {
        const p = value.replace(/^~/, platform.home);
        const buf = read(p);
        if (buf) git.excludesFile = bundleFile(".gitignore_global", buf);
        continue; // the path is rewritten on restore
      }
      git.config.push([key, value]);
    }
    log.ok(`${git.config.length} Git settings`);
  }

  // 5. Claude Code: settings, memory, commands, agents, skills, user-level MCP servers.
  const claude: Backup["claude"] = { files: [], mcpServers: {} };
  const claudeDir = path.join(platform.home, ".claude");
  if (existsSync(claudeDir)) {
    log.step("Reading Claude Code config");
    for (const f of CLAUDE_FILES) {
      const buf = read(path.join(claudeDir, f));
      if (!buf) continue;
      if (f.endsWith(".json")) {
        try {
          const { value, redacted } = redactJson(JSON.parse(buf.toString("utf8")));
          if (redacted.length) {
            notes.push(`Claude ${f}: removed secret values (${redacted.join(", ")}).`);
            claude.files.push(bundleFile(f, Buffer.from(JSON.stringify(value, null, 2) + "\n", "utf8")));
            continue;
          }
          // Nothing secret: keep the exact bytes so an unchanged file restores as "unchanged".
        } catch { /* not valid JSON: carry as-is */ }
      }
      claude.files.push(bundleFile(f, buf));
    }
    for (const d of CLAUDE_DIRS) claude.files.push(...collectDir(path.join(claudeDir, d), d, undefined, CLAUDE_SKIP[d]));

    const cfg = read(path.join(platform.home, ".claude.json"));
    if (cfg) {
      try {
        const servers = JSON.parse(cfg.toString("utf8")).mcpServers ?? {};
        const { value, redacted } = redactJson(servers);
        claude.mcpServers = value as Record<string, unknown>;
        if (redacted.length) notes.push(`MCP servers: removed secret values (${redacted.join(", ")}). Fill them in with \`claude mcp\` after restore.`);
      } catch { /* ignore */ }
    }
    log.ok(`Claude Code: ${claude.files.length} files, ${Object.keys(claude.mcpServers).length} MCP servers`);
  }

  // 5b. Claude Code chat history and project memory, if asked for.
  let claudeHistory: Backup["claudeHistory"];
  if (deps.claudeHistory) {
    log.step("Reading Claude Code chat history");
    const r = collectClaudeHistory(platform);
    if (r.tooBig) notes.push("Claude Code chat history is too big for one backup, so it was left out. Delete old sessions in ~/.claude/projects, or copy that folder yourself.");
    else if (r.history) {
      claudeHistory = r.history;
      const sessions = r.history.projects.reduce((n, p) => n + p.files.filter((f) => /^[^/]+\.jsonl$/.test(f.path)).length, 0);
      log.ok(`Claude Code history: ${r.history.projects.length} projects, ${sessions} sessions${r.history.history ? ", prompt history" : ""}`);
    }
    if (r.unknown.length) notes.push(`Claude Code history: ${r.unknown.length} project folder(s) left out because their project path isn't recorded (${r.unknown.slice(0, 3).join(", ")}${r.unknown.length > 3 ? ", ..." : ""}).`);
  }

  // 6. Global npm packages (other than ones the catalog installs).
  const npmGlobals = manifest.npmGlobals;
  if (npmGlobals.length) log.ok(`${npmGlobals.length} global npm packages`);

  // 7. SSH config (never keys) and shell profile.
  const ssh: Backup["ssh"] = {};
  const sshCfg = read(path.join(platform.home, ".ssh", "config"));
  if (sshCfg) ssh.config = bundleFile("config", sshCfg);
  notes.push("SSH private keys were NOT exported. Copy them yourself or create new ones and add them to GitHub.");

  const shell: Backup["shell"] = [];
  const zsh = inventoryZsh(platform);
  notes.push(...zsh.notes);
  const extras = platform.os === "windows" ? [] : zshExtraFiles(platform.home).map((file) => ({ kind: "zsh" as const, file }));
  for (const { kind, file: p } of [...shellProfiles(platform), ...extras]) {
    const buf = readFileSync(p);
    const rel = path.relative(platform.home, p).split(path.sep).join("/");
    const { text, redacted } = redactShell(buf.toString("utf8"));
    if (redacted.length) notes.push(`${kind} profile (${rel}): removed secret values (${redacted.join(", ")}). Fill them in after restore.`);
    // Nothing secret: keep the exact bytes so an unchanged file restores as "unchanged".
    shell.push({ kind, file: bundleFile(rel, redacted.length ? Buffer.from(text, "utf8") : buf) });
  }

  return {
    format: "dkit-backup",
    version: 1,
    createdAt: new Date().toISOString(),
    source: { os: platform.os, hostname: platform.hostname },
    tools,
    extraApps,
    editors,
    git,
    claude,
    ...(claudeHistory ? { claudeHistory } : {}),
    npmGlobals,
    ssh,
    shell,
    ...(zsh.setup ? { zsh: zsh.setup } : {}),
    notes,
    manifest,
  };
}
