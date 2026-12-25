import path from "node:path";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import type { PlatformInfo } from "../core/platform.js";
import { c } from "../utils/logger.js";
import type { RestoreContext } from "./restore.js";

/** An Oh My Zsh plugin or theme that was installed with `git clone`, so restore can clone it again. */
export interface ZshAddon { name: string; kind: "plugin" | "theme"; url: string }

/** What the old machine's zsh used, read from files (nothing is run). */
export interface ZshSetup {
  theme?: string;
  plugins: string[];
  addons: ZshAddon[];
}

export const OH_MY_ZSH_URL = "https://github.com/ohmyzsh/ohmyzsh.git";
// shortcut: only the default $ZSH and $ZSH_CUSTOM locations, upgrade if users move them.
export const omzDir = (home: string) => path.join(home, ".oh-my-zsh");
export const addonDir = (home: string, a: Pick<ZshAddon, "name" | "kind">) => path.join(omzDir(home), "custom", `${a.kind}s`, a.name);

/** Only plain https clone URLs: git's other transports (ext::, file://) can run commands or read local files. */
export const isSafeCloneUrl = (url: string) => /^https:\/\/[\w.-]+(\/[\w.~-]+)+$/.test(url);

/** zsh startup files besides .zshrc, plus Oh My Zsh custom/*.zsh (your own aliases and functions). History is never included. */
export function zshExtraFiles(home: string): string[] {
  const files = [".zprofile", ".zshenv", ".p10k.zsh"].map((f) => path.join(home, f));
  const custom = path.join(omzDir(home), "custom");
  if (existsSync(custom)) files.push(...readdirSync(custom).filter((f) => f.endsWith(".zsh")).map((f) => path.join(custom, f)));
  return files.filter((f) => existsSync(f));
}

function originUrl(dir: string): string | undefined {
  try {
    return readFileSync(path.join(dir, ".git", "config"), "utf8").match(/\[remote "origin"\][^[]*?\burl\s*=\s*(\S+)/)?.[1];
  } catch { return undefined; }
}

/** Oh My Zsh's theme, plugins and cloned add-ons. `undefined` when Oh My Zsh isn't installed. */
export function inventoryZsh(platform: PlatformInfo): { setup?: ZshSetup; notes: string[] } {
  const notes: string[] = [];
  if (platform.os === "windows" || !existsSync(path.join(omzDir(platform.home), "oh-my-zsh.sh"))) return { notes };
  let rc = "";
  try { rc = readFileSync(path.join(platform.home, ".zshrc"), "utf8"); } catch { /* no .zshrc */ }
  const theme = rc.match(/^\s*ZSH_THEME=["']?([^"'\s]*)/m)?.[1] || undefined;
  const plugins = (rc.match(/^\s*plugins=\(([^)]*)\)/m)?.[1] ?? "").split(/\s+/).filter((p) => p && !p.startsWith("#"));

  const addons: ZshAddon[] = [];
  for (const kind of ["plugin", "theme"] as const) {
    const dir = path.join(omzDir(platform.home), "custom", `${kind}s`);
    if (!existsSync(dir)) continue;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name === "example") continue;
      const url = originUrl(path.join(dir, e.name));
      if (url && isSafeCloneUrl(url)) addons.push({ name: e.name, kind, url });
      else notes.push(`Oh My Zsh ${kind} "${e.name}" wasn't installed with git from an https address, so it isn't in the backup. Copy ~/.oh-my-zsh/custom/${kind}s/${e.name} yourself.`);
    }
  }
  return { setup: { theme, plugins, addons }, notes };
}

/**
 * Offer to clone Oh My Zsh and the old machine's add-ons. Nothing is pre-selected: they run at every terminal start.
 * Returns whether Oh My Zsh is here afterwards (its custom files can only go in then: a clone needs an empty folder).
 */
export async function restoreZshSetup(z: ZshSetup, ctx: RestoreContext, notes: string[]): Promise<boolean> {
  const { home } = ctx.platform;
  let omz = existsSync(omzDir(home));
  const missing = [
    { value: "oh-my-zsh", name: "Oh My Zsh", url: OH_MY_ZSH_URL, dir: omzDir(home) },
    ...z.addons.filter((a) => isSafeCloneUrl(a.url)).map((a) => ({ value: `${a.kind}:${a.name}`, name: `${a.name} (${a.kind})`, url: a.url, dir: addonDir(home, a) })),
  ].filter((d) => !existsSync(d.dir));
  if (!missing.length) return omz;
  if (!ctx.runner.which("git")) {
    notes.push(`Oh My Zsh and its add-ons need Git to download (${missing.map((d) => d.name).join(", ")}). Install Git, then run restore again with --only shell.`);
    return omz;
  }
  const picked = new Set(await ctx.select(
    "Download these? They run at every terminal start. Pick the ones you trust (none are selected)",
    missing.map((d) => ({ value: d.value, name: `${d.name}  ${d.url}`, checked: false })),
  ));
  const skipped: typeof missing = [];
  for (const d of missing) {
    // Add-ons live inside Oh My Zsh's folder, and Oh My Zsh comes first in the list.
    if (!picked.has(d.value) || (d.value !== "oh-my-zsh" && !omz)) { skipped.push(d); continue; }
    if (ctx.dryRun) ctx.log.info(`  ${c.dim("would download")} ${d.name} → ${d.dir}`);
    else if (!ctx.runner.run("git", ["clone", "--depth=1", d.url, d.dir], { inherit: true }).ok) { skipped.push(d); continue; }
    if (d.value === "oh-my-zsh") omz = true;
  }
  if (skipped.length) notes.push(`Not downloaded: ${skipped.map((d) => d.name).join(", ")}. Your zsh files expect them. To add them yourself: ${skipped.map((d) => `git clone --depth=1 ${d.url} ${d.dir}`).join(" ; ")}`);
  return omz;
}
