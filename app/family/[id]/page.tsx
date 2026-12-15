import { notFound } from "next/navigation";
import { loadDashboard } from "@/lib/dashboard";
import { parseFamilies, familyView, sellReasonText } from "@/lib/families";
import { Page, Stats, Section, Table, Link, money, pct, ist, tone } from "../../ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Anchorline pilot · Your family's portfolio" };

/** One family's own view: only its own share, nothing about the other families. */
export default async function FamilyPortfolio({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { families, assumption } = parseFamilies(process.env.FAMILY_SHARES);
  const f = families.find((x) => String(x.id) === id);
  if (!f) notFound();
  const d = await loadDashboard();
  const v = familyView(f, d, sellReasonText);
  const plain = [
    ...v.bought.map((b) => ({ when: b.date, text: `Bought ${b.shares} shares of ${b.symbol} at ${money(b.price, 2)} for ${money(b.amount, 2)}, because: ${b.why}` })),
    ...v.sold.map((s) => ({ when: s.date, text: `Sold ${s.shares} shares of ${s.symbol} at ${money(s.price, 2)} for ${money(s.amount, 2)}: ${s.pnl >= 0 ? "a gain" : "a loss"} of ${money(Math.abs(s.pnl), 2)} (${s.why}).` })),
  ].sort((a, b) => b.when.localeCompare(a.when)).slice(0, 10);

  return (
    <Page title={`${v.family.name}: your portfolio`} subtitle={<>Updated {ist(d.asOf)} IST · practice money (Alpaca paper account), not real money · {assumption}</>}>
      <Stats items={[
        { label: "Your money now", value: money(v.value, 2), note: `started with ${money(v.start, 2)}` },
        { label: v.gain >= 0 ? "Gain" : "Loss", value: money(v.gain, 2), color: tone(v.gain), note: pct(v.gainPct) },
        { label: "Invested", value: money(v.invested, 2), note: `${v.investedPct.toFixed(0)}% of your money` },
        { label: "Cash", value: money(v.cash, 2), note: "not invested right now" },
        { label: "Profit or loss taken", value: money(v.realised, 2), color: tone(v.realised), note: "from stocks already sold" },
        { label: "On paper", value: money(v.unrealised, 2), color: tone(v.unrealised), note: "on stocks still held" },
      ]} />

      <Section title="Where your money is invested" note="Your share of each stock the portfolio holds. Every stock has an automatic stop-loss at the broker and is sold within 3 trading days.">
        <Table head={["Stock", "Your shares", "Bought at", "Worth now", "Gain / loss", "Bought on", "Will be sold by", "Why it was bought"]} empty="Nothing invested right now. All your money is in cash."
          rows={v.holdings.map((h) => [<b key="s">{h.symbol}</b>, h.shares, money(h.boughtAt, 2), money(h.value, 2),
            <span key="p" style={{ color: tone(h.pnl) }}>{money(h.pnl, 2)} ({pct(h.pnlPct)})</span>, h.buyDay ?? "–", h.sellBy ?? "–",
            <Link key="l" href={h.url}>{(h.why ?? "–").slice(0, 140)}</Link>])} />
      </Section>

      <Section title="What was bought with your funds">
        <Table head={["Date", "Stock", "Your shares", "Price", "Your amount", "Now", "Why"]} empty="Nothing bought yet."
          rows={v.bought.map((b) => [b.date, <b key="s">{b.symbol}</b>, b.shares, money(b.price, 2), money(b.amount, 2), b.status === "closed" ? "sold" : "held",
            <Link key="l" href={b.url}>{b.why.slice(0, 140)}</Link>])} />
      </Section>

      <Section title="What was sold from your funds">
        <Table head={["Date", "Stock", "Your shares", "Sold at", "You received", "Gain / loss", "Why it was sold"]} empty="Nothing sold yet."
          rows={v.sold.map((s) => [s.date, <b key="s">{s.symbol}</b>, s.shares, money(s.price, 2), money(s.amount, 2),
            <span key="p" style={{ color: tone(s.pnl) }}>{money(s.pnl, 2)} ({pct(s.pnlPct)})</span>, s.why])} />
      </Section>

      <Section title="Losses">
        <div style={{ fontSize: 15 }}>
          {v.biggestLoss
            ? <>Your biggest loss is <b style={{ color: tone(v.biggestLoss.amount) }}>{money(v.biggestLoss.amount, 2)}</b> on {v.biggestLoss.symbol} ({v.biggestLoss.open ? "still held, so this can still change" : "already sold"}).
              {" "}Total losses: {money([...v.sold.filter((s) => s.pnl < 0).map((s) => s.pnl), ...v.holdings.filter((h) => h.pnl < 0).map((h) => h.pnl)].reduce((a, x) => a + x, 0), 2)}.</>
            : <>No losses so far.</>}
          {" "}A single stock can lose at most about 3% before it is sold automatically.
        </div>
      </Section>

      <Section title="Recent activity in plain words">
        {plain.length ? <ul style={{ margin: 0, paddingLeft: 20, fontSize: 14 }}>{plain.map((p, i) => <li key={i}><span style={{ color: "#666" }}>{p.when}</span> · {p.text}</li>)}</ul>
          : <div style={{ color: "#777", fontSize: 14 }}>No activity yet.</div>}
      </Section>

      <div style={{ fontSize: 13 }}><a href="/family">← All family portfolios</a></div>
    </Page>
  );
}
