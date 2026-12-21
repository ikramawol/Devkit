import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { CATALOG, getItem, methodFor, notesFor } from "../src/core/catalog.js";
import { editorUserDir, parseOsRelease } from "../src/core/platform.js";
import { describeMethod, runMethod, setIsRoot } from "../src/adapters/methods.js";
import { buildPlan } from "../src/core/engine.js";
import { checkUpdates, describeStep, parsePacmanUpgradable, planMaintenance, planSystemUpdate } from "../src/maintain/maintain.js";
import { detectItem } from "../src/core/detect.js";
import { createBackup } from "../src/migrate/export.js";
import { restoreBackup } from "../src/migrate/restore.js";
import { silentLogger } from "../src/utils/logger.js";
import { schedule } from "../src/snapshot/schedule.js";
import { engineCtx, fail, fakeRunner, ok, tempPlatform } from "./helpers.js";

const arch = () => ({ ...tempPlatform("linux"), distro: "arch" as const });

function put(file: string, content: string) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}

// ── Which distro ────────────────────────────────────────────

test("os-release: Arch and Debian families, by ID or ID_LIKE; anything else is unknown", () => {
  assert.equal(parseOsRelease('NAME="Arch Linux"\nID=arch\n'), "arch");
  assert.equal(parseOsRelease('ID=endeavouros\nID_LIKE=arch\n'), "arch");
  assert.equal(parseOsRelease('ID=manjaro\nID_LIKE="arch"\n'), "arch");
  assert.equal(parseOsRelease("ID=ubuntu\nID_LIKE=debian\n"), "debian");
  assert.equal(parseOsRelease('ID=linuxmint\nID_LIKE="ubuntu debian"\n'), "debian");
  assert.equal(parseOsRelease("ID=debian\n"), "debian");
  assert.equal(parseOsRelease('ID=fedora\nID_LIKE="rhel centos"\n'), undefined);
  assert.equal(parseOsRelease(""), undefined);
});

// ── Installers ──────────────────────────────────────────────

test("every apt tool has an Arch way too, so nothing silently falls back to apt-get on Arch", () => {
  for (const item of CATALOG.filter((i) => i.install.linux?.type === "apt"))
    assert.ok(item.archInstall, `${item.id} has no archInstall`);
  for (const item of CATALOG.filter((i) => i.kind === "machine"))
    assert.notEqual(methodFor(item, arch())?.type, "apt", `${item.id} would use apt on Arch`);
});

test("methodFor: pacman on Arch, apt on Debian and unknown distros, WSL still wins", () => {
  const gh = getItem("gh")!;
  assert.deepEqual(methodFor(gh, arch()), { type: "pacman", packages: ["github-cli"] });
  assert.equal(methodFor(gh, { ...tempPlatform("linux"), distro: "debian" })?.type, "apt");
  assert.equal(methodFor(gh, tempPlatform("linux"))?.type, "apt");
  assert.equal(methodFor(getItem("docker")!, { ...arch(), wsl: true })?.type, "manual", "Docker Desktop's WSL integration");
  assert.equal(methodFor(getItem("claude")!, arch())?.type, "script", "non-apt Linux installs are shared");
});

test("pacman: --needed and --noconfirm, sudo or root, never a bare -Sy", () => {
  try {
    setIsRoot(() => false);
    let r = fakeRunner({ installed: new Set(["pacman", "sudo"]) });
    assert.equal(runMethod({ type: "pacman", packages: ["github-cli"] }, r.runner).ok, true);
    assert.deepEqual(r.calls, ["sudo pacman -S --needed --noconfirm github-cli"]);

    setIsRoot(() => true);
    r = fakeRunner({ installed: new Set(["pacman"]) });
    runMethod({ type: "pacman", packages: ["go"] }, r.runner);
    assert.deepEqual(r.calls, ["pacman -S --needed --noconfirm go"]);

    setIsRoot(() => false);
    r = fakeRunner({ installed: new Set(["pacman"]) });
    assert.match(runMethod({ type: "pacman", packages: ["go"] }, r.runner).message!, /needs admin rights/);
  } finally {
    setIsRoot(() => process.getuid?.() === 0);
  }
  assert.equal(describeMethod({ type: "pacman", packages: ["go"] }), "sudo pacman -S --needed go");
});

test("install plan on Arch: Redis is Valkey from pacman; AUR tools only with --allow-aur", () => {
  const { runner } = fakeRunner({ installed: new Set() });
  assert.deepEqual(methodFor(getItem("redis")!, arch()), { type: "pacman", packages: ["valkey"] });

  const plan = buildPlan(["git", "redis", "postman"], { runner, platform: arch(), exists: () => false });
  assert.deepEqual(plan.toInstall.map((i) => i.id), ["git", "redis"]);
  assert.deepEqual(plan.manual.map((m) => m.item.id), ["postman"]);
  assert.match(plan.manual[0].url, /postman\.com.*AUR \(postman-bin\): add --allow-aur/);

  const allowed = buildPlan(["postman"], { runner, platform: arch(), exists: () => false, allowAur: true });
  assert.deepEqual(allowed.toInstall.map((i) => i.id), ["postman"]);
});

