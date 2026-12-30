import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createBackup } from "../src/migrate/export.js";
import { restoreBackup, validateBackup, SECTIONS } from "../src/migrate/restore.js";
import { REDACTED, foreignPaths, redactJson, redactJsonc, redactShell } from "../src/migrate/bundle.js";
import { editorUserDir } from "../src/core/platform.js";
import { silentLogger } from "../src/utils/logger.js";
import { runRestore } from "../src/commands/migrate.js";
import { engineCtx, fail, fakeRunner, ok, tempPlatform } from "./helpers.js";

function put(file: string, content: string) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}

/** An "old Windows PC" with VS Code, Git and Claude Code configured. */
function oldMachine() {
  const platform = tempPlatform("windows");
  const vs = editorUserDir(platform, "Code");
  put(path.join(vs, "settings.json"), `{\n  // my settings\n  "editor.fontSize": 15,\n  "github.token": "ghp_supersecretvalue",\n}`);
  put(path.join(vs, "snippets", "ts.json"), `{"log": {"prefix": "cl"}}`);
  put(path.join(platform.home, ".claude", "settings.json"), JSON.stringify({ model: "opus", env: { ANTHROPIC_API_KEY: "sk-ant-123", DEBUG: "1" } }));
  put(path.join(platform.home, ".claude", "commands", "review.md"), "Review this code");
  put(path.join(platform.home, ".claude", ".credentials.json"), "SHOULD NEVER LEAVE");
  put(path.join(platform.home, ".claude.json"), JSON.stringify({
    oauthAccount: { email: "x" },
    mcpServers: { files: { command: "npx", args: ["-y", "server-files"] }, gh: { command: "gh-mcp", env: { GITHUB_TOKEN: "ghp_x" } } },
  }));
  put(path.join(platform.home, ".gitignore_global"), "node_modules\n.env\n");
  put(path.join(platform.home, ".ssh", "id_ed25519"), "PRIVATE KEY");

  const { runner } = fakeRunner({
    installed: new Set(["git", "code", "node", "npm", "claude"]),
    responses: {
      "code --list-extensions": ok("esbenp.prettier-vscode\ndbaeumer.vscode-eslint"),
      "git config --global --list": ok(
        `user.name=Ikram\nuser.email=ikram@example.com\ncredential.helper=manager\ncore.excludesfile=${path.join(platform.home, ".gitignore_global")}\ncore.editor=C:\\\\Tools\\\\vim.exe`,
      ),
      "npm ls -g": ok(JSON.stringify({ dependencies: { npm: {}, typescript: {}, prettier: {} } })),
    },
  });
  return { platform, runner };
}

test("export: captures setup, removes secrets, never takes keys or logins", () => {
  const { platform, runner } = oldMachine();
  const b = createBackup({ runner, platform, log: silentLogger });

  assert.deepEqual(b.editors[0].extensions, ["esbenp.prettier-vscode", "dbaeumer.vscode-eslint"]);
  const settings = Buffer.from(b.editors[0].files.find((f) => f.path === "settings.json")!.base64, "base64").toString();
  assert.ok(settings.includes("// my settings") && settings.includes(REDACTED) && !settings.includes("ghp_"));

  const all = JSON.stringify(b);
  for (const secret of ["sk-ant-123", "SHOULD NEVER LEAVE", "PRIVATE KEY", "oauthAccount"]) assert.ok(!all.includes(secret), secret);

  assert.ok(b.claude.files.some((f) => f.path === "commands/review.md"));
  assert.ok(!b.git.config.some(([k]) => k.startsWith("credential.")));
  assert.ok(b.git.excludesFile);
  assert.deepEqual(b.npmGlobals, ["typescript"]); // prettier is a catalog tool, npm is built in
  assert.ok(b.tools.includes("git") && b.tools.includes("claude"));
});

