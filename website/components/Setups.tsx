"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { copy } from "./client";
import { Logo } from "./Logo";

// ── Data from the registry ──────────────────────────────────

export const REGISTRY = "ikramawol/dkit-setups";
/**
 * The registry's files: index.json (rebuilt by its CI after every merge, and daily for 👍 and reviews)
 * and setups/<author>/<id>.json. NEXT_PUBLIC_SETUPS_BASE points somewhere else while developing.
 */
const BASE = (process.env.NEXT_PUBLIC_SETUPS_BASE ?? `https://raw.githubusercontent.com/${REGISTRY}/main`).replace(/\/+$/, "");
const DISCUSSIONS = `https://github.com/${REGISTRY}/discussions`;

export interface Review { author: string; body: string; url: string; createdAt: string }
export interface Entry {
  author: string;
  id: string;
  name: string;
  description?: string;
  tags?: string[];
  tools?: string[];
  stacks?: string[];
  languages?: string[];
  createdAt?: string;
  featured?: boolean;
  likes?: number;
  discussion?: string;
  reviewCount?: number;
  reviews?: Review[];
}
interface Stack { id: string; name: string; description?: string; machine: string[]; libraries: string[] }

// Same rules dkit uses: the author and id end up in links, so anything else is dropped.
const USER = /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){0,38}$/i;
const ID = /^[a-z0-9][a-z0-9-]{0,49}$/;
const valid = (e: Entry) => !!e && typeof e.author === "string" && USER.test(e.author) && typeof e.id === "string" && ID.test(e.id) && typeof e.name === "string";
const safeLink = (url: string | undefined, fallback: string) => (url?.startsWith(`https://github.com/${REGISTRY}/discussions/`) ? url : fallback);

/** The index, once per page load. A 404 means the registry has no index yet: nothing shared. */
function useIndex() {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    fetch(`${BASE}/index.json`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : r.status === 404 ? { setups: [] } : Promise.reject(new Error(String(r.status)))))
      .then((d: { setups?: Entry[] }) => setEntries((d.setups ?? []).filter(valid)))
      .catch(() => setFailed(true));
  }, []);
  return { entries, failed };
}

const ref = (e: Entry) => `${e.author}/${e.id}`;
const installCmd = (e: Entry) => `dkit setup install ${ref(e)}`;
const detailHref = (e: Entry) => `/setups/view/?id=${encodeURIComponent(ref(e))}`;
const avatar = (user: string, size: number) => `https://github.com/${user}.png?size=${size * 2}`;
const date = (iso?: string) => (iso ? new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "");

// ── Small pieces ────────────────────────────────────────────

function Command({ text, big = false }: { text: string; big?: boolean }) {
  return (
    <div className={`in mk-i${big ? " mk-ib" : ""}`}>
      <span><i>$</i><span>{text}</span></span>
      <button type="button" onClick={(ev) => { ev.preventDefault(); copy(text, ev.currentTarget); }}>copy</button>
    </div>
  );
}

function Tags({ e }: { e: Entry }) {
  const all = [...(e.languages ?? []).map((l) => ["lang", l]), ...(e.tags ?? []).map((t) => ["tag", t])];
  if (!all.length) return null;
  return <div className="mk-tg">{all.map(([k, v]) => <span key={k + v} className={k}>{k === "tag" ? `#${v}` : v}</span>)}</div>;
}

function ToolChips({ ids, names, limit }: { ids: string[]; names: Record<string, string>; limit?: number }) {
  const shown = limit ? ids.slice(0, limit) : ids;
  return (
    <div className="mk-t">
      {shown.map((t) => <span key={t} title={names[t] ?? t}><Logo id={t} /><small>{names[t] ?? t}</small></span>)}
      {limit && ids.length > limit && <span className="more"><small>+{ids.length - limit} more</small></span>}
    </div>
  );
}

function Card({ e, names }: { e: Entry; names: Record<string, string> }) {
  return (
    <Link href={detailHref(e)} className={`mk-c${e.featured ? " ft" : ""}`}>
      <div className="mk-h">
        {/* GitHub's public avatar for the author's username. */}
        <img src={avatar(e.author, 44)} alt="" width={44} height={44} loading="lazy" />
        <div>
          <h3>{e.name}</h3>
          <span className="mk-a">{ref(e)}</span>
        </div>
        {e.featured && <span className="mk-fb">featured</span>}
      </div>
      {e.description && <p className="mk-d">{e.description}</p>}
      <Tags e={e} />
      {!!e.tools?.length && <ToolChips ids={e.tools} names={names} limit={6} />}
      <div className="mk-m">
        <span>👍 {e.likes ?? 0}</span>
        <span>💬 {e.reviewCount ?? 0}</span>
        {!!e.stacks?.length && <span>{e.stacks.length} stack{e.stacks.length > 1 ? "s" : ""}</span>}
        {e.createdAt && <span className="dt">{date(e.createdAt)}</span>}
      </div>
      <Command text={installCmd(e)} />
    </Link>
  );
}

