import { FAMILIES, type FamilyProfile } from "@/lib/families";
import { env } from "@/lib/env";
import { Page } from "../ui";
import { RiskBadge } from "./shared";

export const dynamic = "force-dynamic";
export const metadata = { title: "Anchorline pilot · Family portfolios" };

/**
 * Overview of the 14 families: name, risk style and goal only. No amounts and no profit or loss for any family:
 * those appear only on each family's own page (/family/N), which shows only that family's numbers.
 */
function Card({ f }: { f: FamilyProfile }) {
  return (
    <a href={`/family/${f.id}`} className="fam">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
        <b style={{ fontSize: 16 }}>{f.name}</b>
        <RiskBadge risk={f.risk} />
      </div>
      <div style={{ fontSize: 14, color: "var(--muted)", marginTop: 8 }}>Goal: {f.goal}</div>
      <div className="more">Open this family&apos;s page →</div>
    </a>
  );
}

export default function Families() {
  const dryRun = (() => { try { return env.dryRun; } catch { return false; } })();
  return (
    <Page active="family" dryRun={dryRun} kicker="14 client families" title="Family portfolios"
      subtitle={<>Illustrative profiles: the brief names no families, so these are fictional examples. All 14 share one paper account, and each trade is split between the families whose preferences allow it. Each family&apos;s amounts, gains and losses are on its own page only.</>}
      heroStats={[{ label: "Families", value: FAMILIES.length }]}>
      <div className="fam-grid">{FAMILIES.map((f) => <Card key={f.id} f={f} />)}</div>
    </Page>
  );
}
