import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createBackup } from "../src/migrate/export.js";
import { restoreBackup } from "../src/migrate/restore.js";
import { packBackup, unpackBackup } from "../src/migrate/archive.js";
import { bundleFileGz, unbundle } from "../src/migrate/bundle.js";
import { claudeProjectDir, mergePromptHistory, pathMapper, rewritePaths } from "../src/migrate/claude-history.js";
import { silentLogger } from "../src/utils/logger.js";
import { engineCtx, fakeRunner, tempPlatform } from "./helpers.js";

function put(file: string, content: string) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}

const line = (o: object) => JSON.stringify(o);
const allChecked = async (_q: string, ch: { value: string; checked?: boolean }[]) => ch.filter((c) => c.checked).map((c) => c.value);

/** A Windows machine with one project's sessions, a subagent transcript, memory and prompt history. */
function windowsWithHistory() {
  const win = { ...tempPlatform("windows"), home: "C:\\Users\\me" };
  // The fake Windows home has a Windows-style path, but its files live in a real temp folder.
  const real = tempPlatform("windows").home;
  const project = "C:\\Users\\me\\Documents\\My projects\\api";
  const dir = path.join(real, ".claude", "projects", claudeProjectDir(project));
  put(path.join(dir, "s1.jsonl"), [
    line({ type: "mode", sessionId: "s1" }),
    line({ type: "user", cwd: project, sessionId: "s1", message: { content: "fix the login bug" } }),
    line({ type: "assistant", cwd: project, sessionId: "s1", message: { content: "done" } }),
  ].join("\n") + "\n");
  put(path.join(dir, "s1", "subagents", "agent-1.jsonl"), line({ type: "user", cwd: project, message: "search" }) + "\n");
  put(path.join(dir, "memory", "MEMORY.md"), "- [Never commit](never-commit.md)\n");
  put(path.join(real, ".claude", "history.jsonl"), line({ display: "fix the login bug", timestamp: 2, project }) + "\n");
  return { win: { ...win, home: real }, oldHome: "C:\\Users\\me", project };
}

test("Claude Code's folder name for a short project path replaces punctuation", () => {
  assert.equal(claudeProjectDir("C:\\Users\\IkramAwol\\Documents\\Personal projects\\Devkit"), "C--Users-IkramAwol-Documents-Personal-projects-Devkit");
  assert.equal(claudeProjectDir("/Users/me/code/api"), "-Users-me-code-api");
});

test("Claude Code hashes the original path only after 200 UTF-16 code units", () => {
  const prefix = "/" + "a".repeat(199);
  const folder = "-" + "a".repeat(199);
  assert.equal(claudeProjectDir(prefix.slice(0, 199)), folder.slice(0, 199));
  assert.equal(claudeProjectDir(prefix), folder);
  // Fixed expected values from the Claude Code 2.1.323 naming algorithm.
  assert.equal(claudeProjectDir(prefix + "x"), folder + "-b6ymuy");
  assert.equal(claudeProjectDir(prefix + "y"), folder + "-b6ymux");
  assert.equal(claudeProjectDir(prefix + "🔥"), folder + "-86si62");
});

test("long-path sessions are discovered by cwd and filed using the destination hash", async () => {
  const source = tempPlatform("linux");
  const dest = tempPlatform("macos");
  const prefix = "/" + "a".repeat(199);
  const folder = "-" + "a".repeat(199);
  put(path.join(source.home, ".claude", "projects", folder + "-b6ymuy", "s.jsonl"), line({ cwd: prefix + "x" }));
  const { runner } = fakeRunner({ installed: new Set() });
  const backup = createBackup({ runner, platform: source, log: silentLogger, exists: () => false, claudeHistory: true });
  assert.equal(backup.claudeHistory!.projects[0].path, prefix + "x");
  await restoreBackup(backup, {
    ...engineCtx(runner, dest), sections: ["claude-history"], select: allChecked,
    mapPaths: [[prefix + "x", prefix + "y"]],
  });
  const file = path.join(dest.home, ".claude", "projects", folder + "-b6ymux", "s.jsonl");
  assert.equal(JSON.parse(readFileSync(file, "utf8")).cwd, prefix + "y");
});