test("restore Windows → Linux: writes files to Linux paths and backs up what it replaces", async () => {
  const { platform: oldP, runner: oldR } = oldMachine();
  const backup = validateBackup(JSON.parse(JSON.stringify(createBackup({ runner: oldR, platform: oldP, log: silentLogger }))));

  const target = tempPlatform("linux");
  const vs = editorUserDir(target, "Code");
  put(path.join(vs, "settings.json"), "{}"); // existing file on the new machine
  const { runner, calls } = fakeRunner({ installed: new Set(["git", "code", "npm", "claude"]) });
  const ctx = { ...engineCtx(runner, target), select: async (_m: string, ch: { value: string; checked?: boolean }[]) => ch.filter((c) => c.checked).map((c) => c.value), sections: [...SECTIONS].filter((s) => s !== "tools") };

  // Dry run changes nothing.
  await restoreBackup(backup, { ...ctx, dryRun: true });
  assert.equal(readFileSync(path.join(vs, "settings.json"), "utf8"), "{}");
  assert.ok(!existsSync(path.join(target.home, ".claude")));

  const report = await restoreBackup(backup, ctx);
  assert.ok(readFileSync(path.join(vs, "settings.json"), "utf8").includes("editor.fontSize"));
  assert.ok(readdirSync(vs).some((f) => f.startsWith("settings.json.dkit-backup-")), "old settings kept");
  assert.ok(existsSync(path.join(vs, "snippets", "ts.json")));
  assert.ok(existsSync(path.join(target.home, ".claude", "commands", "review.md")));
  assert.ok(calls.includes("code --install-extension esbenp.prettier-vscode --force"));
  assert.ok(calls.some((c) => c.startsWith("git config --global user.name Ikram")));
  assert.ok(!calls.some((c) => c.includes("core.editor")), "Windows-only editor path is not applied on Linux");
  assert.ok(report.notes.some((n) => n.includes("core.editor")));
  assert.ok(calls.some((c) => c.startsWith("claude mcp add-json files")));
  assert.ok(!calls.some((c) => c.startsWith("claude mcp add-json gh")), "server with a removed secret needs manual setup");
  assert.ok(calls.includes("npm install -g typescript"));
});

test("a damaged backup is refused", async () => {
  const { platform, runner } = oldMachine();
  const b = createBackup({ runner, platform, log: silentLogger });
  b.claude.files[0].base64 = Buffer.from("tampered").toString("base64");
  const target = tempPlatform("windows");
  const ctx = { ...engineCtx(fakeRunner({ installed: new Set() }).runner, target), select: async () => [], sections: ["claude" as const] };
  await assert.rejects(restoreBackup(b, ctx), /Checksum mismatch/);
});

test("export skips synced skills, trash and dkit's own backup copies", () => {
  const { platform, runner } = oldMachine();
  const skills = path.join(platform.home, ".claude", "skills");
  put(path.join(skills, "my-skill", "SKILL.md"), "mine");
  put(path.join(skills, "synced", "abc_123", "big-skill", "SKILL.md"), "synced from account");
  put(path.join(skills, "synced", ".bucket-abc_123"), "marker");
  put(path.join(skills, ".trash", "1793-xyz", "SKILL.md"), "deleted");
  put(path.join(platform.home, ".claude", "commands", "review.md.dkit-backup-2026-11-17T13-47-49"), "old copy");

  const paths = createBackup({ runner, platform, log: silentLogger }).claude.files.map((f) => f.path);
  assert.ok(paths.includes("skills/my-skill/SKILL.md"), "the user's own skill is kept");
  assert.ok(paths.includes("commands/review.md"));
  for (const p of paths) assert.ok(!/synced|\.trash|dkit-backup/.test(p), `should not export ${p}`);
});

test("restoring onto the same machine changes nothing", async () => {
  const { platform, runner } = oldMachine();
  // A settings file with no secrets, formatted the way Claude Code writes it (trailing newline, own spacing).
  const claudeSettings = path.join(platform.home, ".claude", "settings.json");
  const original = `{\n    "model": "opus",\n    "autoUpdatesChannel": "latest"\n}\n`;
  put(claudeSettings, original);

  const backup = validateBackup(JSON.parse(JSON.stringify(createBackup({ runner, platform, log: silentLogger }))));
  const ctx = { ...engineCtx(runner, platform), select: async () => [], sections: ["claude" as const] };
  const report = await restoreBackup(backup, { ...ctx, dryRun: true });

  assert.ok(!report.written.includes(claudeSettings), "unchanged settings.json is not rewritten");
  assert.deepEqual(report.backedUp, []);
  assert.equal(readFileSync(claudeSettings, "utf8"), original);
});

test("redaction helpers", () => {
  const r = redactJson({ a: { apiKey: "x", name: "ok" }, headers: { Authorization: "Bearer y" } });
  assert.deepEqual(r.value, { a: { apiKey: REDACTED, name: "ok" }, headers: { Authorization: REDACTED } });
  assert.match(redactJsonc(`"openai.apiKey": "sk-abcdef"`).text, /REDACTED/);
  assert.deepEqual(foreignPaths("path C:\\Users\\me\\x", "linux"), ["C:\\Users\\me\\x"]);
  assert.deepEqual(foreignPaths("path C:\\Users\\me\\x", "windows"), []);
});

