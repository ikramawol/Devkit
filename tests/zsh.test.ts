import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createBackup } from "../src/migrate/export.js";
import { restoreBackup, validateBackup } from "../src/migrate/restore.js";
import { REDACTED } from "../src/migrate/bundle.js";
import { silentLogger } from "../src/utils/logger.js";
import { printInspect } from "../src/migrate/compare.js";
import { engineCtx, fail, fakeRunner, tempPlatform } from "./helpers.js";
import { setIsRoot } from "../src/adapters/methods.js";

function put(file: string, content: string) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}
const gitClone = (dir: string, url: string) => put(path.join(dir, ".git", "config"), `[core]\n\tbare = false\n[remote "origin"]\n\turl = ${url}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`);

const ZSHRC = `export ZSH="$HOME/.oh-my-zsh"\nZSH_THEME="powerlevel10k/powerlevel10k"\nplugins=(\n  git\n  zsh-autosuggestions\n  zsh-syntax-highlighting\n)\nsource $ZSH/oh-my-zsh.sh\n[[ -f ~/.p10k.zsh ]] && source ~/.p10k.zsh\n`;

/** A Mac with Oh My Zsh, Powerlevel10k and two plugins cloned with git. */
function zshMac() {
  const platform = tempPlatform("macos");
  const h = (...p: string[]) => path.join(platform.home, ...p);
  put(h(".zshrc"), ZSHRC);
  put(h(".zprofile"), `eval "$(/opt/homebrew/bin/brew shellenv)"\n`);
  put(h(".zshenv"), `export OPENAI_API_KEY="sk-proj-abcdefghijklmnop1234"\nexport EDITOR=vim\n`);
  put(h(".p10k.zsh"), "typeset -g POWERLEVEL9K_MODE=nerdfont-complete\n");
  put(h(".zsh_history"), ": 1700000000:0;mysql -p hunter2\n");
  put(h(".oh-my-zsh", "oh-my-zsh.sh"), "# framework\n");
  gitClone(h(".oh-my-zsh"), "https://github.com/ohmyzsh/ohmyzsh.git");
  put(h(".oh-my-zsh", "custom", "aliases.zsh"), "alias gs='git status'\n");
  gitClone(h(".oh-my-zsh", "custom", "plugins", "zsh-autosuggestions"), "https://github.com/zsh-users/zsh-autosuggestions");
  gitClone(h(".oh-my-zsh", "custom", "plugins", "zsh-syntax-highlighting"), "https://github.com/zsh-users/zsh-syntax-highlighting.git");
  gitClone(h(".oh-my-zsh", "custom", "themes", "powerlevel10k"), "https://github.com/romkatv/powerlevel10k.git");
  put(h(".oh-my-zsh", "custom", "plugins", "handmade", "handmade.plugin.zsh"), "echo hi\n");
  const { runner } = fakeRunner({ installed: new Set(["git", "zsh"]) });
  return validateBackup(JSON.parse(JSON.stringify(createBackup({ runner, platform, log: silentLogger }))));
}

const text = (b: ReturnType<typeof zshMac>, p: string) => Buffer.from(b.shell.find((s) => s.file.path === p)!.file.base64, "base64").toString();

test("zsh export: startup files, theme, plugins and cloned add-ons, read without running anything", () => {
  const b = zshMac();
  const paths = b.shell.map((s) => s.file.path).sort();
  assert.deepEqual(paths, [".oh-my-zsh/custom/aliases.zsh", ".p10k.zsh", ".zprofile", ".zshenv", ".zshrc"]);
  assert.ok(!JSON.stringify(b).includes("hunter2"), "shell history stays behind");
  assert.ok(text(b, ".zshenv").includes(REDACTED) && !JSON.stringify(b).includes("sk-proj-"), "secrets removed from .zshenv");

  assert.equal(b.zsh?.theme, "powerlevel10k/powerlevel10k");
  assert.deepEqual(b.zsh?.plugins, ["git", "zsh-autosuggestions", "zsh-syntax-highlighting"]);
  assert.deepEqual(b.zsh?.addons, [
    { name: "zsh-autosuggestions", kind: "plugin", url: "https://github.com/zsh-users/zsh-autosuggestions" },
    { name: "zsh-syntax-highlighting", kind: "plugin", url: "https://github.com/zsh-users/zsh-syntax-highlighting.git" },
    { name: "powerlevel10k", kind: "theme", url: "https://github.com/romkatv/powerlevel10k.git" },
  ]);
  assert.ok(b.notes.some((n) => n.includes("handmade")), "a custom plugin that isn't a git clone is reported");
});

