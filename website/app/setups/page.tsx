import Link from "next/link";
import type { Metadata } from "next";
import { LogoSprite } from "@/components/Logo";
import { Footer, Nav } from "@/components/SiteChrome";
import { SetupMarket } from "@/components/Setups";
import { logoIds, toolNames } from "./names";

export const metadata: Metadata = {
  title: "Community setups",
  description: "Developer setups shared by the dkit community. Install one with a single command, or share yours.",
};

export default function SetupsPage() {
  return (
    <>
      <div className="w">
        <Nav active="setups" />
        <LogoSprite ids={logoIds} />
        <section className="sec mk">
          <div className="ey"># community setups</div>
          <h1>Install someone&apos;s whole setup <em>in one command.</em></h1>
          <p className="sub">
            Setups shared by other developers: the tools they use and the stacks they start projects with.
            You pick what to install. A setup can only hold tools from dkit&apos;s catalog, never scripts,
            settings or personal details.
          </p>
          <div className="stp mk-st">
            <div><i>01</i><b>Find one</b><p>Browse below, or run <code>dkit setup list</code>.</p></div>
            <div><i>02</i><b>Install it</b><p>Copy its command. dkit shows the plan and you tick what to keep.</p></div>
            <div><i>03</i><b>Like and review</b><p>👍 and comment on GitHub so others know what works.</p></div>
          </div>

          <SetupMarket toolNames={toolNames} />

          <div className="mk-share">
            <div>
              <div className="ey"># share yours</div>
              <h2>Your setup could help someone tomorrow.</h2>
              <p>
                One command picks your tools and stacks, shows you the exact file, and opens a pull request.
                No Git needed, and nothing personal is shared: no settings, names, emails or paths.
              </p>
            </div>
            <div>
              <div className="in mk-i mk-ib"><span><i>$</i><span>dkit setup share</span></span></div>
              <Link className="bt" href="/docs/setups/">How sharing works →</Link>
            </div>
          </div>
        </section>
      </div>
      <Footer />
    </>
  );
}