test("shell profiles: secret values are removed, everything else is kept", () => {
  const ps = [
    `$env:OPENAI_API_KEY = "sk-proj-abcdefghijklmnop1234"`,
    `$env:GITHUB_TOKEN='ghp_abcdefghijklmnopqrstuvwxyz12'`,
    `[Environment]::SetEnvironmentVariable("ANTHROPIC_API_KEY", "sk-ant-zzzzzzzzzzzzzzzzzzzz", "User")`,
    `$env:EDITOR = "code"`,                         // not secret
    `$token = Get-Secret -Name gh`,                 // a command, not a literal
    `$env:API_KEY = $env:OTHER_KEY`,                // a reference, not a literal
    `Set-Alias g git`,
    `function gh-api { curl -H "Authorization: Bearer ghp_zyxwvutsrqponmlkjihgfedcba98" $args }`,
  ].join("\n");
  const { text, redacted } = redactShell(ps);
  for (const secret of ["sk-proj-", "ghp_", "sk-ant-"]) assert.ok(!text.includes(secret), secret);
  assert.ok(text.includes(`$env:OPENAI_API_KEY = "${REDACTED}"`), "keeps the line so it's easy to fill in");
  assert.ok(text.includes(`$env:GITHUB_TOKEN='${REDACTED}'`));
  assert.ok(text.includes(`SetEnvironmentVariable("ANTHROPIC_API_KEY", "${REDACTED}", "User")`));
  for (const kept of [`$env:EDITOR = "code"`, "$token = Get-Secret -Name gh", "$env:API_KEY = $env:OTHER_KEY", "Set-Alias g git"])
    assert.ok(text.includes(kept), kept);
  assert.deepEqual(redacted.sort(), ["ANTHROPIC_API_KEY", "GITHUB_TOKEN", "OPENAI_API_KEY", "token"]);

  const sh = `export AWS_SECRET_ACCESS_KEY=abc123def456\nDB_PASSWORD="hunter22"\nexport PATH="$HOME/bin:$PATH"\nalias ll='ls -la'\n`;
  const b = redactShell(sh);
  assert.ok(!b.text.includes("abc123def456") && !b.text.includes("hunter22"));
  assert.ok(b.text.includes(`export PATH="$HOME/bin:$PATH"`) && b.text.includes("alias ll='ls -la'"));
  assert.deepEqual(redactShell(b.text).redacted, [], "running it twice changes nothing");
});

test("export redacts the PowerShell profile and restore says what to fill in", async () => {
  const { platform, runner } = oldMachine();
  const profile = path.join(platform.home, "Documents", "PowerShell", "Microsoft.PowerShell_profile.ps1");
  put(profile, `$env:OPENAI_API_KEY = "sk-proj-abcdefghijklmnop1234"\nSet-Alias g git\n`);

  const backup = validateBackup(JSON.parse(JSON.stringify(createBackup({ runner, platform, log: silentLogger }))));
  assert.ok(!JSON.stringify(backup).includes("sk-proj-") && !Buffer.from(backup.shell[0].file.base64, "base64").toString().includes("sk-proj-"));
  assert.ok(backup.notes.some((n) => n.includes("OPENAI_API_KEY")));

  const target = tempPlatform("windows");
  const ctx = { ...engineCtx(fakeRunner({ installed: new Set() }).runner, target), select: async () => [], sections: ["shell" as const] };
  const report = await restoreBackup(backup, ctx);
  assert.ok(report.notes.some((n) => n.includes("fill them in")));
});

test("restore: Git settings that run programs are offered separately, unchecked, and skipped by default", async () => {
  const { platform: oldP, runner: oldR } = oldMachine();
  const backup = validateBackup(JSON.parse(JSON.stringify(createBackup({ runner: oldR, platform: oldP, log: silentLogger }))));
  backup.git.config.push(["core.hooksPath", "~/.githooks"], ["alias.nuke", "!rm -rf ."], ["alias.co", "checkout"], ["pull.rebase", "true"]);

  const prompts: { message: string; choices: { value: string; checked?: boolean }[] }[] = [];
  // Like --yes or a run without a terminal: only what's pre-checked.
  const select = async (message: string, choices: { value: string; checked?: boolean }[]) => {
    prompts.push({ message, choices });
    return choices.filter((c) => c.checked).map((c) => c.value);
  };
  const { runner, calls } = fakeRunner({ installed: new Set(["git"]) });
  const report = await restoreBackup(backup, { ...engineCtx(runner, tempPlatform("windows")), select, sections: ["git"] });

  const gitPrompt = prompts.find((p) => p.choices.some((c) => c.value === "core.hooksPath"));
  assert.ok(gitPrompt, "executable Git settings get their own question");
  assert.ok(gitPrompt.choices.every((c) => !c.checked), "none are pre-selected");
  assert.deepEqual(gitPrompt.choices.map((c) => c.value).sort(), ["alias.nuke", "core.hooksPath", "core.editor"].sort());
  for (const key of ["core.hooksPath", "alias.nuke", "core.editor"]) assert.ok(!calls.some((c) => c.includes(key)), `${key} not set`);
  for (const key of ["user.name", "alias.co", "pull.rebase"]) assert.ok(calls.some((c) => c.includes(key)), `${key} set`);
  assert.ok(report.notes.some((n) => n.includes("core.hooksPath")), "skipped settings are listed for the user");
});