type Choice = { value: string; name: string; checked?: boolean };
/** Restore the zsh Mac's shell section onto a fresh Linux box, picking `pick` from each question (default: only what's pre-checked). */
async function restoreZsh(opts: { pick?: (ch: Choice[]) => string[]; target?: ReturnType<typeof tempPlatform>; dryRun?: boolean; backup?: ReturnType<typeof zshMac> } = {}) {
  const target = opts.target ?? tempPlatform("linux");
  const { runner, calls } = fakeRunner({ installed: new Set(["git", "zsh"]) });
  const asked: { message: string; choices: Choice[] }[] = [];
  const select = async (message: string, choices: Choice[]) => {
    asked.push({ message, choices });
    return opts.pick ? opts.pick(choices) : choices.filter((c) => c.checked).map((c) => c.value);
  };
  const report = await restoreBackup(opts.backup ?? zshMac(), { ...engineCtx(runner, target), select, sections: ["shell"], dryRun: opts.dryRun ?? false });
  return { target, calls, asked, report, h: (...p: string[]) => path.join(target.home, ...p) };
}

test("zsh restore: downloads are offered unchecked, and nothing is downloaded by default", async () => {
  const { calls, asked, report, h } = await restoreZsh();
  const q = asked.find((a) => a.choices.some((c) => c.value === "oh-my-zsh"));
  assert.ok(q, "Oh My Zsh and its add-ons get their own question");
  assert.deepEqual(q.choices.map((c) => c.value), ["oh-my-zsh", "plugin:zsh-autosuggestions", "plugin:zsh-syntax-highlighting", "theme:powerlevel10k"]);
  assert.ok(q.choices.every((c) => !c.checked), "none are pre-selected");
  assert.ok(q.choices.some((c) => c.name.includes("https://github.com/romkatv/powerlevel10k.git")), "shows where each comes from");
  assert.ok(!calls.some((c) => c.startsWith("git clone")), "nothing downloaded");

  assert.equal(readFileSync(h(".zshrc"), "utf8"), ZSHRC);
  assert.ok(existsSync(h(".p10k.zsh")) && existsSync(h(".zprofile")) && existsSync(h(".zshenv")));
  assert.ok(!existsSync(h(".oh-my-zsh")), "custom files wait for Oh My Zsh (a clone needs an empty folder)");
  assert.ok(report.notes.some((n) => n.includes("Oh My Zsh") && n.includes("git clone")), "says how to install what was skipped");
});

test("zsh restore: picked downloads are cloned, Oh My Zsh first, then its custom files go in", async () => {
  const all = (ch: Choice[]) => ch.map((c) => c.value);
  const { calls, report, h, target } = await restoreZsh({ pick: all });
  const clones = calls.filter((c) => c.startsWith("git clone"));
  assert.deepEqual(clones, [
    `git clone --depth=1 https://github.com/ohmyzsh/ohmyzsh.git ${h(".oh-my-zsh")}`,
    `git clone --depth=1 https://github.com/zsh-users/zsh-autosuggestions ${h(".oh-my-zsh", "custom", "plugins", "zsh-autosuggestions")}`,
    `git clone --depth=1 https://github.com/zsh-users/zsh-syntax-highlighting.git ${h(".oh-my-zsh", "custom", "plugins", "zsh-syntax-highlighting")}`,
    `git clone --depth=1 https://github.com/romkatv/powerlevel10k.git ${h(".oh-my-zsh", "custom", "themes", "powerlevel10k")}`,
  ]);
  assert.equal(readFileSync(h(".oh-my-zsh", "custom", "aliases.zsh"), "utf8"), "alias gs='git status'\n");
  assert.ok(report.notes.some((n) => n.includes("Nerd Font")), "Powerlevel10k's font is a manual step");

  // Second run: everything is there (as the clones would have left it), so no question, no download, no rewrite.
  for (const d of ["plugins/zsh-autosuggestions", "plugins/zsh-syntax-highlighting", "themes/powerlevel10k"]) mkdirSync(h(".oh-my-zsh", "custom", ...d.split("/")), { recursive: true });
  const again = await restoreZsh({ target });
  assert.ok(!again.asked.length && !again.calls.some((c) => c.startsWith("git clone")));
  assert.equal(readFileSync(h(".zshrc"), "utf8"), ZSHRC, "not duplicated");
  assert.ok(!again.report.written.length, "nothing rewritten");
});

