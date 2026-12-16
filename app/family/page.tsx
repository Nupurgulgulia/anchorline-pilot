import { FAMILIES } from "@/lib/families";
import { env } from "@/lib/env";
import { familyPath, familyTokens, REPRESENTATIVE_FAMILY_ID } from "@/lib/familyAccess";
import { Page, Section, money } from "../ui";
import { RiskBadge } from "./shared";

export const dynamic = "force-dynamic";
export const metadata = { title: "Anchorline pilot · Family portfolios" };

/**
 * About the 14 families: a short explanation and totals only. No family's holdings, amounts or profit and loss, and no
 * links to the other families' pages (each opens only with its own key). One representative family is linked so its
 * page can be opened.
 */
export default async function Families() {
  const dryRun = (() => { try { return env.dryRun; } catch { return false; } })();
  const tokens = await familyTokens();
  const rep = FAMILIES.find((f) => f.id === REPRESENTATIVE_FAMILY_ID)!;
  const total = FAMILIES.reduce((a, f) => a + f.capital, 0);
  const styles = [...new Set(FAMILIES.map((f) => f.risk))];
  return (
    <Page active="family" dryRun={dryRun} kicker="14 client families" title="Family portfolios"
      subtitle={<>Illustrative profiles: the brief names no families, so these are fictional examples. All 14 share one paper account, and each trade is split between the families whose preferences allow it, in proportion to the money they committed.</>}
      heroStats={[{ label: "Families", value: FAMILIES.length }, { label: "Committed in total", value: money(total) }, { label: "Risk styles", value: styles.length }]}>
      <Section title="Each family sees only its own page">
        <div style={{ fontSize: 15, lineHeight: 1.6 }}>
          Every family has its own page with its own holdings, purchases, sales, gains and losses, and nothing about the other
          families. Each family receives its own link; the pages are not listed here and cannot be guessed. No login is needed.
        </div>
      </Section>
      <Section title="Example: one family's page">
        <a href={familyPath(rep.id, tokens)} className="fam" style={{ display: "block", maxWidth: 520 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
            <b style={{ fontSize: 16 }}>{rep.name}</b>
            <RiskBadge risk={rep.risk} />
          </div>
          <div style={{ fontSize: 14, color: "var(--muted)", marginTop: 8 }}>Goal: {rep.goal}</div>
          <div className="more">Open this family&apos;s page →</div>
        </a>
      </Section>
    </Page>
  );
}