test("restore: Git settings that run programs are applied when explicitly picked", async () => {
  const { platform: oldP, runner: oldR } = oldMachine();
  const backup = validateBackup(JSON.parse(JSON.stringify(createBackup({ runner: oldR, platform: oldP, log: silentLogger }))));
  backup.git.config.push(["core.hooksPath", "~/.githooks"]);
  const { runner, calls } = fakeRunner({ installed: new Set(["git"]) });
  const select = async (_m: string, ch: { value: string }[]) => ch.filter((c) => c.value === "core.hooksPath").map((c) => c.value);
  await restoreBackup(backup, { ...engineCtx(runner, tempPlatform("windows")), select, sections: ["git"] });
  assert.ok(calls.includes("git config --global core.hooksPath ~/.githooks"));
});

test("restore picker: the shell profile runs code, so it's shown but not pre-selected", async () => {
  const { platform, runner } = oldMachine();
  put(path.join(platform.home, "Documents", "PowerShell", "Microsoft.PowerShell_profile.ps1"), "Set-Alias g git\n");
  const backup = validateBackup(JSON.parse(JSON.stringify(createBackup({ runner, platform, log: silentLogger }))));

  let picker: { value: string; name: string; checked?: boolean }[] = [];
  const select = async (_m: string, ch: { value: string; name: string; checked?: boolean }[]) => { picker = ch; return []; };
  await runRestore(backup, { ...engineCtx(runner, tempPlatform("windows")), select });
  const shell = picker.find((c) => c.value === "shell");
  assert.ok(shell, "shell profile is offered");
  assert.equal(shell.checked, false);
  assert.match(shell.name, /runs/i, "label says it runs code");
});

/** A backup whose old machine had Node `version` (undefined = a backup from before versions were recorded). */
function backupWithNode(version?: string) {
  const { platform, runner } = oldMachine();
  const b = validateBackup(JSON.parse(JSON.stringify(createBackup({ runner, platform, log: silentLogger }))));
  if (version === undefined) delete b.manifest;
  else b.manifest!.tools = b.manifest!.tools.map((t) => (t.id === "node" ? { id: "node", version } : t));
  return b;
}
async function restoreToolsOnto(b: ReturnType<typeof backupWithNode>, nodeHere: string | null) {
  const installed = new Set(nodeHere ? ["node", "npm"] : []);
  const { runner } = fakeRunner({ installed, responses: nodeHere ? { "node --version": ok(`v${nodeHere}`) } : {} });
  const choose = async () => "keep";
  return restoreBackup(b, { ...engineCtx(runner, tempPlatform("macos")), select: async () => [], choose, sections: ["tools"], dryRun: true });
}

/** Restore onto a Mac with Node 24 and fnm, answering the Node question with `pick` (and, after that, `then`). */
async function restoreNodeWithFnm(opts: { pick?: string; then?: string; confirm?: boolean; responses?: Record<string, ReturnType<typeof ok>>; sections?: ("tools" | "npm")[] } = {}) {
  const { runner, calls } = fakeRunner({
    installed: new Set(["node", "npm", "fnm"]),
    responses: { "node --version": ok("v24.1.0"), "fnm --version": ok("fnm 1.38.1"), ...opts.responses },
  });
  const asked: { message: string; choices: { value: string; name: string }[] }[] = [];
  const answers = [opts.pick, opts.then];
  const choose = async (message: string, choices: { value: string; name: string }[]) => {
    asked.push({ message, choices });
    return answers.shift() ?? choices[0].value;
  };
  const ctx = { ...engineCtx(runner, tempPlatform("macos"), { confirm: async () => opts.confirm ?? true }), select: async () => [], choose, sections: opts.sections ?? ["tools" as const] };
  const report = await restoreBackup(backupWithNode("22.14.0"), ctx);
  return { calls, asked, report };
}

