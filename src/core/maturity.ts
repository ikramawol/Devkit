import type { LinuxFamily, OS } from "./platform.js";
import { methodFor, type CatalogItem } from "./catalog.js";

/**
 * How far dkit's support for a resource goes, on one OS. Worked out from what the
 * catalog entry actually defines, so a resource is never shown as more supported than it is.
 */
export const LEVELS = [
  { level: 1, key: "discover", label: "Discover", means: "tells whether it's installed" },
  { level: 2, key: "install", label: "Install", means: "installs it with this OS's installer" },
  { level: 3, key: "configure", label: "Configure", means: "applies settings for you" },
  { level: 4, key: "snapshot", label: "Snapshot & restore", means: "`dkit migrate` saves and restores its settings" },
  { level: 5, key: "maintain", label: "Maintain", means: "updates, uninstalls and diagnoses it" },
] as const;

export type Capability = (typeof LEVELS)[number]["key"];

export interface Maturity {
  /** Highest level reached with every level below it also supported (0 = not even discoverable). */
  level: number;
  has: Record<Capability, boolean>;
}

export function maturityOf(item: CatalogItem, os: OS, distro?: LinuxFamily): Maturity {
  const { command, commandOn, paths } = item.detect;
  const method = methodFor(item, { os, distro });
  // Project resources work the same everywhere: found in package.json, added with the package manager.
  const projectPkgs = item.kind === "project" && !!(item.packages?.deps?.length || item.packages?.dev?.length);
  const has: Record<Capability, boolean> = {
    discover:
      projectPkgs ||
      (!!command && (!commandOn || commandOn.includes(os))) ||
      !!paths?.[os]?.length ||
      (os === "windows" && method?.type === "winget"), // winget can always tell
    install: projectPkgs || (!!method && method.type !== "manual"),
    configure: false, // no resource applies settings yet
    snapshot: !!item.snapshot?.length,
    // `dkit update` and `dkit uninstall` both work through this installer (scripts can't be uninstalled for you).
    maintain: !!method && ["winget", "brew", "apt", "pacman", "aur", "npm"].includes(method.type) && !item.keepOn?.[os],
  };
  let level = 0;
  for (const l of LEVELS) {
    if (!has[l.key]) break;
    level = l.level;
  }
  return { level, has };
}

export const levelLabel = (level: number) =>
  level === 0 ? "Level 0 · Not supported" : `Level ${level} · ${LEVELS[level - 1].label}`;