test("AUR installs: paru or yay, as you, never --noconfirm; explains when there's no helper or you're root", () => {
  try {
    setIsRoot(() => false);
    let r = fakeRunner({ installed: new Set(["yay"]) });
    assert.equal(runMethod({ type: "aur", packages: ["postman-bin"] }, r.runner).ok, true);
    assert.deepEqual(r.calls, ["yay -S --needed postman-bin"], "no sudo, and the build script is shown for review");

    r = fakeRunner({ installed: new Set(["yay", "paru"]) });
    runMethod({ type: "aur", packages: ["postman-bin"] }, r.runner);
    assert.deepEqual(r.calls, ["paru -S --needed postman-bin"], "paru first");

    r = fakeRunner({ installed: new Set() });
    assert.match(runMethod({ type: "aur", packages: ["postman-bin"] }, r.runner).message!, /needs an AUR helper/);

    setIsRoot(() => true);
    r = fakeRunner({ installed: new Set(["yay"]) });
    assert.match(runMethod({ type: "aur", packages: ["postman-bin"] }, r.runner).message!, /can't be built as root/);
    assert.deepEqual(r.calls, []);
  } finally {
    setIsRoot(() => process.getuid?.() === 0);
  }
});

test("Postman and Compass are found on Linux by path, without starting them", () => {
  const { runner, calls } = fakeRunner({ installed: new Set(["postman"]) });
  const deps = { runner, platform: tempPlatform("linux"), exists: (p: string) => p === "/usr/bin/postman" };
  assert.equal(detectItem(getItem("postman")!, deps).installed, true);
  assert.equal(detectItem(getItem("compass")!, deps).installed, false);
  assert.deepEqual(calls, [], "nothing was run");
});

test("AUR tools: found with pacman -Qm, removed with pacman -R, updated by the helper", () => {
  const { runner } = fakeRunner({ installed: new Set(["pacman", "yay"]), responses: { "pacman -Qm postman-bin": ok("postman-bin 11.0-1\n") } });
  const deps = { runner, platform: arch(), exists: (p: string) => p === "/usr/bin/postman" };
  assert.deepEqual(planMaintenance("uninstall", ["postman"], deps).ready.map((r) => describeStep(r.step)), ["sudo pacman -R postman-bin"]);
  assert.match(planMaintenance("update", ["postman"], deps).cannot[0].reason, /-Sua/);
});

test("dkit update --system: pacman -Syu on Arch only, and says AUR packages aren't included", () => {
  const { runner } = fakeRunner({ installed: new Set(["pacman", "paru"]) });
  const { step, notes } = planSystemUpdate({ runner, platform: arch() });
  assert.equal(describeStep(step), "sudo pacman -Syu");
  assert.ok(notes.some((n) => n.includes("paru -Sua")));
  assert.throws(() => planSystemUpdate({ runner, platform: tempPlatform("linux") }), /only for Arch|for Arch Linux/);
  assert.throws(() => planSystemUpdate({ runner, platform: tempPlatform("macos") }), /Arch/);
});

test("Arch → Mac: tools installed from the AUR come back with Homebrew", async () => {
  const platform = arch();
  const { runner } = fakeRunner({ installed: new Set(["flutter"]) });
  const backup = createBackup({ runner, platform, log: silentLogger, exists: (p) => p === "/usr/bin/postman" });
  assert.ok(backup.tools.includes("flutter") && backup.tools.includes("postman"));
  const mac = tempPlatform("macos");
  assert.equal(methodFor(getItem("postman")!, mac)?.type, "brew");
  assert.equal(methodFor(getItem("flutter")!, mac)?.type, "brew");
});

// ── Updates and removal ─────────────────────────────────────

test("pacman -Qu is read for updates; update says -Syu, uninstall uses -R and asks", () => {
  assert.deepEqual([...parsePacmanUpgradable("git 2.43.0-1 -> 2.44.0-1\ngo 2:1.22.0-1 -> 2:1.22.1-1 [ignored]\n")], [
    ["git", { current: "2.43.0-1", latest: "2.44.0-1" }],
    ["go", { current: "2:1.22.0-1", latest: "2:1.22.1-1" }],
  ]);

  const platform = arch();
  const { runner } = fakeRunner({
    installed: new Set(["git", "pacman"]),
    responses: { "pacman -Qu": ok("git 2.43.0-1 -> 2.44.0-1\n"), "pacman -Q git": ok("git 2.43.0-1\n") },
  });
  const deps = { runner, platform, exists: () => false };
  assert.deepEqual(checkUpdates(deps).updates.map((u) => [u.id, u.via, u.latest]), [["git", "pacman", "2.44.0-1"]]);

  const update = planMaintenance("update", ["git"], deps);
  assert.match(update.cannot[0].reason, /dkit update --system/, "Arch doesn't do partial upgrades");
  const remove = planMaintenance("uninstall", ["git"], deps);
  assert.deepEqual(remove.ready.map((r) => describeStep(r.step)), ["sudo pacman -R git"]);
});

// ── VS Code - OSS ───────────────────────────────────────────

test("Arch's VS Code (Code - OSS): settings are found, backed up and restored there", async () => {
  const platform = arch();
  const oss = path.join(platform.appData, "Code - OSS", "User");
  assert.equal(editorUserDir(platform, "Code"), path.join(platform.appData, "Code", "User"), "nothing there yet: the usual folder");
  put(path.join(oss, "settings.json"), `{ "editor.fontSize": 15 }`);
  assert.equal(editorUserDir(platform, "Code"), oss);
  assert.equal(editorUserDir({ ...tempPlatform("macos"), appData: platform.appData }, "Code"), path.join(platform.appData, "Code", "User"), "Linux only");

  const { runner } = fakeRunner({ installed: new Set(["code"]) });
  const backup = createBackup({ runner, platform, log: silentLogger, exists: () => false });
  assert.deepEqual(backup.editors.find((e) => e.id === "vscode")?.files.map((f) => f.path), ["settings.json"]);

  // Restoring onto a Mac puts it in the Mac's normal VS Code folder.
  const mac = tempPlatform("macos");
  const ctx = { ...engineCtx(fakeRunner({ installed: new Set(["code"]) }).runner, mac), select: async () => [], sections: ["editors"] as never };
  await restoreBackup(backup, ctx);
  assert.ok(existsSync(path.join(mac.appData, "Code", "User", "settings.json")));
});

test("restoring tools on Arch lists the ones with no installer there instead of dropping them silently", async () => {
  const platform = arch();
  const { runner } = fakeRunner({ installed: new Set(["git"]) });
  const backup = createBackup({ runner, platform: tempPlatform("linux"), log: silentLogger, exists: () => false });
  // A tool with only an apt way, as an older catalog entry might have.
  const item = getItem("git")!;
  const saved = item.archInstall;
  try {
    delete item.archInstall;
    const seen: string[] = [];
    const ctx = { ...engineCtx(fakeRunner({ installed: new Set() }).runner, platform), sections: ["tools"] as never,
      select: async (_q: string, choices: { value: string }[]) => { seen.push(...choices.map((c) => c.value)); return []; } };
    const report = await restoreBackup({ ...backup, tools: ["git"] }, ctx as never);
    assert.deepEqual(seen, []);
    assert.ok(report.notes.some((n) => /No automatic installer on this OS for: Git/.test(n)));
  } finally {
    item.archInstall = saved;
  }
});

// ── Setting up after install ────────────────────────────────

test("Arch notes: PostgreSQL and Docker say how to set up and start them, only on Arch", () => {
  const pg = getItem("postgresql")!;
  assert.ok(notesFor(pg, arch()).some((n) => n.includes("initdb")));
  assert.ok(notesFor(pg, arch()).some((n) => n.includes("systemctl enable --now postgresql")));
  assert.ok(!notesFor(pg, tempPlatform("linux")).some((n) => n.includes("initdb")), "Debian's package does that itself");
  assert.ok(notesFor(getItem("docker")!, arch()).some((n) => n.includes("systemctl enable --now docker")));
  assert.deepEqual(notesFor(getItem("gh")!, arch()), getItem("gh")!.notes, "no Arch notes: the usual ones");
});

test("snapshot schedule on Arch: cron is cronie, for installing it and starting it", () => {
  const cmd = { node: "/usr/bin/node", script: "/usr/lib/node_modules/devsetupkit-cli/dist/index.js" };
  const none = fakeRunner({ installed: new Set() }).runner;
  assert.throws(() => schedule({ every: "daily", time: "12:00" }, cmd, none, arch()), /pacman -S cronie/);
  assert.throws(() => schedule({ every: "daily", time: "12:00" }, cmd, none, tempPlatform("linux")), /apt install cron/);

  const stopped = fakeRunner({ installed: new Set(["crontab", "pgrep"]), responses: { pgrep: fail() } }).runner;
  const r = schedule({ every: "daily", time: "12:00" }, cmd, stopped, arch());
  assert.ok(r.notes.some((n) => n.includes("systemctl enable --now cronie")));
});
