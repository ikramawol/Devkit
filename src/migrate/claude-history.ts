import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { PlatformInfo } from "../core/platform.js";
import {
  bundleFileGz, DKIT_BACKUP_COPY, type BundledFile, type ClaudeHistoryBackup, type ClaudeProjectHistory,
} from "./bundle.js";

/**
 * Claude Code chat history: sessions, subagent transcripts and project memory, filed under
 * ~/.claude/projects/<folder>, where <folder> is derived from the project's absolute path.
 * Each message also records that path (`cwd`), and
 * ~/.claude/history.jsonl records it per prompt (`project`). On another machine the project lives
 * somewhere else, so restore files each project under its new folder and updates those paths.
 */

/** The folder name Claude Code files a project's sessions under. */
export function claudeProjectDir(projectPath: string): string {
  const sanitized = projectPath.replace(/[^a-zA-Z0-9]/g, "-");
  if (sanitized.length <= 200) return sanitized;

  // Claude Code hashes the original UTF-16 code units with signed 32-bit overflow.
  let hash = 0;
  for (let i = 0; i < projectPath.length; i++) {
    hash = (31 * hash + projectPath.charCodeAt(i)) | 0;
  }
  return `${sanitized.slice(0, 200)}-${Math.abs(hash).toString(36)}`;
}

/** More than this (gzipped, base64) and the backup can't be built in memory: history is left out. */
export const MAX_HISTORY_CHARS = 300 * 1024 * 1024;

function walk(dir: string, rel = ""): { rel: string; full: string }[] {
  const out: { rel: string; full: string }[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walk(full, r));
    else if (e.isFile() && !DKIT_BACKUP_COPY.test(e.name)) out.push({ rel: r, full });
  }
  return out;
}

/** The project's path, from the first message whose `cwd` matches the folder name. */
function projectPathFrom(jsonl: Buffer, dirName: string): string | null {
  for (const line of jsonl.toString("utf8").split("\n")) {
    if (!line.includes('"cwd"')) continue;
    try {
      const cwd = (JSON.parse(line) as { cwd?: unknown }).cwd;
      if (typeof cwd === "string" && claudeProjectDir(cwd) === dirName) return cwd;
    } catch { /* a cut-off last line */ }
  }
  return null;
}

/** Only prompts attributable to a project can participate in a selective restore. */
export function* projectPrompts(buf: Buffer | null) {
  for (const line of buf?.toString("utf8").split("\n") ?? []) {
    try {
      const { project } = JSON.parse(line) as { project?: unknown };
      if (typeof project === "string" && project.length) yield { project, line };
    } catch { /* skip */ }
  }
}

export interface CollectResult {
  history: ClaudeHistoryBackup | null;
  /** Folders whose project path couldn't be found (left out). */
  unknown: string[];
  tooBig?: boolean;
}

/** Everything under ~/.claude/projects, plus history.jsonl. Credentials and live session state aren't in there. */
export function collectClaudeHistory(platform: PlatformInfo): CollectResult {
  const claudeDir = path.join(platform.home, ".claude");
  const projectsDir = path.join(claudeDir, "projects");
  const historyFile = path.join(claudeDir, "history.jsonl");
  const historyBuf = existsSync(historyFile) ? readFileSync(historyFile) : null;
  // Prompt history can identify projects whose sessions were cleaned up but memory stayed.
  const known = new Map<string, string>();
  for (const { project } of projectPrompts(historyBuf)) known.set(claudeProjectDir(project), project);
  const projects: ClaudeProjectHistory[] = [];
  const unknown: string[] = [];
  let chars = 0;

  if (existsSync(projectsDir)) {
    for (const dirName of readdirSync(projectsDir).sort()) {
      const dir = path.join(projectsDir, dirName);
      if (!statSync(dir).isDirectory()) continue;
      const files: BundledFile[] = [];
      let projectPath: string | null = known.get(dirName) ?? null;
      for (const { rel, full } of walk(dir)) {
        const buf = readFileSync(full);
        if (!projectPath && rel.endsWith(".jsonl")) projectPath = projectPathFrom(buf, dirName);
        const f = bundleFileGz(rel, buf);
        chars += f.base64.length;
        files.push(f);
      }
      if (!files.length) continue;
      if (projectPath) projects.push({ path: projectPath, files });
      else unknown.push(dirName);
      if (chars > MAX_HISTORY_CHARS) return { history: null, unknown, tooBig: true };
    }
  }
  const history = historyBuf ? bundleFileGz("history.jsonl", historyBuf) : undefined;
  if (!projects.length && !history) return { history: null, unknown };
  return { history: { home: platform.home, projects, history }, unknown };
}

