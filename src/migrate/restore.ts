import path from "node:path";
import { existsSync, readFileSync } from "node:fs";
import type { PlatformInfo } from "../core/platform.js";
import { editorSettingsOnWindows, editorUserDir } from "../core/platform.js";
import { getItem, methodFor } from "../core/catalog.js";
import { installTools, type EngineContext } from "../core/engine.js";
import { detectItem } from "../core/detect.js";
import { runMethod } from "../adapters/methods.js";
import type { Choose, Select } from "../utils/prompt.js";
import type { Runner } from "../utils/run.js";
import { c } from "../utils/logger.js";
import { EDITORS, installExtensions } from "./editors.js";
import { NPM_NAME, isSafeGitSetting, listNpmGlobals, readGitConfig } from "../manifest/discover.js";
import { convertProfile, convertedProfileTarget, transformGit } from "./transform.js";
import { restoreZshPackages, restoreZshSetup } from "./zsh.js";
import { claudeProjectDir, mergePromptHistory, pathMapper, projectPrompts, rewritePaths } from "./claude-history.js";
import {
  type Backup, type BundledFile, REDACTED, bundleFile, foreignPaths, unbundle, writeWithBackup,
} from "./bundle.js";

export const SECTIONS = ["tools", "apps", "editors", "git", "claude", "claude-history", "npm", "ssh", "shell"] as const;
export type Section = (typeof SECTIONS)[number];

export const SECTION_LABELS: Record<Section, string> = {
  tools: "Developer tools (Git, Node, Docker…)",
  apps: "Other apps found by winget",
  editors: "VS Code / Antigravity extensions and settings",
  git: "Git config",
  claude: "Claude Code settings, commands, agents, skills, MCP servers",
  "claude-history": "Claude Code chat history (sessions, project memory, prompts)",
  npm: "Global npm packages",
  ssh: "SSH config (not keys)",
  shell: "Shell profile (runs at every terminal start: review it first)",
};

/** Personal settings (left out of manifests) that can't start a program. */
const PERSONAL_SAFE_GIT_KEY = /^(user\.(name|email|signingkey)|github\.user|core\.excludesfile)$/i;
/** Restore sets these without asking; every other key (hooks, editors, `!` aliases, includes...) can run code and is opt-in. */
const restoresWithoutAsking = (key: string, values: string[]) =>
  PERSONAL_SAFE_GIT_KEY.test(key) || values.every((v) => isSafeGitSetting(key, v));

export interface RestoreContext extends EngineContext {
  select: Select;
  /** Pick one (Node version). Defaults to the first, recommended choice. */
  choose?: Choose;
  sections: Section[];
  /** --map-path old=new: where projects from the old machine are now (for Claude Code history). */
  mapPaths?: [string, string][];
}

export interface RestoreReport {
  written: string[];
  backedUp: string[];
  notes: string[];
}


export function validateBackup(data: unknown): Backup {
  const b = data as Backup;
  if (!b || b.format !== "dkit-backup") throw new Error("This is not a dkit backup file.");
  if (b.version !== 1) throw new Error(`Unsupported backup version ${b.version}. Update dkit.`);
  return b;
}

/** Which sections have something in them, for the picker. */
export function availableSections(b: Backup, platform: PlatformInfo): Section[] {
  const has: Record<Section, boolean> = {
    tools: b.tools.length > 0,
    apps: b.extraApps.ids.length > 0 && platform.os === "windows",
    editors: b.editors.length > 0,
    git: b.git.config.length > 0 || !!b.git.excludesFile,
    claude: b.claude.files.length > 0 || Object.keys(b.claude.mcpServers).length > 0,
    "claude-history": !!b.claudeHistory && (b.claudeHistory.projects.length > 0 || !!b.claudeHistory.history),
    npm: b.npmGlobals.length > 0,
    ssh: !!b.ssh.config,
    shell: b.shell.length > 0 || !!b.zsh,
  };
  return SECTIONS.filter((s) => has[s]);
}