function Status({ failed, empty }: { failed: boolean; empty: boolean }) {
  if (failed) {
    return (
      <p className="mk-empty">
        Couldn&apos;t load the setups right now. Browse them in your terminal with <code>dkit setup list</code>, or on{" "}
        <a href={`https://github.com/${REGISTRY}`} target="_blank" rel="noreferrer">GitHub</a>.
      </p>
    );
  }
  return <p className="mk-empty">{empty ? <>No setups have been shared yet. Be the first: run <code>dkit setup share</code>.</> : "Loading setups…"}</p>;
}

// ── The marketplace ─────────────────────────────────────────

type Sort = "liked" | "new";
const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

export function SetupMarket({ toolNames }: { toolNames: Record<string, string> }) {
  const { entries, failed } = useIndex();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>("liked");
  const [langs, setLangs] = useState<string[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [tool, setTool] = useState("");

  const all = useMemo(() => entries ?? [], [entries]);
  // Only offer filters that match at least one setup.
  const options = useMemo(() => ({
    langs: [...new Set(all.flatMap((e) => e.languages ?? []))].sort(),
    tags: [...new Set(all.flatMap((e) => e.tags ?? []))].sort(),
    tools: [...new Set(all.flatMap((e) => e.tools ?? []))].sort((a, b) => (toolNames[a] ?? a).localeCompare(toolNames[b] ?? b)),
  }), [all, toolNames]);

  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const hay = (e: Entry) =>
      [e.author, e.id, e.name, e.description ?? "", ...(e.tags ?? []), ...(e.languages ?? []),
        ...(e.tools ?? []).map((t) => toolNames[t] ?? t), ...(e.stacks ?? [])].join(" ").toLowerCase();
    const bySort = sort === "new"
      ? (a: Entry, b: Entry) => (b.createdAt ?? "").localeCompare(a.createdAt ?? "")
      : (a: Entry, b: Entry) => (b.likes ?? 0) - (a.likes ?? 0) || (b.reviewCount ?? 0) - (a.reviewCount ?? 0);
    return all
      .filter((e) => words.every((w) => hay(e).includes(w)))
      .filter((e) => langs.every((l) => e.languages?.includes(l)))
      .filter((e) => tags.every((t) => e.tags?.includes(t)))
      .filter((e) => !tool || e.tools?.includes(tool))
      .sort((a, b) => bySort(a, b) || a.name.localeCompare(b.name));
  }, [all, query, sort, langs, tags, tool, toolNames]);

  const filtering = !!(query || langs.length || tags.length || tool);
  const featured = all.filter((e) => e.featured).sort((a, b) => (b.likes ?? 0) - (a.likes ?? 0));

  if (!entries || !entries.length) return <Status failed={failed} empty={!!entries} />;

  return (
    <>
      {!filtering && featured.length > 0 && (
        <div className="mk-sec">
          <h2>Featured</h2>
          <div className="mk-g">{featured.slice(0, 4).map((e) => <Card key={ref(e)} e={e} names={toolNames} />)}</div>
        </div>
      )}

      <div className="mk-sec">
        <div className="mk-bar">
          <h2>{filtering ? `${shown.length} setup${shown.length === 1 ? "" : "s"}` : "All setups"}</h2>
          <div className="mk-sort" role="tablist">
            {([["liked", "Most liked"], ["new", "Newest"]] as const).map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={sort === k} className={sort === k ? "on" : ""} onClick={() => setSort(k)}>{label}</button>
            ))}
          </div>
        </div>

        <div className="mk-f">
          <input className="mk-q" type="search" placeholder="Search by name, person, tool or stack…" value={query}
            onChange={(e) => setQuery(e.target.value)} aria-label="Search setups" />
          {options.tools.length > 0 && (
            <select className="mk-q mk-sel" value={tool} onChange={(e) => setTool(e.target.value)} aria-label="Has tool">
              <option value="">Any tool</option>
              {options.tools.map((t) => <option key={t} value={t}>Has {toolNames[t] ?? t}</option>)}
            </select>
          )}
        </div>
        {(options.langs.length > 0 || options.tags.length > 0) && (
          <div className="mk-ch">
            {options.langs.map((l) => (
              <button key={l} type="button" className={langs.includes(l) ? "on" : ""} onClick={() => setLangs(toggle(langs, l))}>{l}</button>
            ))}
            {options.langs.length > 0 && options.tags.length > 0 && <i />}
            {options.tags.map((t) => (
              <button key={t} type="button" className={tags.includes(t) ? "on" : ""} onClick={() => setTags(toggle(tags, t))}>#{t}</button>
            ))}
            {filtering && (
              <button type="button" className="clr" onClick={() => { setQuery(""); setLangs([]); setTags([]); setTool(""); }}>clear filters</button>
            )}
          </div>
        )}

        {shown.length
          ? <div className="mk-g">{shown.map((e) => <Card key={ref(e)} e={e} names={toolNames} />)}</div>
          : <p className="mk-empty">No setups match these filters.</p>}
      </div>
    </>
  );
}

