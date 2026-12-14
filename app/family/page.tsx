import { loadDashboard } from "@/lib/dashboard";
import { Page, Section, money, pct, ist, tone } from "../ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Anchorline pilot · Family" };

export default async function Family() {
  const d = await loadDashboard();
  const gain = d.equity - d.startEquity;
  const beat = d.spyPct === null ? null : d.portfolioPct - d.spyPct;
  const big = { fontSize: 44, fontWeight: 700, margin: "4px 0" } as const;
  return (
    <Page title="How is the money doing?" subtitle={<>Updated {ist(d.asOf)} IST. This is practice money (a paper account), not real money.</>}>
      <Section title="The money now">
        <div style={big}>{money(d.equity)}</div>
        <div style={{ fontSize: 18, color: tone(gain) }}>
          {gain >= 0 ? "Up" : "Down"} {money(Math.abs(gain))} ({pct(d.portfolioPct)}) since we started with {money(d.startEquity)}.
        </div>
      </Section>
      <Section title="Are we doing better than the market?">
        <div style={{ fontSize: 18 }}>
          {beat === null ? "Not measured yet: we compare once the first trading day starts."
            : beat >= 0 ? <>Yes. We are <b style={{ color: tone(beat) }}>{pct(beat)}</b> ahead of the S&P 500 ({pct(d.spyPct)}).</>
            : <>Not yet. We are <b style={{ color: tone(beat) }}>{pct(beat)}</b> behind the S&P 500 ({pct(d.spyPct)}).</>}
        </div>
      </Section>
      <Section title="What we own right now">
        {d.holdings.length === 0 ? <div style={{ fontSize: 16 }}>Nothing. All {money(d.cash)} is in cash.</div> : (
          <ul style={{ fontSize: 16, paddingLeft: 20, margin: 0 }}>
            {d.holdings.map((h) => (
              <li key={h.symbol}><b>{h.symbol}</b>: worth {money(h.value)}, <span style={{ color: tone(h.pnl) }}>{h.pnl >= 0 ? "up" : "down"} {money(Math.abs(h.pnl))}</span></li>
            ))}
          </ul>
        )}
        <div style={{ fontSize: 14, color: "#555", marginTop: 8 }}>
          Every stock is sold automatically within 3 days, and sooner if it falls 3%.
        </div>
      </Section>
      <Section title="Is it safe?">
        <div style={{ fontSize: 16 }}>
          {d.lastTickAgeMin !== null && d.lastTickAgeMin <= 40 ? "Yes, the system is running normally." : "The system has not checked in recently; the team has been alerted."}{" "}
          At least 10% always stays in cash, and no single stock can be more than {String((d.rules?.data as Record<string, unknown>)?.max_position_pct ?? 10)}% of the money.
        </div>
      </Section>
    </Page>
  );
}
