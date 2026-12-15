import { loadDashboard } from "@/lib/dashboard";
import { familyViews, sellReasonText, PROFILES_NOTE, CATEGORY_LABEL, type FamilyView } from "@/lib/families";
import { Page, money, pct, ist, tone, tickerFrom } from "../ui";
import { RiskBadge, LimitLine, InvestBar } from "./shared";

export const dynamic = "force-dynamic";
export const metadata = { title: "Anchorline pilot · Family portfolios" };

function Card({ v }: { v: FamilyView }) {
  const f = v.family;
  const prefs = [...f.excludes.map((c) => CATEGORY_LABEL[c]), ...(f.minPrice ? [`stocks under $${f.minPrice}`] : [])];
  return (
    <a href={`/family/${f.id}`} className="fam">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
        <b style={{ fontSize: 16 }}>{f.name}</b>
        <RiskBadge risk={f.risk} />
      </div>
      <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>{f.goal} · {f.horizon}</div>
      <div className="val">{money(v.value)}</div>
      <div style={{ fontSize: 13, color: tone(v.gain) }}>
        {v.gain >= 0 ? "Up" : "Down"} {money(Math.abs(v.gain), 2)} ({pct(v.gainPct)}) from {money(v.start)}
      </div>
      <div style={{ fontSize: 12, marginTop: 2 }}><LimitLine v={v} /></div>
      <InvestBar invested={v.invested} cash={v.cash} />
      <div style={{ fontSize: 12, color: "var(--muted)" }}>Invested {money(v.invested)} ({v.investedPct.toFixed(0)}%) · Cash {money(v.cash)}</div>
      <div className="mini-label">Invested in</div>
      {v.holdings.length ? v.holdings.map((h) => (
        <div key={h.symbol} className="row">
          <span>{h.symbol} <span style={{ color: "var(--faint)" }}>{h.shares} sh</span></span>
          <span>{money(h.value)} <span style={{ color: tone(h.pnl) }}>{money(h.pnl, 2)}</span></span>
        </div>
      )) : <div style={{ color: "var(--faint)", fontSize: 13 }}>Nothing right now, all cash.</div>}
      <div className="mini-label">Activity</div>
      <div style={{ fontSize: 13, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4 }}>
        <div>Bought <b>{v.bought.length}</b></div>
        <div>Sold <b>{v.sold.length}</b></div>
        <div>Taken <b style={{ color: tone(v.realised) }}>{money(v.realised, 2)}</b></div>
        <div>On paper <b style={{ color: tone(v.unrealised) }}>{money(v.unrealised, 2)}</b></div>
      </div>
      <div style={{ fontSize: 12, marginTop: 8, color: "var(--muted)" }}>
        {v.biggestLoss ? <>Biggest loss <b style={{ color: tone(v.biggestLoss.amount) }}>{money(v.biggestLoss.amount, 2)}</b> on {v.biggestLoss.symbol} ({v.biggestLoss.open ? "still held" : "sold"})</> : "No losses so far."}
      </div>
      <div style={{ fontSize: 12, marginTop: 2, color: "var(--muted)" }}>
        {prefs.length ? <>Avoids {prefs.join(", ")}{v.skipped.length ? ` · skipped ${v.skipped.length}` : ""}</> : "No restrictions"}
      </div>
      <div className="more">Open portfolio →</div>
    </a>
  );
}

export default async function Families() {
  const d = await loadDashboard();
  const { views, overflow } = familyViews(d, sellReasonText);
  const total = views.reduce((a, v) => a + v.value, 0);
  const up = views.filter((v) => v.gain > 0).length;
  const near = views.filter((v) => v.limit.status !== "ok").length;
  return (
    <Page active="family" dryRun={d.dryRun} kicker={`14 client families · updated ${ist(d.asOf)} IST`} title="Family portfolios"
      subtitle={<>{PROFILES_NOTE} Each point of contact can be sent their own page, which shows only their family.</>}
      heroStats={[
        { label: "Families", value: 14 },
        { label: "In profit", value: `${up} / 14`, soft: true },
        { label: "Near or past loss limit", value: near, soft: true, color: near ? "var(--warn)" : undefined },
      ]}
      ticker={tickerFrom(d)}>
      <div className="fam-grid">{views.map((v) => <Card key={v.family.id} v={v} />)}</div>
      <p style={{ fontSize: 12, color: "var(--faint)", marginTop: 14 }}>
        Check: the 14 families together hold {money(total, 2)}; the account shows {money(d.equity, 2)} (small differences come from rounding and orders in flight).
        {overflow.length ? ` Some families were already fully invested, so part of ${overflow.join(", ")} went to families that would normally skip it (shown on their pages).` : ""}
      </p>
    </Page>
  );
}
