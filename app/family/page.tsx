import { loadDashboard } from "@/lib/dashboard";
import { familyViews, sellReasonText, PROFILES_NOTE, CATEGORY_LABEL, type FamilyView } from "@/lib/families";
import { Page, money, pct, ist, tone } from "../ui";
import { RiskBadge, LimitLine, InvestBar } from "./shared";

export const dynamic = "force-dynamic";
export const metadata = { title: "Anchorline pilot · Family portfolios" };

function Card({ v }: { v: FamilyView }) {
  const f = v.family;
  const prefs = [...f.excludes.map((c) => CATEGORY_LABEL[c]), ...(f.minPrice ? [`stocks under $${f.minPrice}`] : [])];
  return (
    <a href={`/family/${f.id}`} style={{ textDecoration: "none", color: "inherit" }}>
      <div style={{ background: "#fff", border: "1px solid #e6e4dc", borderRadius: 10, padding: "12px 14px", height: "100%", boxSizing: "border-box" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
          <b style={{ fontSize: 16 }}>{f.name}</b>
          <RiskBadge risk={f.risk} />
        </div>
        <div style={{ fontSize: 12, color: "#555", marginTop: 2 }}>Goal: {f.goal} · {f.horizon}</div>
        <div style={{ fontSize: 24, fontWeight: 700, marginTop: 6 }}>{money(v.value)}</div>
        <div style={{ fontSize: 13, color: tone(v.gain) }}>
          {v.gain >= 0 ? "Up" : "Down"} {money(Math.abs(v.gain), 2)} ({pct(v.gainPct)}) from {money(v.start)}
        </div>
        <div style={{ fontSize: 12, marginTop: 2 }}><LimitLine v={v} /></div>
        <InvestBar invested={v.invested} cash={v.cash} />
        <div style={{ fontSize: 12, color: "#555" }}>Invested {money(v.invested)} ({v.investedPct.toFixed(0)}%) · Cash {money(v.cash)}</div>
        <div style={{ fontSize: 13, marginTop: 8 }}>
          <div style={{ color: "#555", fontSize: 11, textTransform: "uppercase", letterSpacing: 0.3 }}>Invested in</div>
          {v.holdings.length ? v.holdings.map((h) => (
            <div key={h.symbol} style={{ display: "flex", justifyContent: "space-between" }}>
              <span>{h.symbol} <span style={{ color: "#777" }}>({h.shares} sh)</span></span>
              <span>{money(h.value)} <span style={{ color: tone(h.pnl) }}>{money(h.pnl, 2)}</span></span>
            </div>
          )) : <div style={{ color: "#777" }}>Nothing right now, all cash.</div>}
        </div>
        <div style={{ fontSize: 13, marginTop: 8, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4 }}>
          <div>Bought: <b>{v.bought.length}</b></div>
          <div>Sold: <b>{v.sold.length}</b></div>
          <div>Profit taken: <b style={{ color: tone(v.realised) }}>{money(v.realised, 2)}</b></div>
          <div>On paper: <b style={{ color: tone(v.unrealised) }}>{money(v.unrealised, 2)}</b></div>
        </div>
        <div style={{ fontSize: 12, marginTop: 6, color: "#555" }}>
          {v.biggestLoss ? <>Biggest loss: <b style={{ color: tone(v.biggestLoss.amount) }}>{money(v.biggestLoss.amount, 2)}</b> on {v.biggestLoss.symbol} ({v.biggestLoss.open ? "still held" : "sold"})</> : "No losses so far."}
        </div>
        <div style={{ fontSize: 12, marginTop: 2, color: "#555" }}>
          {prefs.length ? <>Avoids {prefs.join(", ")}{v.skipped.length ? ` · skipped ${v.skipped.length} trade${v.skipped.length === 1 ? "" : "s"}` : ""}</> : "No restrictions"}
        </div>
        <div style={{ fontSize: 12, marginTop: 8, color: "#2f6fb0" }}>Open full portfolio →</div>
      </div>
    </a>
  );
}

export default async function Families() {
  const d = await loadDashboard();
  const { views, overflow } = familyViews(d, sellReasonText);
  const total = views.reduce((a, v) => a + v.value, 0);
  return (
    <Page title="Family portfolios" subtitle={<>Updated {ist(d.asOf)} IST · practice money (Alpaca paper account), not real money</>}>
      <p style={{ fontSize: 14, marginTop: 0 }}>{PROFILES_NOTE} Each point of contact can be sent their own page (for example <a href="/family/1">/family/1</a>), which shows only their family.</p>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: 12 }}>
        {views.map((v) => <Card key={v.family.id} v={v} />)}
      </div>
      <p style={{ fontSize: 12, color: "#666", marginTop: 12 }}>
        Check: the 14 families together hold {money(total, 2)}; the account shows {money(d.equity, 2)} (small differences come from rounding and orders in flight).
        {overflow.length ? ` Some families were already fully invested, so part of ${overflow.join(", ")} went to families that would normally skip it (shown on their pages).` : ""}
      </p>
    </Page>
  );
}