// ── One setup's page ────────────────────────────────────────

export function SetupDetail({ toolNames }: { toolNames: Record<string, string> }) {
  const params = useSearchParams();
  const { entries, failed } = useIndex();
  const [stacks, setStacks] = useState<Stack[] | null>(null);

  const wanted = (params.get("id") ?? "").toLowerCase();
  const e = entries?.find((x) => ref(x).toLowerCase() === wanted);

  // The full file has each stack's libraries (the index only lists stack ids).
  useEffect(() => {
    if (!e) return;
    fetch(`${BASE}/setups/${e.author.toLowerCase()}/${e.id}.json`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((s: { stacks?: Stack[] }) => setStacks(Array.isArray(s.stacks) ? s.stacks : []))
      .catch(() => setStacks([]));
  }, [e]);

  if (!entries) return <Status failed={failed} empty={false} />;
  if (!e) {
    return (
      <div className="mk-empty">
        <p>There&apos;s no setup &ldquo;{wanted || "?"}&rdquo;. It may have been renamed or removed.</p>
        <Link className="bt" href="/setups/">← All setups</Link>
      </div>
    );
  }
  const discussion = safeLink(e.discussion, DISCUSSIONS);

  return (
    <div className="mk-dt">
      <Link className="mk-back" href="/setups/">← All setups</Link>
      <div className="mk-hero">
        <img src={avatar(e.author, 72)} alt="" width={72} height={72} />
        <div>
          {e.featured && <span className="mk-fb">featured</span>}
          <h1>{e.name}</h1>
          <p className="mk-by">
            by <a href={`https://github.com/${e.author}`} target="_blank" rel="noreferrer">{e.author}</a>
            {e.createdAt && <> · added {date(e.createdAt)}</>}
          </p>
          {e.description && <p className="mk-d">{e.description}</p>}
          <Tags e={e} />
        </div>
      </div>

      <div className="mk-use">
        <div>
          <b>Use this setup</b>
          <p>dkit shows the plan first and you tick what to install. Only tools from dkit&apos;s catalog, never scripts.</p>
          <Command text={installCmd(e)} big />
          <p className="mk-small">No dkit yet? <Link href="/docs/setup/">Install it in one command</Link>.</p>
        </div>
        <div className="mk-stat">
          <a href={discussion} target="_blank" rel="noreferrer"><b>👍 {e.likes ?? 0}</b><small>like it on GitHub</small></a>
          <a href={discussion} target="_blank" rel="noreferrer"><b>💬 {e.reviewCount ?? 0}</b><small>reviews</small></a>
        </div>
      </div>

      {!!e.tools?.length && (
        <div className="mk-sec">
          <h2>Tools <span className="mu">{e.tools.length}</span></h2>
          <ToolChips ids={e.tools} names={toolNames} />
        </div>
      )}

      {(stacks?.length ?? 0) > 0 && (
        <div className="mk-sec">
          <h2>Stacks <span className="mu">{stacks!.length}</span></h2>
          <p className="mk-small">Saved to your stacks when you install the setup. Start a project with <code>dkit stack install &lt;id&gt; --project my-app</code>.</p>
          <div className="mk-stk">
            {stacks!.map((s) => (
              <div key={s.id}>
                <b>{s.name}</b> <code>{s.id}</code>
                {s.description && <p className="mk-d">{s.description}</p>}
                <ToolChips ids={[...(s.machine ?? []), ...(s.libraries ?? [])]} names={toolNames} />
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="mk-sec">
        <div className="mk-bar">
          <h2>Reviews <span className="mu">{e.reviewCount ?? 0}</span></h2>
          <a className="bt" href={discussion} target="_blank" rel="noreferrer">Write a review →</a>
        </div>
        {e.reviews?.length ? (
          <div className="mk-rv">
            {e.reviews.filter((r) => USER.test(r.author)).map((r) => (
              <a key={r.url} href={safeLink(r.url, discussion)} target="_blank" rel="noreferrer">
                <img src={avatar(r.author, 28)} alt="" width={28} height={28} loading="lazy" />
                <div>
                  <b>{r.author}</b> <span className="mu">{date(r.createdAt)}</span>
                  <p>{r.body}</p>
                </div>
              </a>
            ))}
            {(e.reviewCount ?? 0) > e.reviews.length && (
              <a className="bt" href={discussion} target="_blank" rel="noreferrer">Read all {e.reviewCount} reviews →</a>
            )}
          </div>
        ) : (
          <p className="mk-empty">No reviews yet. Tried it? Tell others how it went.</p>
        )}
      </div>
    </div>
  );
}