test("node versions: same major is recommended, installed with fnm, and made the default after asking", async () => {
  const { calls, asked } = await restoreNodeWithFnm();
  const q = asked.find((a) => a.choices.some((c) => c.value === "major"));
  assert.ok(q, "the user is asked which Node to use");
  assert.deepEqual(q.choices.map((c) => c.value), ["major", "exact", "keep"], "same major first (recommended)");
  assert.ok(calls.includes("fnm install 22"), "newest 22.x");
  assert.ok(calls.includes("fnm default 22"));
});
const nodeNote = (r: { notes: string[] }) => r.notes.find((n) => n.startsWith("Node.js"));

test("node versions: a different major here is flagged with both versions", async () => {
  const note = nodeNote(await restoreToolsOnto(backupWithNode("22.14.0"), "24.1.0"));
  assert.ok(note, "a Node.js note is shown");
  assert.match(note, /22\.14\.0/);
  assert.match(note, /24\.1\.0/);
});

test("node versions: the same major here needs no warning", async () => {
  assert.equal(nodeNote(await restoreToolsOnto(backupWithNode("22.14.0"), "22.20.0")), undefined);
});

test("node versions: an older backup without versions doesn't guess", async () => {
  assert.equal(nodeNote(await restoreToolsOnto(backupWithNode(undefined), "24.1.0")), undefined);
});

test("node versions: no Node here says the installer's default may not be the old version", async () => {
  const note = nodeNote(await restoreToolsOnto(backupWithNode("22.14.0"), null));
  assert.ok(note);
  assert.match(note, /22\.14\.0/);
  assert.match(note, /default/);
});

test("node versions: exact installs the recorded release", async () => {
  const { calls } = await restoreNodeWithFnm({ pick: "exact" });
  assert.ok(calls.includes("fnm install 22.14.0"));
  assert.ok(calls.includes("fnm default 22.14.0"));
});

test("node versions: an unavailable exact release offers the same major instead", async () => {
  const { calls, asked, report } = await restoreNodeWithFnm({ pick: "exact", then: "major", responses: { "fnm install 22.14.0": fail("not found") } });
  assert.equal(asked.length, 2, "asked again with an alternative");
  assert.ok(calls.includes("fnm install 22"));
  assert.ok(calls.includes("fnm default 22"));
  assert.ok(report.notes.some((n) => n.includes("22.14.0") && n.includes("isn't available")));
});

test("node versions: saying no keeps the current default", async () => {
  const { calls, report } = await restoreNodeWithFnm({ confirm: false });
  assert.ok(calls.includes("fnm install 22"));
  assert.ok(!calls.some((c) => c.startsWith("fnm default")), "default unchanged");
  assert.ok(report.notes.some((n) => n.includes("fnm use 22")));
});

test("node versions: keep changes nothing", async () => {
  const { calls } = await restoreNodeWithFnm({ pick: "keep" });
  assert.ok(!calls.some((c) => c.startsWith("fnm ")));
});

test("node versions: global npm packages go under the Node fnm installed", async () => {
  const { calls } = await restoreNodeWithFnm({ sections: ["tools", "npm"] });
  assert.ok(calls.includes("fnm exec --using=22 npm install -g typescript"), calls.filter((c) => c.includes("npm")).join("\n"));
});

test("node versions: fnm is installed first when it's missing", async () => {
  const { runner, calls } = fakeRunner({ installed: new Set(["node", "npm", "brew"]), responses: { "node --version": ok("v24.1.0") } });
  const ctx = { ...engineCtx(runner, tempPlatform("macos")), select: async () => [], sections: ["tools" as const] };
  await restoreBackup(backupWithNode("22.14.0"), ctx);
  assert.ok(calls.includes("brew install fnm"), calls.join("\n"));
  assert.ok(calls.includes("fnm install 22"));
});

test("foreignPaths: macOS and Linux paths are foreign to each other, URLs aren't paths", () => {
  assert.deepEqual(foreignPaths('eval "$(/opt/homebrew/bin/brew shellenv)"', "linux"), ["/opt/homebrew/bin/brew"]);
  assert.deepEqual(foreignPaths("export PATH=/Users/me/bin:$PATH", "linux"), ["/Users/me/bin"]);
  assert.deepEqual(foreignPaths("cd /home/me/code", "macos"), ["/home/me/code"]);
  assert.deepEqual(foreignPaths("see https://example.com/home/page", "macos"), []);
  assert.deepEqual(foreignPaths("cd /home/me/code", "linux"), []);
});