export async function restoreBackup(b: Backup, ctx: RestoreContext): Promise<RestoreReport> {
  const { runner, platform, log, dryRun } = ctx;
  const report: RestoreReport = { written: [], backedUp: [], notes: [] };
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const want = (s: Section) => ctx.sections.includes(s);
  const crossOs = b.source.os !== platform.os;
  let nodeRuntime: NodeRuntime | null = null;

  const write = (target: string, f: BundledFile, label: string) => {
    const buf = unbundle(f); // throws on checksum mismatch
    const outcome = writeWithBackup(target, buf, stamp, dryRun);
    if (outcome === "unchanged") return;
    const verb = dryRun ? (outcome === "created" ? "would create" : "would replace") : outcome;
    log.info(`  ${c.dim(verb)} ${target}`);
    report.written.push(target);
    if (outcome === "replaced") report.backedUp.push(target);
    const odd = foreignPaths(buf.toString("utf8"), platform.os);
    if (odd.length) report.notes.push(`${label} mentions paths from your old ${b.source.os} machine (${odd.join(", ")}). Check them.`);
  };

  // ── Tools ────────────────────────────────────────────────
  if (want("tools")) {
    log.info(c.bold("\nTools"));
    // On Arch, an apt-only tool has no installer: it's listed for you instead.
    const usable = b.tools.filter((id) => { const i = getItem(id); return i && methodFor(i, platform); });
    const skipped = b.tools.filter((id) => getItem(id) && !usable.includes(id));
    if (skipped.length) report.notes.push(`No automatic installer on this OS for: ${skipped.map((id) => getItem(id)!.name).join(", ")}. Install them yourself.`);
    const chosen = await ctx.select(
      "Which tools should be installed on this machine?",
      usable.map((id) => ({ value: id, name: getItem(id)!.name, checked: true })),
    );
    if (chosen.length) await installTools(chosen, ctx);

    nodeRuntime = await restoreNodeVersion(b, ctx, report);
  }

  // ── Other apps (Windows → Windows) ───────────────────────
  if (want("apps")) {
    log.info(c.bold("\nOther apps"));
    if (b.source.os !== "windows" || platform.os !== "windows") {
      report.notes.push(`${b.extraApps.ids.length} other apps were recorded on ${b.source.os}; they can only be reinstalled automatically on Windows.`);
    } else {
      // Nothing preselected: these can be games, drivers, anything.
      const chosen = await ctx.select(
        "Pick other apps to reinstall (none are selected by default)",
        b.extraApps.ids.map((id) => ({ value: id, name: id, checked: false })),
      );
      for (const id of chosen) {
        if (dryRun) { log.info(`  would run: winget install --id ${id}`); continue; }
        log.step(`Installing ${id}`);
        const r = runMethod({ type: "winget", id }, runner);
        r.ok ? log.ok(id) : log.error(`${id}: ${r.message}`);
      }
    }
  }

  // ── Editors ──────────────────────────────────────────────
  if (want("editors")) {
    runner.refreshPath(); // an editor may have just been installed
    for (const eb of b.editors) {
      const def = EDITORS.find((e) => e.id === eb.id);
      if (!def) continue;
      log.info(c.bold(`\n${eb.name}`));
      const userDir = editorUserDir(platform, def.dirName);

      if (runner.which(def.cli)) {
        const have = new Set(
          runner.run(def.cli, ["--list-extensions"]).stdout.split(/\r?\n/).map((s) => s.trim().toLowerCase()),
        );
        const missing = eb.extensions.filter((e) => !have.has(e.toLowerCase()));
        log.info(`  ${eb.extensions.length - missing.length} extensions already installed, ${missing.length} to add`);
        if (dryRun) for (const ext of missing) log.info(`  ${c.dim("would install")} ${ext}`);
        else {
          const failed = await installExtensions(def.cli, missing, {
            runner, log, force: true, sleep: ctx.sleep, otherOs: crossOs ? platform.os : undefined,
          });
          if (failed.length) report.notes.push(`${failed.length} ${eb.name} extension(s) didn't install. Run \`dkit migrate restore <file> --only editors\` again later; it only adds the missing ones.`);
        }
      } else if (eb.extensions.length) {
        report.notes.push(`${eb.name} is not installed (or \`${def.cli}\` isn't on PATH): ${eb.extensions.length} extensions were not installed. Re-run restore with --only editors after installing it.`);
      }
      if (eb.files.length && editorSettingsOnWindows(platform, def.dirName)) {
        report.notes.push(`${eb.name} runs on Windows when you use it from WSL, so its ${eb.files.length} settings file(s) weren't written here. Restore them on Windows, or turn on Settings Sync.`);
        continue;
      }
      for (const f of eb.files) write(path.join(userDir, ...f.path.split("/")), f, `${eb.name} ${f.path}`);
    }
  }

  // ── Git ──────────────────────────────────────────────────
  if (want("git")) {
    log.info(c.bold("\nGit"));
    runner.refreshPath();
    if (!runner.which("git")) {
      report.notes.push("Git is not installed, so Git config was not restored.");
    } else {
      const grouped = new Map<string, string[]>();
      for (const [k, v] of b.git.config) grouped.set(k, [...(grouped.get(k) ?? []), v]);
      // What's already set here, so identical settings are left alone (and not listed as changes).
      const current = new Map<string, string[]>();
      for (const [k, v] of readGitConfig(runner) ?? []) current.set(k.toLowerCase(), [...(current.get(k.toLowerCase()) ?? []), v]);
      const pending: [string, string[]][] = [];
      for (const [key, original] of grouped) {
        // Settings that mean something else on this OS (line endings, Windows-only editors).
        const t = transformGit(key, original, b.source.os, platform.os);
        if (t.note) report.notes.push(t.note);
        if (!t.values) continue;
        const values = t.values;
        if (current.get(key.toLowerCase())?.join("\n") === values.join("\n")) continue;
        const odd = values.flatMap((v) => foreignPaths(v, platform.os));
        if (crossOs && odd.length) {
          report.notes.push(`Git ${key} = ${values[0]} points to your old machine; set it again for this one.`);
          continue;
        }
        pending.push([key, values]);
      }
      const risky = pending.filter(([k, v]) => !restoresWithoutAsking(k, v));
      const picked = new Set(risky.length ? await ctx.select(
        "These Git settings can run programs. Pick only the ones you trust (none are selected)",
        risky.map(([k, v]) => ({ value: k, name: `${k} = ${v.join(", ")}`, checked: false })),
      ) : []);
      const left = risky.filter(([k]) => !picked.has(k));
      if (left.length) report.notes.push(`Git settings that can run programs were not set: ${left.map(([k]) => k).join(", ")}. Set them by hand if you trust them (git config --global <key> <value>).`);
      const apply = pending.filter(([k, v]) => restoresWithoutAsking(k, v) || picked.has(k));
      for (const [key, values] of apply) {
        if (dryRun) { log.info(`  ${c.dim("would set")} ${key} = ${values.join(", ")}`); continue; }
        if (values.length === 1) runner.run("git", ["config", "--global", key, values[0]]);
        else {
          runner.run("git", ["config", "--global", "--unset-all", key]);
          for (const v of values) runner.run("git", ["config", "--global", "--add", key, v]);
        }
      }
      if (b.git.excludesFile) {
        const target = path.join(platform.home, ".gitignore_global");
        write(target, b.git.excludesFile, "global gitignore");
        if (!dryRun) runner.run("git", ["config", "--global", "core.excludesfile", target.split(path.sep).join("/")]);
      }
      if (!pending.length) log.ok("Git settings already match");
      else if (apply.length && !dryRun) log.ok(`${apply.length} Git setting(s) applied`);
    }
  }

  // ── Claude Code ──────────────────────────────────────────
  if (want("claude")) {
    log.info(c.bold("\nClaude Code"));
    const dir = path.join(platform.home, ".claude");
    for (const f of b.claude.files) write(path.join(dir, ...f.path.split("/")), f, `Claude ${f.path}`);

    const servers = Object.entries(b.claude.mcpServers);
    if (servers.length) {
      runner.refreshPath();
      const claude = runner.which("claude") ?? (existsSync(path.join(platform.claudeBinDir, "claude.exe")) ? path.join(platform.claudeBinDir, "claude.exe") : null);
      for (const [name, cfg] of servers) {
        const json = JSON.stringify(cfg);
        if (json.includes(REDACTED)) {
          report.notes.push(`MCP server "${name}" needs its secrets. Add it with: claude mcp add-json ${name} '<json>' --scope user`);
          continue;
        }
        // Unescape JSON's \\ so paths read as you'd type them (C:\Tools\mcp.exe).
        const odd = crossOs ? foreignPaths(json.replace(/\\\\/g, "\\"), platform.os) : [];
        if (odd.length) {
          report.notes.push(`MCP server "${name}" runs a program from your old ${b.source.os} machine (${odd.join(", ")}), so it wasn't added. Add it again for ${platform.os} with \`claude mcp add\`.`);
          continue;
        }
        if (!claude) { report.notes.push(`MCP server "${name}" not added: Claude Code isn't installed.`); continue; }
        if (dryRun) { log.info(`  ${c.dim("would add MCP server")} ${name}`); continue; }
        try {
          const r = runner.run(claude, ["mcp", "add-json", name, json, "--scope", "user"]);
          r.ok ? log.ok(`MCP server ${name}`) : log.warn(`MCP server ${name}: ${r.stderr || "could not add (it may already exist)"}`);
        } catch {
          report.notes.push(`MCP server "${name}": add it with: claude mcp add-json ${name} '${json}' --scope user`);
        }
      }
    }
    report.notes.push("Claude Code: run `claude` and sign in again (logins are never copied).");
  }

  // ── Claude Code chat history ─────────────────────────────
  // Only ever adds: a session or memory file that's already here is left alone.
  if (want("claude-history") && b.claudeHistory) {
    log.info(c.bold("\nClaude Code chat history"));
    const h = b.claudeHistory;
    const mapper = pathMapper(h, platform, ctx.mapPaths);
    const projectsDir = path.join(platform.home, ".claude", "projects");
    const prompts = h.history ? [...projectPrompts(unbundle(h.history))] : [];
    const projects = new Map(h.projects.map((p) => [p.path, p]));
    for (const { project } of prompts) {
      if (!projects.has(project)) projects.set(project, { path: project, files: [] });
    }
    const placed = [...projects.values()].map((p) => ({ p, to: mapper.map(p.path) }));
    const unplaced = placed.filter((x) => !x.to);
    if (unplaced.length)
      report.notes.push(`Claude Code history: no place on this machine for ${unplaced.map((x) => x.p.path).join(", ")}. Restore again with --map-path "<old>=<new>".`);
    const sessions = (p: { files: BundledFile[] }) => p.files.filter((f) => /^[^/]+\.jsonl$/.test(f.path)).length;
    const chosen = new Set(await ctx.select(
      "Which projects' chat history should be restored?",
      placed.filter((x) => x.to).map(({ p, to }) => ({
        value: p.path, checked: true,
        name: `${to}${to !== p.path ? c.dim(`  (was ${p.path})`) : ""}  ${c.dim(p.files.length ? `${sessions(p)} session(s)` : "prompts only")}`,
      })),
    ));
    let added = 0, kept = 0;
    for (const { p, to } of placed) {
      if (!to || !chosen.has(p.path) || !p.files.length) continue;
      const dir = path.join(projectsDir, claudeProjectDir(to));
      for (const f of p.files) {
        const target = path.join(dir, ...f.path.split("/"));
        if (existsSync(target)) { kept++; continue; }
        const buf = f.path.endsWith(".jsonl") ? rewritePaths(unbundle(f), "cwd", mapper) : unbundle(f);
        writeWithBackup(target, buf, stamp, dryRun);
        report.written.push(target);
        added++;
      }
      log.ok(`${to}: ${sessions(p)} session(s)${p.files.some((f) => f.path.startsWith("memory/")) ? " + memory" : ""}${dryRun ? c.dim(" (dry run)") : ""}`);
      if (!existsSync(to)) report.notes.push(`Claude Code history for ${to} is ready, but that folder isn't on this machine yet. Clone or copy the project there (or restore again with --map-path).`);
    }
    if (kept) log.info(c.dim(`  ${kept} file(s) were already here and left as they are.`));
    // Match source paths before remapping, even if two projects share a destination.
    const selected = prompts.filter(({ project }) => chosen.has(project) && mapper.map(project));
    if (selected.length) {
      const target = path.join(platform.home, ".claude", "history.jsonl");
      const existing = existsSync(target) ? readFileSync(target) : null;
      const incoming = Buffer.from(selected.map(({ line }) => line).join("\n"));
      const merged = mergePromptHistory(existing, rewritePaths(incoming, "project", mapper));
      const outcome = writeWithBackup(target, merged, stamp, dryRun);
      if (outcome !== "unchanged") { report.written.push(target); log.ok(`Prompt history merged${dryRun ? c.dim(" (dry run)") : ""}`); }
      if (outcome === "replaced") report.backedUp.push(target);
    }
    if (added && !dryRun) report.notes.push("Claude Code: open a restored project and run `claude --resume` to pick up a past session.");
  }

  // ── npm globals ──────────────────────────────────────────
  if (want("npm")) {
    log.info(c.bold("\nGlobal npm packages"));
    runner.refreshPath();
    const npm = nodeRuntime ? viaFnm(runner, nodeRuntime) : runner;
    if (nodeRuntime) log.info(c.dim(`  with Node ${nodeRuntime.version} (fnm)`));
    const have = listNpmGlobals(npm, platform);
    if (!have) report.notes.push("npm is not installed, so global npm packages were skipped.");
    else {
      const missing = b.npmGlobals.filter((n) => NPM_NAME.test(n) && !have.includes(n));
      if (!missing.length) log.ok("all present");
      else if (dryRun) log.info(`  ${c.dim("would run")} npm install -g ${missing.join(" ")}`);
      else {
        const res = npm.run("npm", ["install", "-g", ...missing], { inherit: true });
        res.ok ? log.ok(missing.join(", ")) : log.error("npm install -g failed");
      }
    }
  }

  // ── SSH config ───────────────────────────────────────────
  if (want("ssh") && b.ssh.config) {
    log.info(c.bold("\nSSH"));
    write(path.join(platform.home, ".ssh", "config"), b.ssh.config, "SSH config");
  }

  // ── Shell profile ────────────────────────────────────────
  if (want("shell")) {
    log.info(c.bold("\nShell profile"));
    if (!b.shell.length) log.info(`  ${c.dim("none in the backup")}`);
    const fitsHere = (k: string) => (platform.os === "windows" ? k === "powershell" : k !== "powershell");

    // Profiles for another OS's shell: convert what can be converted into one file next to your own profile.
    // Only the main profiles: .p10k.zsh and Oh My Zsh files have nothing to convert.
    const foreign = b.shell.filter((s) => !fitsHere(s.kind) && (s.kind === "powershell" || /^\.(bash|zsh)rc$/.test(s.file.path)));
    if (foreign.length) {
      const parts = foreign.map((s) => convertProfile(unbundle(s.file).toString("utf8"), s.kind, s.file.path));
      const converted = parts.reduce((n, p) => n + p.converted, 0);
      const kinds = [...new Set(foreign.map((s) => s.kind))].join(" and ");
      if (!converted) {
        report.notes.push(`Your ${kinds} profile doesn't run on ${platform.os}, and had nothing dkit could convert. It's in the backup if you want to translate it by hand.`);
      } else {
        const { file, howToLoad } = convertedProfileTarget(platform.home, platform.os, path.join);
        const text = parts.map((p) => p.text).join("\n");
        write(file, bundleFile("profile", Buffer.from(text, "utf8")), "converted shell profile");
        const left = parts.reduce((n, p) => n + p.skipped, 0);
        report.notes.push(`Your ${kinds} profile doesn't run on ${platform.os}: dkit converted ${converted} environment variable(s)/alias(es) into ${file}${left ? ` (${left} line(s) left out)` : ""}. To use it, ${howToLoad}`);
        if (text.includes(REDACTED)) report.notes.push(`${file} has secrets shown as ${REDACTED}: fill them in.`);
      }
    }

    let omz = false;
    if (b.zsh && platform.os === "windows") report.notes.push(b.zsh.ohMyZsh === false ? "zsh add-ons were set up on the old machine; they aren't restored on Windows." : "Oh My Zsh was set up on the old machine; it isn't restored on Windows.");
    else if (b.zsh) {
      const z = b.zsh;
      if (z.ohMyZsh !== false) log.info(`  Oh My Zsh: theme ${z.theme ?? "none"}, plugins ${z.plugins.join(", ") || "none"}`);
      if (z.packages?.length) log.info(`  zsh add-ons from ${z.packageInstaller ?? "a package manager"}: ${z.packages.join(", ")}`);
      omz = await restoreZshSetup(z, ctx, report.notes);
      await restoreZshPackages(z, ctx, report.notes);
      if (z.theme?.startsWith("powerlevel10k") || z.packages?.includes("powerlevel10k")) report.notes.push("Powerlevel10k needs a Nerd Font in your terminal, or its icons show as boxes. Install MesloLGS NF and pick it in your terminal's settings: https://github.com/romkatv/powerlevel10k#fonts");
    }
    const ohMyZshFile = (p: string) => p.startsWith(".oh-my-zsh/");
    if (!omz && b.shell.some((s) => ohMyZshFile(s.file.path))) report.notes.push("Your Oh My Zsh custom files (~/.oh-my-zsh/custom) weren't written because Oh My Zsh isn't installed here. Run restore again with --only shell after installing it.");

    for (const s of b.shell) {
      if (!fitsHere(s.kind) || (ohMyZshFile(s.file.path) && !omz)) continue;
      // The path comes from the backup file: only plain names under your home folder (older Windows backups use "\").
      if (s.file.path.split(/[\\/]/).some((part) => !part || part === "." || part === ".." || part.includes(":"))) {
        report.notes.push(`Skipped a shell file with an unexpected path in the backup: ${JSON.stringify(s.file.path)}.`);
        continue;
      }
      const target = path.join(platform.home, ...s.file.path.split("/"));
      write(target, s.file, `${s.kind} profile`);
      if (unbundle(s.file).toString("utf8").includes(REDACTED))
        report.notes.push(`Your ${s.kind} profile (${target}) had secret values removed. Search it for ${REDACTED} and fill them in, or those variables will be wrong.`);
    }
  }

  report.notes.push(...b.notes);
  return report;
}