test("paths: old home → new home, --map-path wins, other folders only on the same kind of OS", () => {
  const mac = { home: "/Users/me", os: "macos" as const };
  const m = pathMapper({ home: "C:\\Users\\me" }, mac, [["D:\\work", "/Users/me/work"]]);
  assert.equal(m.map("C:\\Users\\me\\Documents\\My projects\\api"), "/Users/me/Documents/My projects/api");
  assert.equal(m.map("c:\\users\\ME\\code"), "/Users/me/code", "Windows paths ignore case");
  assert.equal(m.map("D:\\work\\shop"), "/Users/me/work/shop");
  assert.equal(m.map("E:\\other"), null, "no telling where a Windows-only folder went");
  assert.equal(m.map("C:\\Users\\meg\\x"), null, "a different user's folder isn't under your home");

  const linux = pathMapper({ home: "/home/me" }, mac);
  assert.equal(linux.map("/home/me/api"), "/Users/me/api");
  assert.equal(linux.map("/srv/app"), "/srv/app", "same kind of OS: left as it is");
});

test("only `cwd`/`project` values change; other lines stay byte for byte", () => {
  const m = pathMapper({ home: "/home/me" }, { home: "/Users/me", os: "macos" });
  const before = `{"type":"mode"}\n{"type":"user","cwd":"/home/me/api","text":"see /home/me/api"}\nnot json "cwd"\n`;
  const after = rewritePaths(Buffer.from(before), "cwd", m).toString();
  const lines = after.split("\n");
  assert.equal(lines[0], `{"type":"mode"}`);
  assert.equal(JSON.parse(lines[1]).cwd, "/Users/me/api");
  assert.equal(JSON.parse(lines[1]).text, "see /home/me/api", "what was said in the chat isn't changed");
  assert.equal(lines[2], `not json "cwd"`);
});

test("prompt history: merged, oldest first, no duplicates when restoring twice", () => {
  const a = line({ display: "a", timestamp: 1 });
  const b = line({ display: "b", timestamp: 2 });
  const c = line({ display: "c", timestamp: 3 });
  const once = mergePromptHistory(Buffer.from(`${c}\n`), Buffer.from(`${a}\n${b}\n`));
  assert.equal(once.toString(), `${a}\n${b}\n${c}\n`);
  assert.equal(mergePromptHistory(once, Buffer.from(`${a}\n${b}\n`)).toString(), once.toString());
});

test("gzipped files: smaller, restored exactly, damage still caught", () => {
  const big = Buffer.from(line({ type: "user", cwd: "/x", message: "hello ".repeat(5000) }).repeat(20));
  const f = bundleFileGz("s.jsonl", big);
  assert.ok(f.base64.length < big.length / 10);
  assert.deepEqual(unbundle(f), big);
  assert.throws(() => unbundle({ ...f, sha256: "0".repeat(64) }), /damaged/);
  assert.throws(() => unbundle({ ...f, base64: "AAAA" }), /damaged/);
});

test("snapshots and sync don't carry chat history; migrate export does when asked", () => {
  const { win } = windowsWithHistory();
  const { runner } = fakeRunner({ installed: new Set() });
  assert.equal(createBackup({ runner, platform: win, log: silentLogger, exists: () => false }).claudeHistory, undefined);
  const b = createBackup({ runner, platform: win, log: silentLogger, exists: () => false, claudeHistory: true });
  assert.equal(b.claudeHistory!.projects.length, 1);
  assert.deepEqual(b.claudeHistory!.projects[0].files.map((f) => f.path).sort(), ["memory/MEMORY.md", "s1.jsonl", "s1/subagents/agent-1.jsonl"]);
});

