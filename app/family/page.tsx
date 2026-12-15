import { loadDashboard } from "@/lib/dashboard";
import { parseFamilies, familyView, sellReasonText, type FamilyView } from "@/lib/families";
import { Page, money, pct, ist, tone } from "../ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Anchorline pilot · Family portfolios" };

function Bar({ invested, cash }: { invested: number; cash: number }) {
  const total = invested + cash || 1;
  const w = Math.max(0, Math.min(100, (invested / total) * 100));
  return (
    <div title={`Invested ${w.toFixed(0)}%, cash ${(100 - w).toFixed(0)}%`} style={{ display: "flex", height: 8, borderRadius: 4, overflow: "hidden", background: "#e9e7df", margin: "6px 0 2px" }}>
      <div style={{ width: `${w}%`, background: "#2f6fb0" }} />
    </div>
  );
}

function Card({ v }: { v: FamilyView }) {
  const lossLine = v.biggestLoss
    ? <>Biggest loss: <b style={{ color: tone(v.biggestLoss.amount) }}>{money(v.biggestLoss.amount, 2)}</b> on {v.biggestLoss.symbol} ({v.biggestLoss.open ? "still held" : "sold"})</>
    : <>No losses so far.</>;
  return (
    <a href={`/family/${v.family.id}`} style={{ textDecoration: "none", color: "inherit" }}>
      <div style={{ background: "#fff", border: "1px solid #e6e4dc", borderRadius: 10, padding: "12px 14px", height: "100%" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
          <b style={{ fontSize: 16 }}>{v.family.name}</b>
          <span style={{ fontSize: 12, color: "#666" }}>{(v.family.share * 100).toFixed(2)}% share</span>
        </div>
        <div style={{ fontSize: 24, fontWeight: 700, marginTop: 4 }}>{money(v.value)}</div>
        <div style={{ fontSize: 13, color: tone(v.gain) }}>
          {v.gain >= 0 ? "Up" : "Down"} {money(Math.abs(v.gain), 2)} ({pct(v.gainPct)}) from {money(v.start)}
        </div>
        <Bar invested={v.invested} cash={v.cash} />
        <div style={{ fontSize: 12, color: "#555" }}>Invested {money(v.invested)} · Cash {money(v.cash)}</div>
        <div style={{ fontSize: 13, marginTop: 8 }}>
          <div style={{ color: "#555", fontSize: 12, textTransform: "uppercase", letterSpacing: 0.3 }}>Invested in</div>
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
        <div style={{ fontSize: 12, marginTop: 6, color: "#555" }}>{lossLine}</div>
        {v.sold[0] ? <div style={{ fontSize: 12, marginTop: 2, color: "#555" }}>Last sale: {v.sold[0].symbol}, {v.sold[0].why}</div> : null}
        <div style={{ fontSize: 12, marginTop: 8, color: "#2f6fb0" }}>Open full portfolio →</div>
      </div>
    </a>
  );
}

export default async function Families() {
  const d = await loadDashboard();
  const { families, assumption } = parseFamilies(process.env.FAMILY_SHARES);
  const views = families.map((f) => familyView(f, d, sellReasonText));
  return (
    <Page title="Family portfolios" subtitle={<>Updated {ist(d.asOf)} IST · practice money (Alpaca paper account), not real money · {assumption}</>}>
      <p style={{ fontSize: 14, marginTop: 0 }}>
        All 14 families share one pooled portfolio; every figure on a card is that family&apos;s share of it. Each point of contact can be sent their own
        page (for example <a href="/family/1">/family/1</a>), which shows only their family.
      </p>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(250px, 1fr))", gap: 12 }}>
        {views.map((v) => <Card key={v.family.id} v={v} />)}
      </div>
    </Page>
  );
}
