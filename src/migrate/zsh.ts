import path from "node:path";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import type { PlatformInfo } from "../core/platform.js";
import type { Method } from "../core/catalog.js";
import { runMethod } from "../adapters/methods.js";
import { managedName } from "../maintain/maintain.js";
import { c } from "../utils/logger.js";
import type { RestoreContext } from "./restore.js";

/** An Oh My Zsh plugin or theme that was installed with `git clone`, so restore can clone it again. */
export interface ZshAddon { name: string; kind: "plugin" | "theme"; url: string }

/** What the old machine's zsh used, read from files (nothing is run). */
export interface ZshSetup {
  /** false: zsh add-ons from a package manager, without Oh My Zsh. Missing in older backups, which always had Oh My Zsh. */
  ohMyZsh?: false;
  theme?: string;
  plugins: string[];
  addons: ZshAddon[];
  /** Add-ons installed with a package manager (ids from ZSH_PACKAGES), and which one. */
  packages?: string[];
  packageInstaller?: ZshInstaller;
}

export type ZshInstaller = "brew" | "apt" | "pacman";

/**
 * zsh add-ons people install with Homebrew, apt or pacman and load with a `source` line.
 * `pkg`: the package name per installer (none: not packaged there). `line`: what loads it there.
 */
export const ZSH_PACKAGES: { id: string; dirs: string[]; pkg: Partial<Record<ZshInstaller, string>>; line: Partial<Record<ZshInstaller, string>> }[] = [
  {
    id: "zsh-autosuggestions", dirs: ["zsh-autosuggestions"],
    pkg: { brew: "zsh-autosuggestions", apt: "zsh-autosuggestions", pacman: "zsh-autosuggestions" },
    line: {
      brew: 'source "$(brew --prefix)/share/zsh-autosuggestions/zsh-autosuggestions.zsh"',
      apt: "source /usr/share/zsh-autosuggestions/zsh-autosuggestions.zsh",
      pacman: "source /usr/share/zsh/plugins/zsh-autosuggestions/zsh-autosuggestions.zsh",
    },
  },
  {
    id: "zsh-syntax-highlighting", dirs: ["zsh-syntax-highlighting"],
    pkg: { brew: "zsh-syntax-highlighting", apt: "zsh-syntax-highlighting", pacman: "zsh-syntax-highlighting" },
    line: {
      brew: 'source "$(brew --prefix)/share/zsh-syntax-highlighting/zsh-syntax-highlighting.zsh"',
      apt: "source /usr/share/zsh-syntax-highlighting/zsh-syntax-highlighting.zsh",
      pacman: "source /usr/share/zsh/plugins/zsh-syntax-highlighting/zsh-syntax-highlighting.zsh",
    },
  },
  {
    id: "zsh-history-substring-search", dirs: ["zsh-history-substring-search"],
    pkg: { brew: "zsh-history-substring-search", pacman: "zsh-history-substring-search" },
    line: {
      brew: 'source "$(brew --prefix)/share/zsh-history-substring-search/zsh-history-substring-search.zsh"',
      pacman: "source /usr/share/zsh/plugins/zsh-history-substring-search/zsh-history-substring-search.zsh",
    },
  },
  {
    id: "powerlevel10k", dirs: ["powerlevel10k", "zsh-theme-powerlevel10k"],
    pkg: { brew: "powerlevel10k", pacman: "zsh-theme-powerlevel10k" },
    line: {
      brew: 'source "$(brew --prefix)/share/powerlevel10k/powerlevel10k.zsh-theme"',
      pacman: "source /usr/share/zsh-theme-powerlevel10k/powerlevel10k.zsh-theme",
    },
  },
  {
    // pacman's package puts its completions where zsh already looks: no line needed there.
    id: "zsh-completions", dirs: ["zsh-completions"],
    pkg: { brew: "zsh-completions", pacman: "zsh-completions" },
    line: { brew: 'FPATH="$(brew --prefix)/share/zsh-completions:$FPATH"' },
  },
];

/** The package manager zsh add-ons come from on this machine, if dkit knows it. */
export function zshInstaller(platform: PlatformInfo): ZshInstaller | undefined {
  if (platform.os === "macos") return "brew";
  if (platform.os === "linux") return platform.distro === "debian" ? "apt" : platform.distro === "arch" ? "pacman" : undefined;
  return undefined;
}

const packageMethod = (i: ZshInstaller, name: string): Method =>
  i === "brew" ? { type: "brew", formula: name } : { type: i, packages: [name] };

/** Add-ons a zsh startup file loads from a package manager's share folder (not ~/.local/share: that's a manual copy). */
export function zshPackagesIn(text: string): string[] {
  const live = text.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
  return ZSH_PACKAGES.filter((p) => new RegExp(String.raw`(?<!\.local)/share/(?:zsh/plugins/)?(?:${p.dirs.join("|")})(?![\w-])`).test(live)).map((p) => p.id);
}

export const OH_MY_ZSH_URL = "https://github.com/ohmyzsh/ohmyzsh.git";
// shortcut: only the default $ZSH and $ZSH_CUSTOM locations, upgrade if users move them.
export const omzDir = (home: string) => path.join(home, ".oh-my-zsh");
export const addonDir = (home: string, a: Pick<ZshAddon, "name" | "kind">) => path.join(omzDir(home), "custom", `${a.kind}s`, a.name);