// ── Node.js version ──────────────────────────────────────────

/** The Node.js restore set up with fnm, for installing global npm packages under it. */
interface NodeRuntime { fnm: string; version: string }

/** npm commands run under fnm's Node `version` instead of whatever node is on PATH. */
function viaFnm(runner: Runner, rt: NodeRuntime): Runner {
  return {
    ...runner,
    which: (cmd) => (cmd === "npm" || cmd === "node" ? rt.fnm : runner.which(cmd)),
    run: (cmd, args = [], opts) => (cmd === "npm" ? runner.run(rt.fnm, ["exec", `--using=${rt.version}`, "npm", ...args], opts) : runner.run(cmd, args, opts)),
  };
}

/** fnm's command (on PATH, or where it was just put), installing it first if needed. */
async function findFnm(ctx: RestoreContext): Promise<string | null> {
  const item = getItem("fnm")!;
  let s = detectItem(item, ctx);
  if (!s.installed) {
    await installTools(["fnm"], ctx);
    ctx.runner.refreshPath();
    s = detectItem(item, ctx);
  }
  if (!s.installed) return null;
  return s.where && s.where !== "winget" ? s.where : "fnm";
}

/** The line that turns fnm on in this OS's usual shell. dkit doesn't add it: shell profiles are yours. */
function fnmShellSetup(os: PlatformInfo["os"], onPath: boolean): string {
  if (os === "windows") return "add this line to your PowerShell profile (notepad $PROFILE): fnm env --use-on-cd --shell powershell | Out-String | Invoke-Expression";
  const rc = os === "macos" ? "~/.zshrc" : "~/.bashrc";
  const shell = os === "macos" ? "zsh" : "bash";
  return `add ${onPath ? "this line" : "these lines"} to ${rc}: ${onPath ? "" : 'export PATH="$HOME/.local/bin:$PATH"; '}eval "$(fnm env --use-on-cd --shell ${shell})"`;
}

