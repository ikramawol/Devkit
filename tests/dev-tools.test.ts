import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPlan, installTools } from "../src/core/engine.js";
import { CATALOG, methodFor, notesFor } from "../src/core/catalog.js";
import { EDITORS } from "../src/migrate/editors.js";
import { engineCtx, fakeRunner, tempPlatform } from "./helpers.js";

const linux = (distro?: "debian" | "arch") => ({ ...tempPlatform("linux"), distro });
const item = (id: string) => CATALOG.find((i) => i.id === id)!;

test("Cursor, Windsurf, Zed, Gemini CLI and OpenCode: the installer used on each OS", () => {
  const where = (id: string) => ({
    windows: methodFor(item(id), tempPlatform("windows")),
    macos: methodFor(item(id), tempPlatform("macos")),
    debian: methodFor(item(id), linux("debian")),
    arch: methodFor(item(id), linux("arch")),
  });
  assert.deepEqual(where("cursor").windows, { type: "winget", id: "Anysphere.Cursor" });
  assert.equal(where("cursor").macos?.type, "manual", "no Homebrew cask for the editor");
  for (const os of ["windows", "macos", "debian", "arch"] as const) assert.equal(where("windsurf")[os]?.type, "manual", `windsurf on ${os}`);

  const zed = where("zed");
  assert.deepEqual(zed.windows, { type: "winget", id: "ZedIndustries.Zed" });
  assert.deepEqual(zed.macos, { type: "brew", cask: "zed" });
  assert.equal(zed.debian?.type, "script");
  assert.deepEqual(zed.arch, { type: "pacman", packages: ["zed"] });

  for (const [id, pkg] of [["gemini", "@google/gemini-cli"], ["opencode", "opencode-ai"]] as const)
    for (const os of ["windows", "macos", "debian", "arch"] as const) assert.deepEqual(where(id)[os], { type: "npm", pkg }, `${id} on ${os}`);
});

test("new AI CLIs install Node.js first, then themselves; a second run skips them", async () => {
  const win = tempPlatform("windows");
  for (const [id, pkg, cmd] of [["gemini", "@google/gemini-cli", "gemini"], ["opencode", "opencode-ai", "opencode"]]) {
    const { runner, calls } = fakeRunner({ installed: new Set() });
    assert.deepEqual(buildPlan([id], engineCtx(runner, win)).toInstall.map((i) => i.id), ["node", id]);
    await installTools([id], engineCtx(runner, win));
    assert.ok(calls.includes(`npm install -g ${pkg}`), `${id} installed with npm`);

    const again = fakeRunner({ installed: new Set(["node", "npm", cmd]) });
    const plan = buildPlan([id], engineCtx(again.runner, win));
    assert.deepEqual(plan.toInstall, [], `${id} already there`);
    assert.deepEqual(plan.alreadyInstalled.map((s) => s.id), [id]);
  }
});

test("Cursor and Zed install with winget on Windows; found afterwards by command or install folder", async () => {
  const win = tempPlatform("windows");
  for (const [id, wingetId] of [["cursor", "Anysphere.Cursor"], ["zed", "ZedIndustries.Zed"]]) {
    const { runner, calls } = fakeRunner({ installed: new Set(["winget"]) });
    await installTools([id], engineCtx(runner, win));
    assert.ok(calls.some((c) => c.startsWith("winget install") && c.includes(wingetId)), `${id} via winget`);
  }
  // Second run: the command isn't on PATH yet, but the app is in its usual folder.
  const { runner } = fakeRunner({ installed: new Set() });
  // Windows paths keep their backslashes even when the tests run on Mac or Linux.
  const exists = (p: string) => /[\\/]Programs[\\/]cursor[\\/]Cursor\.exe$/.test(p);
  assert.deepEqual(buildPlan(["cursor"], engineCtx(runner, win, { exists })).alreadyInstalled.map((s) => s.id), ["cursor"]);
});

test("Zed on Arch: pacman's `zeditor` counts as installed, and the different command is explained", () => {
  const arch = linux("arch");
  const { runner } = fakeRunner({ installed: new Set() });
  const plan = buildPlan(["zed"], engineCtx(runner, arch, { exists: (p) => p === "/usr/bin/zeditor" }));
  assert.deepEqual(plan.alreadyInstalled.map((s) => s.id), ["zed"]);
  assert.ok(notesFor(item("zed"), arch).some((n) => n.includes("zeditor")));
});

test("Windsurf has no automatic installer: dkit points to the download page instead of failing", async () => {
  const { runner, calls } = fakeRunner({ installed: new Set(["winget"]) });
  await installTools(["windsurf"], engineCtx(runner, tempPlatform("windows")));
  assert.ok(!calls.some((c) => c.includes(" install ")));
});

test("Cursor and Windsurf settings and extensions move with dkit migrate, like VS Code", () => {
  for (const id of ["cursor", "windsurf"]) {
    const e = EDITORS.find((x) => x.id === id);
    assert.ok(e, `${id} is a migratable editor`);
    assert.ok(item(id).snapshot?.includes("extensions"));
  }
});

test("Orca (Stably AI): winget, its own Homebrew tap by full name, AUR only with --allow-aur", async () => {
  assert.deepEqual(methodFor(item("orca"), tempPlatform("windows")), { type: "winget", id: "StablyAI.Orca" });
  assert.deepEqual(methodFor(item("orca"), linux("arch")), { type: "aur", packages: ["stably-orca-bin"] });
  assert.equal(methodFor(item("orca"), linux("debian"))?.type, "manual");

  const { runner, calls } = fakeRunner({ installed: new Set(["brew"]) });
  await installTools(["orca"], engineCtx(runner, tempPlatform("macos")));
  assert.ok(calls.includes("brew tap stablyai/orca"));
  assert.ok(calls.includes("brew install --cask stablyai/orca/orca"), "never the plain `orca` cask, which is Plotly's");
});

test("Orca on Linux: the GNOME screen reader's `orca` command isn't mistaken for it", () => {
  const { runner } = fakeRunner({ installed: new Set(["orca"]) });
  assert.deepEqual(buildPlan(["orca"], engineCtx(runner, linux("debian"))).alreadyInstalled, []);
  const found = buildPlan(["orca"], engineCtx(runner, linux("debian"), { exists: (p) => p === "/usr/bin/orca-ide" }));
  assert.deepEqual(found.alreadyInstalled.map((s) => s.id), ["orca"]);
});