test("Windows → Mac: sessions, subagents and memory land under the project's new folder, paths updated", async () => {
  const { win, oldHome, project } = windowsWithHistory();
  const { runner } = fakeRunner({ installed: new Set() });
  const backup = createBackup({ runner, platform: win, log: silentLogger, exists: () => false, claudeHistory: true });
  backup.claudeHistory!.home = oldHome; // what a real Windows machine would have recorded
  // Through a real encrypted file, as `migrate export` → `migrate restore` would.
  const restored = await unpackBackup(packBackup(backup, "correct horse"), async () => "correct horse");

  const mac = tempPlatform("macos");
  const newProject = path.join(mac.home, "Documents", "My projects", "api");
  const dir = path.join(mac.home, ".claude", "projects", claudeProjectDir(newProject));
  // A session that's already here is never overwritten.
  put(path.join(dir, "memory", "MEMORY.md"), "my Mac memory\n");

  const ctx = { ...engineCtx(fakeRunner({ installed: new Set() }).runner, mac), select: allChecked, sections: ["claude-history" as const] };
  const report = await restoreBackup(restored, ctx);

  const session = readFileSync(path.join(dir, "s1.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(session[1].cwd, newProject);
  assert.equal(session[1].message.content, "fix the login bug");
  assert.equal(JSON.parse(readFileSync(path.join(dir, "s1", "subagents", "agent-1.jsonl"), "utf8")).cwd, newProject);
  assert.equal(readFileSync(path.join(dir, "memory", "MEMORY.md"), "utf8"), "my Mac memory\n", "kept, not replaced");

  const prompts = readFileSync(path.join(mac.home, ".claude", "history.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(prompts.map((p) => p.project), [newProject]);
  assert.ok(report.notes.some((n) => n.includes("isn't on this machine yet")), "the project folder itself isn't there");
  assert.ok(!existsSync(path.join(mac.home, ".claude", "projects", claudeProjectDir(project))), "nothing under the old Windows name");
});

test("restore: unchecked projects are skipped, and --dry-run writes nothing", async () => {
  const { win, oldHome } = windowsWithHistory();
  const { runner } = fakeRunner({ installed: new Set() });
  const backup = createBackup({ runner, platform: win, log: silentLogger, exists: () => false, claudeHistory: true });
  backup.claudeHistory!.home = oldHome;
  const mac = tempPlatform("macos");
  const base = { ...engineCtx(fakeRunner({ installed: new Set() }).runner, mac), sections: ["claude-history" as const] };

  await restoreBackup(backup, { ...base, select: async () => [] });
  assert.ok(!existsSync(path.join(mac.home, ".claude", "projects")));
  assert.ok(!existsSync(path.join(mac.home, ".claude", "history.jsonl")));
  await restoreBackup(backup, { ...base, select: allChecked, dryRun: true });
  assert.ok(!existsSync(path.join(mac.home, ".claude", "projects")));
  assert.ok(!existsSync(path.join(mac.home, ".claude", "history.jsonl")));
});

test("selective restore filters prompts by source project, even with a shared destination", async () => {
  const { win, oldHome, project } = windowsWithHistory();
  const other = oldHome + "\\other";
  const promptsOnly = oldHome + "\\archive";
  put(path.join(win.home, ".claude", "projects", claudeProjectDir(other), "s2.jsonl"), line({ cwd: other }));
  put(path.join(win.home, ".claude", "history.jsonl"), [
    line({ project, display: "selected", timestamp: 2 }),
    line({ project: other, display: "unchecked" }),
    line({ project: promptsOnly, display: "archived", timestamp: 3 }),
    line({ project: "D:\\unmapped", display: "unmapped" }),
    line({ display: "unknown project" }), "broken json",
  ].join("\n"));
  const { runner } = fakeRunner({ installed: new Set() });
  const backup = createBackup({ runner, platform: win, log: silentLogger, exists: () => false, claudeHistory: true });
  backup.claudeHistory!.home = oldHome;
  const mac = tempPlatform("macos");
  const file = path.join(mac.home, ".claude", "history.jsonl");
  const local = line({ project: "/local", display: "existing", timestamp: 1 });
  put(file, local + "\n");
  const ctx = {
    ...engineCtx(runner, mac), sections: ["claude-history" as const],
    mapPaths: [[project, "/shared"], [other, "/shared"], [promptsOnly, "/archive"]] as [string, string][],
  };
  await restoreBackup(backup, { ...ctx, select: async () => [project] });
  const selected = line({ project: "/shared", display: "selected", timestamp: 2 });
  assert.equal(readFileSync(file, "utf8"), `${local}\n${selected}\n`);
  assert.ok(!existsSync(path.join(mac.home, ".claude", "projects", "-shared", "s2.jsonl")));

  await restoreBackup(backup, { ...ctx, select: async (_q, choices) => {
    assert.ok(choices.some((c) => c.value === promptsOnly && c.name.includes("prompts only")));
    assert.ok(!choices.some((c) => c.value === "D:\\unmapped"));
    return [promptsOnly];
  } });
  const archived = line({ project: "/archive", display: "archived", timestamp: 3 });
  assert.equal(readFileSync(file, "utf8"), `${local}\n${selected}\n${archived}\n`);
});