/** Only plain https clone URLs: git's other transports (ext::, file://) can run commands or read local files. */
export const isSafeCloneUrl = (url: string) => /^https:\/\/[\w.-]+(\/[\w.~-]+)+$/.test(url);

/** An add-on from a backup is cloned into custom/<kind>s/<name>: a name like "../../x" would put it anywhere. */
const isSafeAddon = (a: ZshAddon) => isSafeCloneUrl(a.url) && (a.kind === "plugin" || a.kind === "theme") && /^\w[\w.-]*$/.test(a.name);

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

/** Oh My Zsh's theme, plugins and cloned add-ons, and add-ons from a package manager. `undefined` when there's neither. */
export function inventoryZsh(platform: PlatformInfo): { setup?: ZshSetup; notes: string[] } {
  const notes: string[] = [];
  if (platform.os === "windows") return { notes };
  const read = (f: string) => { try { return readFileSync(path.join(platform.home, f), "utf8"); } catch { return ""; } };
  const rc = read(".zshrc");
  const ids = zshPackagesIn([rc, read(".zprofile"), read(".zshenv")].join("\n"));
  const installer = zshInstaller(platform);
  const pk = ids.length ? { packages: ids, ...(installer ? { packageInstaller: installer } : {}) } : {};
  if (!existsSync(path.join(omzDir(platform.home), "oh-my-zsh.sh"))) {
    return ids.length ? { setup: { ohMyZsh: false, plugins: [], addons: [], ...pk }, notes } : { notes };
  }
  const theme = rc.match(/^\s*ZSH_THEME=["']?([^"'\s]*)/m)?.[1] || undefined;
  const plugins = (rc.match(/^\s*plugins=\(([^)]*)\)/m)?.[1] ?? "").replace(/#.*$/gm, "").split(/\s+/).filter(Boolean);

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
  return { setup: { theme, plugins, addons, ...pk }, notes };
}

/**
 * Offer to clone Oh My Zsh and the old machine's add-ons. Nothing is pre-selected: they run at every terminal start.
 * Returns whether Oh My Zsh is here afterwards (its custom files can only go in then: a clone needs an empty folder).
 */
export async function restoreZshSetup(z: ZshSetup, ctx: RestoreContext, notes: string[]): Promise<boolean> {
  const { home } = ctx.platform;
  let omz = existsSync(omzDir(home));
  if (z.ohMyZsh === false) return omz;
  const missing = [
    { value: "oh-my-zsh", name: "Oh My Zsh", url: OH_MY_ZSH_URL, dir: omzDir(home) },
    ...z.addons.filter(isSafeAddon).map((a) => ({ value: `${a.kind}:${a.name}`, name: `${a.name} (${a.kind})`, url: a.url, dir: addonDir(home, a) })),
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

/**
 * Offer to install the add-ons the old machine got from Homebrew, apt or pacman, with this machine's installer.
 * Nothing pre-selected, like the downloads. dkit doesn't edit your zsh files: when the installer differs, the
 * folder in each `source` line does too, so the lines for this machine are printed instead.
 */
export async function restoreZshPackages(z: ZshSetup, ctx: RestoreContext, notes: string[]): Promise<void> {
  const known = ZSH_PACKAGES.filter((p) => z.packages?.includes(p.id));
  if (!known.length) return;
  const installer = zshInstaller(ctx.platform);
  if (!installer) {
    notes.push(`Your zsh files load ${known.map((p) => p.id).join(", ")} from a package manager dkit can't use here. Install them yourself and update the \`source\` lines.`);
    return;
  }
  const here = known.filter((p) => p.pkg[installer]);
  const none = known.filter((p) => !p.pkg[installer]);
  if (none.length) notes.push(`No ${installer} package for ${none.map((p) => p.id).join(", ")}. Clone it from GitHub, or drop its line from your zsh files.`);

  const missing = here.filter((p) => !managedName(packageMethod(installer, p.pkg[installer]!), { runner: ctx.runner, platform: ctx.platform }));
  if (missing.length) {
    const picked = new Set(await ctx.select(
      `Install these zsh add-ons with ${installer}? They run at every terminal start (none are selected)`,
      missing.map((p) => ({ value: p.id, name: `${p.id}  ${c.dim(`${installer} ${p.pkg[installer]}`)}`, checked: false })),
    ));
    const skipped: string[] = [];
    for (const p of missing) {
      const name = p.pkg[installer]!;
      if (!picked.has(p.id)) { skipped.push(name); continue; }
      if (ctx.dryRun) { ctx.log.info(`  ${c.dim("would install")} ${name} (${installer})`); continue; }
      const r = runMethod(packageMethod(installer, name), ctx.runner);
      if (!r.ok) skipped.push(name);
    }
    const cmd = { brew: "brew install", apt: "sudo apt-get install", pacman: "sudo pacman -S" }[installer];
    if (skipped.length) notes.push(`zsh add-ons not installed: ${skipped.join(", ")}. Your zsh files expect them. To add them yourself: ${cmd} ${skipped.join(" ")}`);
  }

  if (z.packageInstaller !== installer) {
    const lines = here.map((p) => p.line[installer]).filter(Boolean);
    if (lines.length) notes.push(`Your zsh files load add-ons from the old machine's ${z.packageInstaller ?? "package"} folders, which differ here. Replace those \`source\` lines in ~/.zshrc with: ${lines.join(" ; ")}`);
  }
}