test("zsh restore: an add-on can't be cloned without Oh My Zsh, and only https addresses are used", async () => {
  const backup = zshMac();
  backup.zsh!.addons.push({ name: "evil", kind: "plugin", url: "ext::sh -c touch% /tmp/pwned" });
  const { calls, asked, report } = await restoreZsh({ backup, pick: (ch) => ch.filter((c) => c.value !== "oh-my-zsh").map((c) => c.value) });
  assert.ok(!asked[0].choices.some((c) => c.value.includes("evil")), "a non-https address is never offered");
  assert.ok(!calls.some((c) => c.startsWith("git clone")), "add-ons go inside Oh My Zsh, which wasn't picked");
  assert.ok(report.notes.some((n) => n.includes("zsh-autosuggestions")));
});

test("zsh restore: a dry run shows what would be downloaded and changes nothing", async () => {
  const { calls, h } = await restoreZsh({ dryRun: true, pick: (ch) => ch.map((c) => c.value) });
  assert.ok(!calls.some((c) => c.startsWith("git clone")));
  assert.ok(!existsSync(h(".zshrc")) && !existsSync(h(".oh-my-zsh")));
});

test("zsh restore onto Windows: no Oh My Zsh, and its files aren't 'converted'", async () => {
  const { calls, report, h } = await restoreZsh({ target: tempPlatform("windows") });
  assert.ok(!calls.some((c) => c.startsWith("git clone")));
  assert.ok(report.notes.some((n) => n.includes("isn't restored on Windows")));
  assert.ok(!existsSync(h(".p10k.zsh")));
});

test("zsh inspect: shows the theme, plugins and what restore would download", () => {
  const lines: string[] = [];
  const log = { ...silentLogger, info: (m: string) => lines.push(m) };
  printInspect("old.dkit", { encrypted: true, kind: "dkit", size: 2048 }, zshMac(), log);
  const out = lines.join("\n");
  assert.match(out, /Oh My Zsh.*powerlevel10k\/powerlevel10k/);
  assert.match(out, /zsh-autosuggestions, zsh-syntax-highlighting/);
  assert.match(out, /would download/i);
});

test("zsh restore Mac → Linux: Homebrew's Mac path in .zprofile is pointed out", async () => {
  const { report } = await restoreZsh();
  assert.ok(report.notes.some((n) => n.includes("/opt/homebrew/bin/brew") && n.includes("old macos machine")));
});

test("zsh restore: a crafted backup can't clone or write outside its folders", async () => {
  const backup = zshMac();
  backup.zsh!.addons.push({ name: "../../../.config/autostart", kind: "plugin", url: "https://example.com/x/y" });
  backup.shell.push({ kind: "zsh", file: { ...backup.shell[0].file, path: "../outside.zsh" } });
  const { asked, report, target } = await restoreZsh({ backup });
  assert.ok(!asked[0].choices.some((c) => c.value.includes("..")), "an add-on name with a path in it is never offered");
  assert.ok(!existsSync(path.join(target.home, "..", "outside.zsh")));
  assert.ok(report.notes.some((n) => n.includes("unexpected path")));
});

