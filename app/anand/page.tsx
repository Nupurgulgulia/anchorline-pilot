import { loadDashboard } from "@/lib/dashboard";
import { Page, Stats, Section, Table, ValueChart, Clamp, day, money, pct, ist, tone, tickerFrom } from "../ui";
import { bestWorst } from "@/lib/format";
import { healthLine } from "@/lib/health";

export const dynamic = "force-dynamic";
export const metadata = { title: "Anchorline pilot · Mr Anand" };

export default async function Anand() {
  const d = await loadDashboard();
  const health = healthLine(d);
  const beat = d.spyPct === null ? null : d.portfolioPct - d.spyPct;
  const decided = d.wins + d.losses;
  const winRate = decided ? (d.wins / decided) * 100 : null;
  const today = d.costByDay[0];
  const bw = bestWorst(d.closed as never[]);
  const rulesVersion = d.rules?.version ?? 1;
  return (
    <Page active="anand" dryRun={d.dryRun} kicker={`Summary for Mr Anand · as of ${ist(d.asOf)} IST`} title="How the pilot is doing"
      subtitle="The whole portfolio at a glance: value, how it compares with the S&P 500, and what has been traded."
      heroStats={[
        { label: "Since start", value: pct(d.portfolioPct), color: tone(d.portfolioPct) },
        { label: "S&P 500 since start", value: pct(d.spyPct), soft: true },
        { label: "vs S&P 500", value: beat === null ? "–" : `${beat > 0 ? "+" : ""}${beat.toFixed(2)} pts`, color: tone(beat), soft: true },
      ]}
      ticker={tickerFrom(d)}>
      <Stats four items={[
        { label: "Portfolio value", value: money(d.equity), note: `started with ${money(d.startEquity)}`, variant: "violet" },
        { label: "Completed trades", value: `${d.closed.length} of ${d.completedTarget}`, note: winRate === null ? "no results yet" : `${winRate.toFixed(0)}% beat the market` },
        { label: "Open positions", value: d.holdings.length, note: `cash ${d.cashPct.toFixed(0)}%` },
        { label: "Running cost", variant: "mint", value: money(d.costTotal?.cost ?? 0, 2), note: `today ${money(today?.cost ?? 0, 2)}` },
      ]} />
      <div className="cols" style={{ marginBottom: 14 }}>
      <Section title="Portfolio vs S&P 500" note="Both indexed to 100 at the start.">
        <ValueChart points={d.series} />
      </Section>
      <Section title="In one paragraph">
        <p style={{ margin: 0, fontSize: 15 }}>
          The pilot has completed {d.closed.length} trade{d.closed.length === 1 ? "" : "s"} ({d.wins} beat the S&P 500, {d.losses} trailed it) and holds {d.holdings.length} stock{d.holdings.length === 1 ? "" : "s"} now.
          {" "}The portfolio is {pct(d.portfolioPct)} since the start{d.spyPct === null ? "" : `, against ${pct(d.spyPct)} for the S&P 500`}.
          {" "}Realised profit so far is {money(d.realised)}. Karthik's rules are on version {rulesVersion}
          {rulesVersion > 1 ? `, changed ${rulesVersion - 1} time${rulesVersion === 2 ? "" : "s"} by email` : ", unchanged since launch"}.
          {" "}Instructions are accepted by email from {d.contacts.senders.length} authorised address{d.contacts.senders.length === 1 ? "" : "es"}, and the evening report goes to {d.contacts.recipients.length}.
          {" "}<span style={{ color: health.ok ? undefined : "var(--warn, #f5b84b)" }}>{health.text}</span>
        </p>
      </Section>
      </div>
      <div className="cols-2">
      <Section title="Best and worst completed trade" note="Ranked by result against the S&P 500 over the same time. Stock return in %, against the S&P 500 in percentage points (pts).">
        <Table head={["", "Stock", "Stock return", "vs S&P 500", "Why bought"]} empty="No completed trades yet."
          rows={bw.map((x) => [x.label, x.symbol, <span key="r" style={{ color: tone(x.returnPct) }}>{pct(x.returnPct)}</span>,
            <span key="v" style={{ color: tone(x.vsSpyPts) }}>{`${x.vsSpyPts > 0 ? "+" : ""}${x.vsSpyPts.toFixed(2)} pts`}</span>, <Clamp key="w" text={x.why} />])} />
      </Section>
      <Section title="Held now">
        <Table head={["Stock", "Value", "P&L", "Sell by"]} empty="No positions."
          rows={d.holdings.map((h) => [h.symbol, money(h.value), <span key="p" style={{ color: tone(h.pnl) }}>{pct(h.pnlPct)}</span>, day(h.exitBy)])} />
      </Section>
      </div>
    </Page>
  );
}