/**
 * Projects can depend on Node's major version, and installers give their own default, not the old one.
 * Offers the old major (recommended), the exact old release, or keeping what's here, and installs the pick with fnm.
 */
async function restoreNodeVersion(b: Backup, ctx: RestoreContext, report: RestoreReport): Promise<NodeRuntime | null> {
  const { runner, log, dryRun, platform } = ctx;
  const there = b.manifest?.tools.find((t) => t.id === "node")?.version; // older backups: unknown, don't guess
  if (!there) return null;
  runner.refreshPath();
  const s = detectItem(getItem("node")!, ctx);
  const here = s.installed ? s.version : undefined;
  const major = there.split(".")[0];
  log.info(`  Node.js: ${there} on the old machine, ${here ?? "none"} here`);
  if (here?.split(".")[0] === major) return null;

  const choose: Choose = ctx.choose ?? (async (_m, choices) => choices[0].value);
  const pick = await choose(`Your old machine used Node.js ${there}. Which Node.js should this one use?`, [
    { value: "major", name: `Node ${major}, newest release, with fnm (recommended: same major as before)` },
    { value: "exact", name: `Node ${there} exactly, with fnm` },
    { value: "keep", name: here ? `Keep Node ${here}` : "The Node.js installer's default version" },
  ]);
  if (pick === "keep") {
    report.notes.push(here
      ? `Node.js was ${there} on the old machine and is ${here} here. Projects made for Node ${major} may not run the same; run restore again and pick Node ${major} if they need it.`
      : `Node.js ${there} was on the old machine. Installing it here gives the installer's default version, which may not be Node ${major}; check \`node --version\` if your projects need it.`);
    return null;
  }
  let version = pick === "exact" ? there : major;
  if (dryRun) {
    log.info(`  ${c.dim("would install")} Node ${version} with fnm`);
    report.notes.push(`Node.js: would install ${version} with fnm (old machine: ${there}, here: ${here ?? "none"}).`);
    return null;
  }

  const fnm = await findFnm(ctx);
  if (!fnm) {
    report.notes.push(`Node.js ${version}: fnm couldn't be installed, so Node wasn't changed. Install fnm (https://github.com/Schniz/fnm), then: fnm install ${version}`);
    return null;
  }
  log.step(`fnm install ${version}`);
  if (!runner.run(fnm, ["install", version], { inherit: true }).ok) {
    const alt = pick === "exact"
      ? await choose(`Node ${there} isn't available from fnm. Use the newest Node ${major} instead?`, [
        { value: "major", name: `Yes, Node ${major}, newest release` },
        { value: "keep", name: "No, leave Node as it is" },
      ])
      : "keep";
    if (alt !== "major" || !runner.run(fnm, ["install", major], { inherit: true }).ok) {
      report.notes.push(`Node.js ${version} couldn't be installed with fnm, so Node wasn't changed. See what's available with: fnm ls-remote`);
      return null;
    }
    report.notes.push(`Node.js ${there} isn't available from fnm, so the newest Node ${major} was installed instead.`);
    version = major;
  }
  log.ok(`Node ${version} installed with fnm`);
  if (await ctx.confirm(`Make Node ${version} the default for new terminals (fnm default ${version})?`)) runner.run(fnm, ["default", version]);
  else report.notes.push(`Node ${version} is installed but not the default. Use it with: fnm use ${version} (or put ${version} in a project's .nvmrc).`);
  report.notes.push(`Node.js with fnm: to have it in new terminals, ${fnmShellSetup(platform.os, !!runner.which("fnm"))}`);
  return { fnm, version };
}
