import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export type OS = "windows" | "macos" | "linux";

/** Which package manager a Linux distro uses: apt (Debian, Ubuntu, Mint...) or pacman (Arch, Manjaro, EndeavourOS...). */
export type LinuxFamily = "debian" | "arch";

export interface PlatformInfo {
  os: OS;
  arch: string;
  hostname: string;
  home: string;
  /** Windows %APPDATA%; on other OSes the equivalent config root. */
  appData: string;
  /** Where the official Claude Code native installer puts the binary. */
  claudeBinDir: string;
  /** Linux running inside WSL on a Windows PC. */
  wsl?: boolean;
  /** Linux only: the distro family, from /etc/os-release. Unset when it's neither (Fedora...) or unknown. */
  distro?: LinuxFamily;
}

/** The distro family from /etc/os-release text: its ID, or failing that one of its ID_LIKE parents. */
export function parseOsRelease(text: string): LinuxFamily | undefined {
  const field = (k: string) => (text.match(new RegExp(`^${k}=["']?([^"'\n]*)`, "m"))?.[1] ?? "").toLowerCase();
  const ids = [field("ID"), ...field("ID_LIKE").split(/\s+/)].filter(Boolean);
  for (const id of ids) {
    if (id === "arch" || id === "archarm") return "arch";
    if (id === "debian" || id === "ubuntu") return "debian";
  }
  return undefined;
}

function readDistro(): LinuxFamily | undefined {
  for (const f of ["/etc/os-release", "/usr/lib/os-release"]) {
    try { return parseOsRelease(readFileSync(f, "utf8")); } catch { /* try the next one */ }
  }
  return undefined;
}

/** A Windows program seen from inside WSL (/mnt/c/...): it isn't a Linux tool. */
export const isWindowsSidePath = (p: string) => /^\/mnt\/[a-z]\//i.test(p);

export function detectPlatform(): PlatformInfo {
  const p = process.platform;
  const osName: OS = p === "win32" ? "windows" : p === "darwin" ? "macos" : "linux";
  const home = os.homedir();
  const appData =
    osName === "windows"
      ? process.env.APPDATA ?? path.join(home, "AppData", "Roaming")
      : osName === "macos"
        ? path.join(home, "Library", "Application Support")
        : process.env.XDG_CONFIG_HOME ?? path.join(home, ".config");
  return {
    os: osName,
    arch: process.arch,
    hostname: os.hostname(),
    home,
    appData,
    claudeBinDir: path.join(home, ".local", "bin"),
    wsl: osName === "linux" && (!!process.env.WSL_DISTRO_NAME || /microsoft/i.test(os.release())),
    distro: osName === "linux" ? readDistro() : undefined,
  };
}

/**
 * Other folder names an editor uses on Linux. Arch's `code` package is the open-source build,
 * which keeps its settings in "Code - OSS" (the `code` command is the same).
 */
const LINUX_DIR_ALIASES: Record<string, string[]> = { Code: ["Code - OSS"] };

/**
 * VS Code and its forks keep settings in <appData>/<dirName>/User on every OS. On Linux, if that
 * folder doesn't exist but an alias does ("Code - OSS"), the alias is the one in use.
 */
export function editorUserDir(platform: PlatformInfo, dirName: string, exists = existsSync): string {
  const dir = (name: string) => path.join(platform.appData, name, "User");
  if (platform.os === "linux" && !exists(dir(dirName))) {
    const alias = LINUX_DIR_ALIASES[dirName]?.find((a) => exists(dir(a)));
    if (alias) return dir(alias);
  }
  return dir(dirName);
}

/**
 * In WSL, VS Code-style editors usually run on Windows and keep their settings there, so files
 * written to Linux's ~/.config/<editor>/User would do nothing. Only a Linux-installed editor (whose
 * settings folder already exists) gets them.
 */
export function editorSettingsOnWindows(platform: PlatformInfo, dirName: string, exists = existsSync): boolean {
  return !!platform.wsl && !exists(editorUserDir(platform, dirName, exists));
}