test("zsh export: comments inside plugins=( ) aren't plugins", () => {
  const platform = tempPlatform("linux");
  put(path.join(platform.home, ".zshrc"), "plugins=(\n  git # version control\n  # docker\n  fzf\n)\n");
  put(path.join(platform.home, ".oh-my-zsh", "oh-my-zsh.sh"), "# framework\n");
  const { runner } = fakeRunner({ installed: new Set(["git"]) });
  assert.deepEqual(createBackup({ runner, platform, log: silentLogger }).zsh?.plugins, ["git", "fzf"]);
});

/** A Mac with zsh add-ons from Homebrew and no Oh My Zsh. */
function brewZshMac() {
  const platform = tempPlatform("macos");
  put(path.join(platform.home, ".zshrc"), [
    'source "$(brew --prefix)/share/zsh-autosuggestions/zsh-autosuggestions.zsh"',
    "source /opt/homebrew/share/powerlevel10k/powerlevel10k.zsh-theme",
    "# source /opt/homebrew/share/zsh-syntax-highlighting/zsh-syntax-highlighting.zsh",
    "source ~/.local/share/zsh-history-substring-search/zsh-history-substring-search.zsh",
    "",
  ].join("\n"));
  const { runner } = fakeRunner({ installed: new Set(["brew", "zsh"]) });
  return validateBackup(JSON.parse(JSON.stringify(createBackup({ runner, platform, log: silentLogger }))));
}

test("zsh export: add-ons loaded from Homebrew are recorded (not commented lines, not ~/.local copies)", () => {
  const z = brewZshMac().zsh;
  assert.equal(z?.ohMyZsh, false);
  assert.deepEqual(z?.packages, ["zsh-autosuggestions", "powerlevel10k"]);
  assert.equal(z?.packageInstaller, "brew");
});

async function restorePackages(distro: "arch" | "debian", opts: { pick?: boolean; responses?: Record<string, ReturnType<typeof fail>> } = {}) {
  const target = { ...tempPlatform("linux"), distro } as ReturnType<typeof tempPlatform>;
  const { runner, calls } = fakeRunner({ installed: new Set(["git", "zsh", "pacman", "apt-get", "dpkg-query", "sudo"]), responses: opts.responses });
  const asked: Choice[][] = [];
  const select = async (_m: string, choices: Choice[]) => { asked.push(choices); return opts.pick ? choices.map((c) => c.value) : []; };
  setIsRoot(() => false);
  const report = await restoreBackup(brewZshMac(), { ...engineCtx(runner, target), select, sections: ["shell"], dryRun: false });
  return { calls, asked, report };
}

test("zsh restore Mac → Arch: Homebrew add-ons offered as pacman packages, with this machine's source lines", async () => {
  const { calls, asked, report } = await restorePackages("arch", { pick: true, responses: { "pacman -Q": fail() } });
  assert.deepEqual(asked[0].map((c) => c.value), ["zsh-autosuggestions", "powerlevel10k"]);
  assert.ok(asked[0].every((c) => !c.checked), "none pre-selected");
  assert.ok(!calls.some((c) => c.startsWith("git clone")), "no Oh My Zsh question without Oh My Zsh");
  assert.ok(calls.includes("sudo pacman -S --needed --noconfirm zsh-autosuggestions"));
  assert.ok(calls.includes("sudo pacman -S --needed --noconfirm zsh-theme-powerlevel10k"));
  assert.ok(report.notes.some((n) => n.includes("/usr/share/zsh-theme-powerlevel10k/powerlevel10k.zsh-theme")), "prints the line for this machine");
  assert.ok(report.notes.some((n) => n.includes("Nerd Font")));
});

test("zsh restore Mac → Debian: nothing installed unpicked, and a package apt doesn't have is named", async () => {
  const { calls, report } = await restorePackages("debian");
  assert.ok(!calls.some((c) => c.includes("apt-get install")));
  assert.ok(report.notes.some((n) => n.includes("No apt package for powerlevel10k")));
  assert.ok(report.notes.some((n) => n.includes("sudo apt-get install zsh-autosuggestions")));
});

test("zsh restore: add-ons already installed aren't asked about again", async () => {
  const { asked } = await restorePackages("arch");
  assert.equal(asked.length, 0, "pacman -Q finds both");
});
