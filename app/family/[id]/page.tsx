import { notFound } from "next/navigation";
import { loadDashboard } from "@/lib/dashboard";
import { familyViews, sellReasonText, CATEGORY_LABEL } from "@/lib/families";
import { familyForRequest, familyTokens } from "@/lib/familyAccess";
import { Page, Stats, Section, Table, NewsLink, Clamp, day, money, pct, ist, tone } from "../../ui";
import { RiskBadge, LimitLine } from "../shared";

export const dynamic = "force-dynamic";
export const metadata = { title: "Anchorline pilot · Your family's portfolio" };

/** One family's own view: only its own slice, nothing about the other families. */
export default async function FamilyPortfolio({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ k?: string | string[] }> }) {
  const [{ id }, { k }] = await Promise.all([params, searchParams]);
  // Only with this family's own access key; anything else looks exactly like a page that does not exist.
  const f = familyForRequest(id, k, await familyTokens());
  if (!f) notFound();
  const d = await loadDashboard();
  const v = familyViews(d, sellReasonText).views.find((x) => x.family.id === f.id)!;
  const prefs = [...f.excludes.map((c) => CATEGORY_LABEL[c]), ...(f.minPrice ? [`stocks priced under $${f.minPrice}`] : [])];
  const plain = [
    ...v.bought.map((b) => ({ when: b.date, text: `Bought ${b.shares} shares of ${b.symbol} at ${money(b.price, 2)} for ${money(b.amount, 2)}, because: ${b.why}` })),
    ...v.sold.map((s) => ({ when: s.date, text: `Sold ${s.shares} shares of ${s.symbol} at ${money(s.price, 2)} for ${money(s.amount, 2)}: ${s.pnl >= 0 ? "a gain" : "a loss"} of ${money(Math.abs(s.pnl), 2)} (${s.why}).` })),
    ...v.skipped.map((s) => ({ when: "", text: `Did not buy ${s.symbol}: your family avoids ${s.reason}.` })),
  ].sort((a, b) => b.when.localeCompare(a.when)).slice(0, 14);

  return (
    <Page active="family" dryRun={d.dryRun} kicker={`Your family's portfolio · updated ${ist(d.asOf)} IST`} title={f.name}
      subtitle={<>{f.goal}, over {f.horizon}. Practice money (Alpaca paper account), not real money. Illustrative family profile: the brief gives no family details.</>}
      hero={<div style={{ marginTop: 14 }}><RiskBadge risk={f.risk} /></div>}
      heroStats={[
        { label: "Your money now", value: money(v.value) },
        { label: v.gain >= 0 ? "Gain" : "Loss", value: `${money(v.gain, 2)} (${pct(v.gainPct)})`, color: tone(v.gain) },
        { label: "Invested", value: `${v.investedPct.toFixed(0)}%`, soft: true },
      ]}
      ticker={[
        { label: "Committed", value: money(f.capital) },
        { label: "Value", value: money(v.value, 2) },
        { label: "Gain / loss", value: <span style={{ color: tone(v.gain) }}>{money(v.gain, 2)}</span> },
        { label: "Loss limit", value: `${f.lossLimitPct}%` },
        { label: "Holdings", value: v.holdings.length },
        { label: "Bought", value: v.bought.length },
        { label: "Sold", value: v.sold.length },
        { label: "Skipped", value: v.skipped.length },
        { label: "Cash", value: money(v.cash) },
      ]}>
      <div className="cols-2" style={{ marginBottom: 14 }}>
      <Section title="Your family's profile">
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 8, fontSize: 14 }}>
          <div>Risk appetite: <RiskBadge risk={f.risk} /></div>
          <div>Goal: <b>{f.goal}</b></div>
          <div>Time horizon: <b>{f.horizon}</b></div>
          <div>Point of contact: <b>{f.poc}</b></div>
          <div>Committed to the pilot: <b>{money(f.capital)}</b></div>
          <div>Loss you can tolerate: <b>{f.lossLimitPct}%</b> ({money((f.capital * f.lossLimitPct) / 100)})</div>
          <div style={{ gridColumn: "1 / -1" }}>Does not invest in: <b>{prefs.length ? prefs.join(", ") : "no restrictions"}</b></div>
        </div>
      </Section>
      <Section title="Losses">
        <div style={{ fontSize: 15 }}>
          {v.biggestLoss
            ? <>Your biggest loss is <b style={{ color: tone(v.biggestLoss.amount) }}>{money(v.biggestLoss.amount, 2)}</b> on {v.biggestLoss.symbol} ({v.biggestLoss.open ? "still held, so this can still change" : "already sold"}).
              {" "}Total losses: {money([...v.sold.filter((s) => s.pnl < 0).map((s) => s.pnl), ...v.holdings.filter((h) => h.pnl < 0).map((h) => h.pnl)].reduce((a, x) => a + x, 0), 2)}.</>
            : <>No losses so far.</>}
          {" "}<LimitLine v={v} />. A single stock is sold automatically if it falls to its stop-loss, set 3% below the order price (usually 1.5–3% below the price paid).
        </div>
      </Section>
      </div>

      <Stats items={[
        { label: "Your money now", value: money(v.value, 2), note: `started with ${money(v.start, 2)}` },
        { label: v.gain >= 0 ? "Gain" : "Loss", value: money(v.gain, 2), color: tone(v.gain), note: <LimitLine v={v} /> },
        { label: "Invested", value: money(v.invested, 2), note: `${v.investedPct.toFixed(0)}% of your money` },
        { label: "Cash", value: money(v.cash, 2), note: "not invested right now" },
        { label: "Profit or loss taken", value: money(v.realised, 2), color: tone(v.realised), note: "from stocks already sold" },
        { label: "On paper", value: money(v.unrealised, 2), color: tone(v.unrealised), note: "on stocks still held" },
      ]} />

      <Section title="Where your money is invested" note="Your slice of each stock the pilot holds. Every stock has an automatic stop-loss at the broker and is sold within 3 trading days.">
        <Table head={["Stock", "Industry", "Your shares", "Bought at", "Worth now", "Gain / loss", "Bought on", "Will be sold by", "Why it was bought"]} empty="Nothing invested right now. All your money is in cash."
          rows={v.holdings.map((h) => [<b key="s">{h.symbol}</b>, h.sector ?? "–", h.shares, money(h.boughtAt, 2), money(h.value, 2),
            <span key="p" style={{ color: tone(h.pnl) }}>{money(h.pnl, 2)} ({pct(h.pnlPct)})</span>, day(h.buyDay), day(h.sellBy),
            <span key="l"><NewsLink url={h.url}><Clamp text={h.why} /></NewsLink>{h.overflow ? " (held temporarily: other families were fully invested)" : ""}</span>])} />
      </Section>

      <Section title="What was bought with your funds">
        <Table head={["Date", "Stock", "Your shares", "Price", "Your amount", "Now", "Why"]} empty="Nothing bought for your family yet."
          rows={v.bought.map((b) => [day(b.date), <b key="s">{b.symbol}</b>, b.shares, money(b.price, 2), money(b.amount, 2), b.status === "closed" ? "sold" : "held",
            <NewsLink key="l" url={b.url}><Clamp text={b.why} /></NewsLink>])} />
      </Section>

      <Section title="What was sold from your funds">
        <Table head={["Date", "Stock", "Your shares", "Sold at", "You received", "Gain / loss", "Why it was sold"]} empty="Nothing sold yet."
          rows={v.sold.map((s) => [day(s.date), <b key="s">{s.symbol}</b>, s.shares, money(s.price, 2), money(s.amount, 2),
            <span key="p" style={{ color: tone(s.pnl) }}>{money(s.pnl, 2)} ({pct(s.pnlPct)})</span>, s.why])} />
      </Section>

      <div className="cols-2" style={{ marginBottom: 14 }}>
      <Section title="Trades your family skipped" note="Stocks the pilot bought that were kept out of your portfolio because of your preferences.">
        <Table head={["Stock", "Why it was skipped"]} empty="None: every trade so far matched your preferences."
          rows={v.skipped.map((s) => [<b key="s">{s.symbol}</b>, `you avoid ${s.reason}`])} />
      </Section>
      <Section title="Recent activity in plain words">
        {plain.length ? <ul style={{ margin: 0, paddingLeft: 20, fontSize: 14 }}>{plain.map((p, i) => <li key={i}>{p.when ? <span style={{ color: "var(--faint)" }}>{day(p.when)} · </span> : null}{p.text}</li>)}</ul>
          : <div className="empty">No activity yet.</div>}
      </Section>
      </div>
      <div style={{ fontSize: 13, marginTop: 6 }}><a href="/family">← About the family portfolios</a></div>
    </Page>
  );
}
