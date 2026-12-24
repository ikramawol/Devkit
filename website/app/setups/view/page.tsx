import { Suspense } from "react";
import type { Metadata } from "next";
import { LogoSprite } from "@/components/Logo";
import { Footer, Nav } from "@/components/SiteChrome";
import { SetupDetail } from "@/components/Setups";
import { logoIds, toolNames } from "../names";

export const metadata: Metadata = { title: "Community setup" };

/**
 * One setup: /setups/view/?id=<author>/<id>. The site is static, so this page reads the setup
 * from the registry in the browser; new setups work without rebuilding the site.
 */
export default function SetupPage() {
  return (
    <>
      <div className="w">
        <Nav active="setups" />
        <LogoSprite ids={logoIds} />
        <section className="sec mk">
          <Suspense fallback={<p className="mk-empty">Loading setup…</p>}>
            <SetupDetail toolNames={toolNames} />
          </Suspense>
        </section>
      </div>
      <Footer />
    </>
  );
}
