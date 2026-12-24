import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  fetchIndex, installedTools, loadSetup, makeSetup, parseSetupRef, registryFetcher, searchIndex, shareUrl, validateSetup,
  type Fetcher,
} from "../src/core/setup.js";
import { fakeRunner, tempPlatform } from "./helpers.js";

const good = {
  format: "dkit-setup", version: 1, id: "fullstack", author: "someone", name: "My full-stack setup",
  description: "Node, Postgres and Docker",
  tools: ["git", "node", "docker"],
  stacks: [{ id: "api", name: "API", starter: "hono", machine: ["node"], libraries: ["hono"] }],
};

/** A registry held in memory: path → file text. */
const memory = (files: Record<string, unknown>): Fetcher => async (rel) => {
  if (!(rel in files)) {
    // Same as a real 404: go through the local-folder fetcher's NotFound by asking an empty folder.
    return registryFetcher(mkdtempSync(path.join(os.tmpdir(), "dkit-reg-")))(rel);
  }
  const v = files[rel];
  return typeof v === "string" ? v : JSON.stringify(v);
};

test("a good setup passes and keeps only what it should", () => {
  const s = validateSetup(good);
  assert.deepEqual(s.tools, ["git", "node", "docker"]);
  assert.equal(s.stacks[0].id, "api");
});

test("setups can only hold catalog tools and recipes", () => {
  const bad = (patch: Record<string, unknown>, msg: RegExp) => assert.throws(() => validateSetup({ ...good, ...patch }), msg);
  bad({ extensions: ["evil.ext"] }, /unknown field.*extensions/);
  bad({ tools: ["not-a-tool"] }, /unknown tool/);
  bad({ tools: ["hono"] }, /project library/);
  bad({ author: "../etc" }, /GitHub username/);
  bad({ author: "bad--name-" }, /GitHub username/);
  bad({ id: "Has Spaces" }, /id must be/);
  bad({ name: "x".repeat(201) }, /one line/);
  bad({ description: "two\nlines" }, /one line/);
  bad({ tools: [], stacks: [] }, /at least one/);
  bad({ stacks: [{ id: "x", name: "X", machine: ["node"], libraries: [], script: "rm -rf /" }] }, /unknown field.*script/);
  bad({ stacks: [good.stacks[0], good.stacks[0]] }, /two stacks/);
  bad({ format: "dkit-stack" }, /format/);
  bad({ tags: ["free-crypto"] }, /unknown tag/);
  bad({ tags: ["frontend", "backend", "data", "ai"] }, /at most 3/);
});

test("tags come from a fixed list", () => {
  assert.deepEqual(validateSetup({ ...good, tags: ["full-stack", "backend", "full-stack"] }).tags, ["full-stack", "backend"]);
  assert.deepEqual(validateSetup(good).tags, []);
});

test("setup refs are checked strictly before they become a URL", () => {
  assert.deepEqual(parseSetupRef("Someone/FullStack"), { author: "someone", id: "fullstack" });
  for (const r of ["someone", "someone/a/b", "../x/y", "someone/../../x", "-x/y", "someone/x y"]) assert.throws(() => parseSetupRef(r), /isn't a setup name/);
});

test("loading a setup from the registry checks it matches its place", async () => {
  const fetcher = memory({ "setups/someone/fullstack.json": good, "setups/eve/fullstack.json": good });
  assert.equal((await loadSetup("someone/fullstack", fetcher)).name, "My full-stack setup");
  await assert.rejects(loadSetup("eve/fullstack", fetcher), /says it is someone\/fullstack/);
  await assert.rejects(loadSetup("someone/nothing", fetcher), /There's no setup "someone\/nothing"/);
});

test("a local setup file can be installed too", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "dkit-setup-"));
  const file = path.join(dir, "mine.json");
  writeFileSync(file, JSON.stringify(good));
  assert.equal((await loadSetup(file, memory({}))).id, "fullstack");
});

test("the registry can be a local folder (DKIT_REGISTRY), and only https otherwise", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "dkit-reg-"));
  mkdirSync(path.join(dir, "setups", "someone"), { recursive: true });
  writeFileSync(path.join(dir, "setups", "someone", "fullstack.json"), JSON.stringify(good));
  assert.equal((await loadSetup("someone/fullstack", registryFetcher(dir))).author, "someone");
  assert.throws(() => registryFetcher("http://example.com"), /https/);
});

test("the index is listed most liked first, and searched by any word", async () => {
  const fetcher = memory({
    "index.json": {
      format: "dkit-registry", version: 1,
      setups: [
        { author: "someone", id: "fullstack", name: "Full stack", description: "", tools: ["node", "docker"], stacks: ["api"], likes: 3 },
        { author: "sifen", id: "python", name: "Python data", description: "Jupyter-free", tools: ["python"], stacks: [], likes: 9 },
        { author: "../bad", id: "x", name: "Broken" },
      ],
    },
  });
  const all = await fetchIndex(fetcher);
  assert.equal(all.length, 2, "broken entries are dropped");
  assert.deepEqual(searchIndex(all).map((e) => e.id), ["python", "fullstack"]);
  assert.deepEqual(searchIndex(all, "docker").map((e) => e.author), ["someone"]);
  assert.deepEqual(searchIndex(all, "SIFEN python").map((e) => e.id), ["python"]);
  await assert.rejects(fetchIndex(memory({})), /no index yet/);
  await assert.rejects(fetchIndex(memory({ "index.json": { format: "other" } })), /Update dkit/);
});

test("sharing: a setup from this machine, and a GitHub link that opens a pull request", () => {
  const { runner } = fakeRunner({ installed: new Set(["git", "node"]) });
  const tools = installedTools({ runner, platform: tempPlatform("linux") });
  assert.ok(tools.includes("git") && tools.includes("node") && !tools.includes("docker"));

  const s = makeSetup({ id: "mine", author: "Someone", name: "Mine", tools, stacks: [{ ...good.stacks[0], description: "", notes: [] }] });
  const url = new URL(shareUrl(s));
  assert.equal(url.origin + url.pathname, "https://github.com/ikramawol/dkit-setups/new/main");
  assert.equal(url.searchParams.get("filename"), "setups/someone/mine.json");
  assert.deepEqual(validateSetup(JSON.parse(url.searchParams.get("value")!)), s);
});
