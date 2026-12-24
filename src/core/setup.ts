import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { CATALOG, getItem } from "./catalog.js";
import { detectItem, type DetectDeps } from "./detect.js";
import { validateRecipe, type Recipe } from "./stack.js";
import { parseJson } from "../utils/json.js";

/**
 * Shared setups: someone's machine tools and stacks, published to the community registry
 * (a GitHub repository, one file per setup: setups/<github-user>/<id>.json, added by pull request).
 *
 * A setup holds catalog ids only: no editor extensions, npm packages, settings, names or paths.
 * So installing a stranger's setup can only install catalog tools, the same way `dkit install` does.
 */
export interface Setup {
  format: "dkit-setup";
  version: 1;
  id: string;
  /** GitHub username. The registry checks it matches whoever opened the pull request. */
  author: string;
  name: string;
  description: string;
  /** What it's for, from a fixed list (SETUP_TAGS), so the marketplace can filter by it. */
  tags: SetupTag[];
  /** Machine tools (catalog ids). */
  tools: string[];
  /** Stack recipes, checked like any recipe file. */
  stacks: Recipe[];
}

/** A fixed list, so tags stay useful for filtering and can't be used for spam. */
export const SETUP_TAGS = ["full-stack", "frontend", "backend", "mobile", "data", "ai", "devops", "beginner"] as const;
export type SetupTag = (typeof SETUP_TAGS)[number];
const MAX_TAGS = 3;

/** One line per setup in the registry's index.json (built by the registry's CI from the setup files). */
export interface RegistryEntry {
  author: string;
  id: string;
  name: string;
  description: string;
  tags?: SetupTag[];
  tools: string[];
  stacks: string[];
  /** JavaScript, Python, Go, Flutter: from its tools and stacks. */
  languages?: string[];
  /** When it was first added to the registry (ISO date). */
  createdAt?: string;
  /** Picked by the registry's maintainers (featured.json there). */
  featured?: boolean;
  /** 👍 on the setup's GitHub Discussion, counted by the registry's CI. */
  likes?: number;
  /** Link to that discussion: reviews and questions go there. */
  discussion?: string;
  /** Comments on that discussion, and the latest few. */
  reviewCount?: number;
  reviews?: { author: string; body: string; url: string; createdAt: string }[];
}

export const REGISTRY_REPO = "ikramawol/dkit-setups";
/** Where setups are read from. DKIT_REGISTRY points somewhere else (a fork, or a local folder for testing). */
export const registryBase = (env: Record<string, string | undefined> = process.env) =>
  env.DKIT_REGISTRY ?? `https://raw.githubusercontent.com/${REGISTRY_REPO}/main`;

const ID = /^[a-z0-9][a-z0-9-]{0,49}$/;
/** GitHub's own rule: letters, digits and single dashes, at most 39 characters. */
const USER = /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){0,38}$/i;
const KEYS = new Set(["format", "version", "id", "author", "name", "description", "tags", "tools", "stacks"]);
const MAX_TEXT = 200;
const MAX_BYTES = 256 * 1024;

// ── Checking a setup (it always comes from someone else) ────