// ── Restoring ────────────────────────────────────────────────

const isWindowsPath = (p: string) => /^[A-Za-z]:[\\/]/.test(p) || p.startsWith("\\\\");
const sepOf = (p: string) => (isWindowsPath(p) ? "\\" : "/");
/** Windows paths compare without case. */
const samePrefix = (p: string, prefix: string) => {
  const [a, b] = isWindowsPath(prefix) ? [p.toLowerCase(), prefix.toLowerCase()] : [p, prefix];
  const sep = sepOf(prefix);
  return a === b || a.startsWith(b.endsWith(sep) ? b : b + sep);
};

/** `prefix` + the rest of `p` after `oldPrefix`, in the new path's separators. */
function swapPrefix(p: string, oldPrefix: string, newPrefix: string): string {
  const rest = p.slice(oldPrefix.length).split(/[\\/]/).filter(Boolean);
  const sep = sepOf(newPrefix);
  return rest.length ? newPrefix.replace(/[\\/]+$/, "") + sep + rest.join(sep) : newPrefix;
}

export interface PathMapper {
  /** Where an old project path is on this machine, or null if there's no telling. */
  map(oldPath: string): string | null;
}

/**
 * Old paths → this machine: your --map-path pairs first (longest wins), then the old home folder
 * becomes this one (C:\Users\me\code\api → /Users/me/code/api). Same OS, outside home: unchanged.
 */
export function pathMapper(h: Pick<ClaudeHistoryBackup, "home">, platform: Pick<PlatformInfo, "home" | "os">, pairs: [string, string][] = []): PathMapper {
  const rules: [string, string][] = [...pairs].sort((a, b) => b[0].length - a[0].length);
  rules.push([h.home, platform.home]);
  return {
    map(oldPath) {
      for (const [from, to] of rules) if (samePrefix(oldPath, from)) return swapPrefix(oldPath, from, to);
      // Outside your home folder (D:\work, /srv/app): only meaningful on the same kind of OS.
      return isWindowsPath(oldPath) === (platform.os === "windows") ? oldPath : null;
    },
  };
}

/** Rewrite one JSON-lines file: `key` values under an old path move to the new one. Other lines are kept byte for byte. */
export function rewritePaths(buf: Buffer, key: "cwd" | "project", mapper: PathMapper): Buffer {
  const needle = `"${key}"`;
  let changed = false;
  const lines = buf.toString("utf8").split("\n").map((line) => {
    if (!line.includes(needle)) return line;
    try {
      const o = JSON.parse(line) as Record<string, unknown>;
      const v = o[key];
      if (typeof v !== "string") return line;
      const mapped = mapper.map(v);
      if (!mapped || mapped === v) return line;
      o[key] = mapped;
      changed = true;
      return JSON.stringify(o);
    } catch {
      return line;
    }
  });
  return changed ? Buffer.from(lines.join("\n"), "utf8") : buf;
}

/** Your prompt history: the backup's prompts added to this machine's, oldest first, without duplicates. */
export function mergePromptHistory(existing: Buffer | null, incoming: Buffer): Buffer {
  const seen = new Set<string>();
  const entries: { line: string; t: number }[] = [];
  for (const buf of [existing, incoming]) {
    for (const line of buf?.toString("utf8").split("\n") ?? []) {
      if (!line.trim() || seen.has(line)) continue;
      seen.add(line);
      let t = 0;
      try { t = Number((JSON.parse(line) as { timestamp?: unknown }).timestamp) || 0; } catch { /* keep, unsorted */ }
      entries.push({ line, t });
    }
  }
  entries.sort((a, b) => a.t - b.t); // stable: lines with no timestamp keep their order
  return Buffer.from(entries.map((e) => e.line).join("\n") + "\n", "utf8");
}
