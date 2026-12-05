import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { input } from "@inquirer/prompts";
import type { Command } from "commander";
import { getItem } from "../core/catalog.js";
import { detectItem } from "../core/detect.js";
import { installTools } from "../core/engine.js";
import {
  REGISTRY_REPO, SETUP_TAGS, fetchIndex, installedTools, loadSetup, makeSetup, registryFetcher, searchIndex, setupJson, shareUrl, validateSetup,
  type Setup, type SetupTag,
} from "../core/setup.js";
import { listRecipes, saveRecipe } from "../core/stack.js";
import { parseJson } from "../utils/json.js";
import { c } from "../utils/logger.js";
import { makeContext, type CommonOpts } from "./context.js";

const toolNames = (ids: string[]) => ids.map((id) => getItem(id)?.name ?? id).join(", ");

function printSetup(s: Setup, have?: (id: string) => boolean) {
  console.log(`${c.bold(s.name)}  ${c.dim(`${s.author}/${s.id}`)}`);
  if (s.description) console.log(s.description);
  if (s.tags.length) console.log(c.dim(s.tags.map((t) => `#${t}`).join(" ")));
  if (s.tools.length) {
    console.log(c.bold("\nTools"));
    for (const id of s.tools) {
      const mark = have ? (have(id) ? c.green("✓") : c.dim("·")) : "•";
      console.log(`  ${mark} ${getItem(id)!.name}`);
    }
  }
  if (s.stacks.length) {
    console.log(c.bold("\nStacks"));
    for (const r of s.stacks) {
      console.log(`  ${c.cyan(r.id)}  ${r.name}${r.description ? c.dim(` · ${r.description}`) : ""}`);
      console.log(c.dim(`    ${[...r.machine, ...r.libraries].map((id) => getItem(id)?.name ?? id).join(", ")}`));
    }
  }
}

/** Ask for one line of text; with --yes or no terminal, the default (or an error if there is none). */
async function ask(message: string, opts: { yes?: boolean; default?: string; validate?: (v: string) => string | true }): Promise<string> {
  if (opts.yes || !process.stdin.isTTY) {
    if (opts.default !== undefined) return opts.default;
    throw new Error(`${message.replace(/[:?]$/, "")} is needed. Run it in a terminal, or pass it as an option.`);
  }
  return (await input({ message, default: opts.default, validate: opts.validate })).trim();
}