export function validateSetup(data: unknown, where = "setup"): Setup {
  const fail = (msg: string): never => { throw new Error(`${where}: ${msg}`); };
  if (!data || typeof data !== "object" || Array.isArray(data)) fail("not a setup file");
  const s = data as Record<string, unknown>;
  const extra = Object.keys(s).filter((k) => !KEYS.has(k));
  if (extra.length) fail(`unknown field(s) ${extra.join(", ")}. A setup can only list catalog tools and stacks.`);
  if (s.format !== "dkit-setup") fail(`format must be "dkit-setup"`);
  if (s.version !== 1) fail(`unsupported version ${String(s.version)}. Update dkit.`);
  if (typeof s.id !== "string" || !ID.test(s.id)) fail("id must be lowercase letters, digits and dashes");
  if (typeof s.author !== "string" || !USER.test(s.author)) fail("author must be a GitHub username");
  const text = (k: string, required: boolean) => {
    const v = s[k];
    if (v === undefined && !required) return "";
    if (typeof v !== "string" || (required && !v.trim())) fail(`${k} is required`);
    if ((v as string).length > MAX_TEXT || [...(v as string)].some((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127)) fail(`${k} must be one line of at most ${MAX_TEXT} characters`);
    return (v as string).trim();
  };
  const name = text("name", true);
  const description = text("description", false);

  const rawTags = s.tags ?? [];
  if (!Array.isArray(rawTags) || rawTags.some((t) => typeof t !== "string")) fail("tags must be a list");
  const tags = [...new Set(rawTags as string[])];
  const unknownTag = tags.find((t) => !(SETUP_TAGS as readonly string[]).includes(t));
  if (unknownTag) fail(`unknown tag "${unknownTag}". Tags: ${SETUP_TAGS.join(", ")}`);
  if (tags.length > MAX_TAGS) fail(`at most ${MAX_TAGS} tags`);

  if (!Array.isArray(s.tools) || s.tools.some((t) => typeof t !== "string")) fail("tools must be a list of ids");
  const tools = [...new Set(s.tools as string[])];
  for (const id of tools) {
    const item = getItem(id);
    if (!item) fail(`unknown tool "${id}" (see \`dkit catalog\`)`);
    else if (item.kind !== "machine") fail(`"${id}" is a project library: libraries go in a stack`);
  }

  const rawStacks = s.stacks ?? [];
  if (!Array.isArray(rawStacks)) fail("stacks must be a list of stack recipes");
  const stacks = (rawStacks as unknown[]).map((r, i) => validateRecipe(r, `${where} stack ${i + 1}`));
  const ids = stacks.map((r) => r.id);
  const twice = ids.find((id, i) => ids.indexOf(id) !== i);
  if (twice) fail(`two stacks are called "${twice}"`);
  if (!tools.length && !stacks.length) fail("a setup needs at least one tool or stack");

  return { format: "dkit-setup", version: 1, id: s.id as string, author: s.author as string, name, description, tags: tags as SetupTag[], tools, stacks };
}

/** "someone/fullstack" → its parts. Checked strictly, since they become part of a URL. */
export function parseSetupRef(ref: string): { author: string; id: string } {
  const m = ref.trim().match(/^([^/\s]+)\/([^/\s]+)$/);
  if (!m || !USER.test(m[1]) || !ID.test(m[2].toLowerCase()))
    throw new Error(`"${ref}" isn't a setup name. Use <github-user>/<setup>, e.g. someone/fullstack (see \`dkit setup list\`).`);
  return { author: m[1].toLowerCase(), id: m[2].toLowerCase() };
}

// ── Reading from the registry ───────────────────────────────

/** Reads a registry file: over HTTPS, or from a folder when DKIT_REGISTRY is a local path. Tests pass their own. */
export type Fetcher = (relPath: string) => Promise<string>;

export function registryFetcher(base = registryBase()): Fetcher {
  if (!/^https?:\/\//i.test(base)) {
    return async (rel) => {
      const file = path.join(base, ...rel.split("/"));
      if (!existsSync(file)) throw new NotFound(rel);
      return readFileSync(file, "utf8");
    };
  }
  if (!/^https:\/\//i.test(base)) throw new Error(`DKIT_REGISTRY must use https:// (${base}).`);
  return async (rel) => {
    let res: Response;
    try {
      res = await fetch(`${base.replace(/\/+$/, "")}/${rel}`, { signal: AbortSignal.timeout(15_000) });
    } catch {
      throw new Error("Couldn't reach the setup registry. Check your internet connection and try again.");
    }
    if (res.status === 404) throw new NotFound(rel);
    if (!res.ok) throw new Error(`The setup registry answered ${res.status}. Try again later.`);
    const text = await res.text();
    if (text.length > MAX_BYTES) throw new Error(`${rel} is too large to be a setup.`);
    return text;
  };
}

class NotFound extends Error {
  constructor(public rel: string) { super(`${rel} not found`); }
}

const parse = (text: string, where: string) => {
  try { return parseJson(text); } catch { throw new Error(`${where} isn't valid JSON.`); }
};

export async function fetchIndex(fetcher: Fetcher): Promise<RegistryEntry[]> {
  let text: string;
  try { text = await fetcher("index.json"); } catch (e) {
    if (e instanceof NotFound) throw new Error("The setup registry has no index yet.", { cause: e });
    throw e;
  }
  const data = parse(text, "The registry index") as { format?: string; setups?: unknown };
  if (data?.format !== "dkit-registry" || !Array.isArray(data.setups)) throw new Error("The registry index isn't in a format this dkit knows. Update dkit.");
  // Only show entries that look right; the setup file itself is checked again before installing.
  return (data.setups as RegistryEntry[]).filter((e) =>
    e && typeof e.author === "string" && USER.test(e.author) && typeof e.id === "string" && ID.test(e.id) && typeof e.name === "string");
}

/** A setup from the registry (`someone/fullstack`) or a local .json file. */
export async function loadSetup(ref: string, fetcher: Fetcher): Promise<Setup> {
  if (ref.toLowerCase().endsWith(".json")) {
    const p = path.resolve(ref);
    if (!existsSync(p)) throw new Error(`Setup file not found: ${p}`);
    return validateSetup(parse(readFileSync(p, "utf8"), p), p);
  }
  const { author, id } = parseSetupRef(ref);
  let text: string;
  try { text = await fetcher(`setups/${author}/${id}.json`); } catch (e) {
    if (e instanceof NotFound) throw new Error(`There's no setup "${author}/${id}". See \`dkit setup list\`.`, { cause: e });
    throw e;
  }
  const setup = validateSetup(parse(text, `${author}/${id}`), `${author}/${id}`);
  // The file's own fields must agree with where it lives, so nobody can publish under someone else's name.
  if (setup.author.toLowerCase() !== author || setup.id !== id) throw new Error(`${author}/${id} says it is ${setup.author}/${setup.id}; not using it.`);
  return setup;
}

/** Simple search: every word must appear in the name, id, author, description, tools or stacks. */
export function searchIndex(entries: RegistryEntry[], query = ""): RegistryEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hay = (e: RegistryEntry) =>
    [e.author, e.id, e.name, e.description, ...(e.tags ?? []), ...(e.languages ?? []), ...(e.tools ?? []), ...(e.stacks ?? [])].join(" ").toLowerCase();
  return entries
    .filter((e) => words.every((w) => hay(e).includes(w)))
    .sort((a, b) => (b.likes ?? 0) - (a.likes ?? 0) || a.name.localeCompare(b.name));
}

// ── Sharing ─────────────────────────────────────────────────

/** Machine tools from the catalog that are on this computer (the starting point for sharing). */
export function installedTools(deps: DetectDeps): string[] {
  return CATALOG.filter((i) => i.kind === "machine").filter((i) => detectItem(i, deps).installed).map((i) => i.id);
}

export function makeSetup(fields: { id: string; author: string; name: string; description?: string; tags?: SetupTag[]; tools: string[]; stacks: Recipe[] }): Setup {
  const stacks = fields.stacks.map((r) => ({
    id: r.id, name: r.name, description: r.description,
    ...(r.starter ? { starter: r.starter } : {}), machine: r.machine, libraries: r.libraries,
    ...(r.pm ? { pm: r.pm } : {}), ...(r.notes?.length ? { notes: r.notes } : {}),
  }));
  return validateSetup({ format: "dkit-setup", version: 1, ...fields, description: fields.description ?? "", tags: fields.tags ?? [], stacks }, fields.id);
}

/**
 * GitHub's "create a new file" page with the setup filled in. For anyone who can't push to the
 * registry, GitHub forks it and opens a pull request: sharing needs a browser, not Git.
 */
export function shareUrl(setup: Setup, repo = REGISTRY_REPO): string {
  const file = `setups/${setup.author.toLowerCase()}/${setup.id}.json`;
  const q = new URLSearchParams({ filename: file, value: setupJson(setup) });
  return `https://github.com/${repo}/new/main?${q.toString()}`;
}

export const setupJson = (s: Setup) => JSON.stringify(s, null, 2) + "\n";