export function registerSetup(program: Command) {
  const setup = program
    .command("setup")
    .description(`Community setups: browse, install and share whole setups (tools and stacks) through ${REGISTRY_REPO}`);

  setup
    .command("list [search...]")
    .description("Browse shared setups, most liked first")
    .action(async (words: string[]) => {
      const found = searchIndex(await fetchIndex(registryFetcher()), words.join(" "));
      if (!found.length) {
        console.log(words.length ? `No setups match "${words.join(" ")}".` : "No setups have been shared yet. Be the first: dkit setup share");
        return;
      }
      for (const e of found) {
        const likes = e.likes ? c.dim(`  👍 ${e.likes}`) : "";
        console.log(`${c.cyan(`${e.author}/${e.id}`)}  ${e.name}${likes}`);
        if (e.description) console.log(`  ${c.dim(e.description)}`);
        const parts = [
          e.tags?.length ? e.tags.map((t) => `#${t}`).join(" ") : "",
          e.tools?.length ? `${e.tools.length} tools` : "",
          e.stacks?.length ? `stacks: ${e.stacks.join(", ")}` : "",
        ].filter(Boolean);
        if (parts.length) console.log(`  ${c.dim(parts.join(" · "))}`);
      }
      console.log(c.dim("\nDetails: dkit setup info <user>/<setup>   Install: dkit setup install <user>/<setup>"));
    });

  setup
    .command("info <setup>")
    .description("What a shared setup contains, and which tools you already have")
    .action(async (ref: string) => {
      const ctx = makeContext({});
      const s = await loadSetup(ref, registryFetcher());
      printSetup(s, (id) => detectItem(getItem(id)!, ctx).installed);
      console.log(c.dim(`\n✓ = already on this machine. Install: dkit setup install ${ref}`));
    });

  setup
    .command("install <setup>")
    .description("Install a shared setup's tools and save its stacks (you pick what to keep)")
    .option("--dry-run", "show the plan without changing anything")
    .option("-y, --yes", "don't ask; install every tool and save every stack")
    .addHelpText("after", [
      "",
      "Examples:",
      "  dkit setup install fuad/fullstack",
      "  dkit setup install ./my-setup.json",
      "",
      "A setup only lists tools from dkit's catalog and stack recipes, so it can't run anything else.",
    ].join("\n"))
    .action(async (ref: string, opts: CommonOpts) => {
      const ctx = makeContext(opts);
      const s = await loadSetup(ref, registryFetcher());
      printSetup(s);
      console.log("");

      const usable = s.tools.filter((id) => getItem(id)!.install[ctx.platform.os]);
      const unusable = s.tools.filter((id) => !usable.includes(id));
      if (unusable.length) ctx.log.warn(`Not available on ${ctx.platform.os}: ${toolNames(unusable)}`);
      if (usable.length) {
        const chosen = await ctx.select(
          "Which tools should be installed on this machine?",
          usable.map((id) => ({ value: id, name: getItem(id)!.name, checked: true })),
        );
        if (chosen.length) await installTools(chosen, ctx);
      }

      if (s.stacks.length) {
        const mine = new Set(listRecipes(ctx.platform).recipes.filter((r) => r.source !== "team").map((r) => r.id));
        const chosen = await ctx.select(
          "Which stacks should be saved to your stacks?",
          s.stacks.map((r) => ({
            value: r.id,
            name: mine.has(r.id) ? `${r.name} ${c.dim(`(you already have a stack "${r.id}")`)}` : r.name,
            checked: !mine.has(r.id),
            disabled: mine.has(r.id) ? "already have one" : false,
          })),
        );
        for (const id of chosen) {
          const r = s.stacks.find((x) => x.id === id)!;
          if (ctx.dryRun) { ctx.log.info(`  would save stack ${id}`); continue; }
          try {
            ctx.log.ok(`Saved stack ${id}: ${saveRecipe(r, ctx.platform)}`);
          } catch (e) {
            ctx.log.warn(e instanceof Error ? e.message : String(e));
          }
        }
        if (chosen.length && !ctx.dryRun) ctx.log.info(c.dim(`Use one: dkit stack install ${chosen[0]} --project <new-folder>`));
      }
      console.log(c.dim(`\nLike it? Give it a 👍 on GitHub: https://github.com/${REGISTRY_REPO}/discussions`));
    });

  setup
    .command("share [id]")
    .description("Share your setup: pick tools and stacks, then publish it to the registry with a pull request")
    .option("--author <github-user>", "your GitHub username")
    .option("--name <text>", "display name, e.g. \"Fuad's full-stack setup\"")
    .option("--description <text>", "one line about who it's for")
    .option("--tags <tags>", `what it's for, comma-separated, up to 3: ${SETUP_TAGS.join(", ")}`)
    .option("-o, --out <file>", "also save the setup file here")
    .option("-y, --yes", "don't ask: every installed tool and saved stack, and the options above")
    .addHelpText("after", [
      "",
      "Only catalog tools and your stacks are shared: never extensions, settings, names, emails or paths.",
      "You see the file before anything is published, and publishing is a pull request you open yourself.",
    ].join("\n"))
    .action(async (idArg: string | undefined, opts: { author?: string; name?: string; description?: string; tags?: string; out?: string; yes?: boolean }) => {
      const ctx = makeContext({ yes: opts.yes });
      const yes = !!opts.yes;

      ctx.log.step("Checking which tools are on this machine…");
      const installed = installedTools(ctx);
      const tools = await ctx.select(
        "Which tools are part of your setup?",
        installed.map((id) => ({ value: id, name: getItem(id)!.name, checked: true })),
      );
      const own = listRecipes(ctx.platform).recipes.filter((r) => r.source === "saved");
      const stackIds = own.length
        ? await ctx.select("Which of your stacks should be included?", own.map((r) => ({ value: r.id, name: `${r.name} ${c.dim(`(${r.id})`)}`, checked: true })))
        : [];

      const githubUser = (v: string) => /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){0,38}$/i.test(v) || "Your GitHub username (letters, digits and dashes)";
      const author = opts.author ?? await ask("Your GitHub username:", { yes, validate: githubUser });
      const id = (idArg ?? await ask("A short id for this setup (e.g. fullstack):", {
        yes, default: "my-setup", validate: (v) => /^[a-z0-9][a-z0-9-]{0,49}$/.test(v) || "Lowercase letters, digits and dashes",
      })).toLowerCase();
      const name = opts.name ?? await ask("Display name:", { yes, default: `${author}'s setup` });
      const description = opts.description ?? await ask("One line about it (optional):", { yes, default: "" });
      const tags = opts.tags !== undefined
        ? opts.tags.split(",").map((t) => t.trim()).filter(Boolean) as SetupTag[]
        : await ctx.select("What is it for? (up to 3, helps people find it)", SETUP_TAGS.map((t) => ({ value: t, name: t, checked: false }))) as SetupTag[];

      const s = makeSetup({ id, author, name, description, tags, tools, stacks: own.filter((r) => stackIds.includes(r.id)) });
      console.log(c.bold("\nThis is everything that will be shared:\n"));
      console.log(setupJson(s));

      if (opts.out) {
        const out = path.resolve(opts.out);
        if (existsSync(out)) throw new Error(`${out} already exists.`);
        writeFileSync(out, setupJson(s));
        ctx.log.ok(`Saved ${out}`);
      }
      // Nothing is sent from here: the link opens GitHub with the file filled in, and you decide there.
      console.log(`To publish it, open this link, then click ${c.bold("Propose new file")} and ${c.bold("Create pull request")}:\n\n${shareUrl(s)}\n`);
      ctx.log.info(c.dim("Once it's merged, anyone can install it with: ") + c.cyan(`dkit setup install ${author.toLowerCase()}/${id}`));
    });

  setup
    .command("check <files...>")
    .description("Check setup files before sharing them (also used by the registry's CI)")
    .action((files: string[]) => {
      let bad = 0;
      for (const f of files) {
        try {
          const s = validateSetup(parseJson(readFileSync(f, "utf8")), f);
          const rel = f.replace(/\\/g, "/");
          const m = rel.match(/setups\/([^/]+)\/([^/]+)\.json$/);
          if (m && (m[1] !== s.author.toLowerCase() || m[2] !== s.id)) throw new Error(`${f}: must be saved as setups/${s.author.toLowerCase()}/${s.id}.json`);
          console.log(`${c.green("✓")} ${f}`);
        } catch (e) {
          bad++;
          console.log(`${c.red("✗")} ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      if (bad) process.exitCode = 1;
    });
}
