import { loadDashboard } from "@/lib/dashboard";
import { Page, Section, ValueChart, money, pct, tone, tickerFrom } from "./ui";

export const dynamic = "force-dynamic";

function Bars({ dark }: { dark?: boolean }) {
  const c = dark ? "#0e0e10" : "#ffffff";
  const h = [18, 30, 22, 40, 28, 46, 34, 52];
  return (
    <svg viewBox="0 0 120 60" width="120" height="60" aria-hidden="true">
      {h.map((v, i) => <rect key={i} x={6 + i * 14} y={58 - v} width="8" height={v} rx="2" fill={c} opacity={0.35 + i * 0.08} />)}
    </svg>
  );
}

export default async function Home() {
  const d = await loadDashboard();
  const r = (d.rules?.data ?? {}) as Record<string, unknown>;
  const beat = d.spyPct === null ? null : d.portfolioPct - d.spyPct;
  return (
    <Page active="home" dryRun={d.dryRun} kicker="Anchorline Capital · news-driven pilot"
      title="News in. Trades out. No one awake."
      subtitle="An unattended pilot that reads US company news, picks the few stories that should move a stock, and trades a $100,000 Alpaca paper account by itself, every US trading day from 8 pm to 2:30 am IST."
      hero={<div className="cta"><a className="btn" href="/karthik">Open the full view <span className="arrow">→</span></a><a className="btn ghost" href="/family">Family portfolios</a><a className="btn ghost" href="/anand">Summary</a></div>}
      heroStats={[
        { label: "Portfolio value", value: money(d.equity) },
        { label: "Since start", value: pct(d.portfolioPct), color: tone(d.portfolioPct) },
        { label: "Vs S&P 500", value: beat === null ? "–" : pct(beat), color: tone(beat), soft: true },
        { label: "Completed trades", value: `${d.closed.length} / 20`, soft: true },
      ]}
      ticker={tickerFrom(d)}>

      <h2 className="h2">How it works</h2>
      <p className="sub">From a headline to a protected position in under five minutes. The AI only reads; code decides.</p>
      <div className="tiles">
        <div className="tile mint"><div><div className="num">01</div><h3>Collect</h3><p>Every 5 minutes: Benzinga news and SEC 8-K filings, duplicates dropped.</p></div><Bars dark /></div>
        <div className="tile violet"><div><div className="num">02</div><h3>Read</h3><p>Gemini scores each story: stock, event, direction, materiality, confidence, and an exact quote that code checks.</p></div><Bars /></div>
        <div className="tile mint"><div><div className="num">03</div><h3>Check</h3><p>Score ≥ {String(r.min_score ?? 0.3)}, price, liquidity, chase, cash floor and limits. Most stories are refused, with a reason.</p></div><Bars dark /></div>
        <div className="tile violet"><div><div className="num">04</div><h3>Protect</h3><p>Bracket orders at the broker: stop-loss {String(r.stop_loss_pct ?? 3)}% below the order price, target +{String(r.take_profit_pct ?? 6)}%. Sold within {String(r.max_hold_days ?? 3)} trading days.</p></div><Bars /></div>
      </div>

      <h2 className="h2">Portfolio vs the market</h2>
      <Section title="Value since the start" note="Portfolio and S&P 500 both indexed to 100 at the first snapshot.">
        <ValueChart points={d.series} />
      </Section>

      <h2 className="h2">The strategy</h2>
      <p className="sub">Rules version {d.rules?.version ?? 1}. Only verified emails from authorised senders can change these; hard limits never loosen.</p>
      <details className="acc" open><summary>Entry signals</summary><div className="acc-body">A story must be material (≥ {String(r.min_materiality ?? 3)} of 5), confident (≥ {String(r.min_confidence ?? 0.5)}) and score at least {String(r.min_score ?? 0.3)} once source trust and the event&apos;s track record are applied. Low-trust sources need a second source to agree.</div></details>
      <details className="acc"><summary>Position size</summary><div className="acc-body">Each buy is {String(r.position_pct ?? 6)}% of the account, never more than {String(r.max_position_pct ?? 10)}% in one stock, at most {String(r.max_open_positions ?? 14)} positions, and at least {String(r.cash_floor_pct ?? 10)}% always in cash.</div></details>
      <details className="acc"><summary>Exit rules</summary><div className="acc-body">Stop-loss and take-profit sit at the broker from the moment of purchase. The stop-loss is set {String(r.stop_loss_pct ?? 3)}% below the order price (the most the system will pay). The actual purchase price is often a little lower, so the stop usually ends up about 1.5–3% below the price paid. Time exits run at 9:45 am ET on day {String(r.normal_exit_day ?? 2)} (buy day = day 1), always by day {String(r.max_hold_days ?? 3)}, and everything is sold on the week&apos;s last trading day. Clearly bad news sells early.</div></details>
      <details className="acc"><summary>Safety</summary><div className="acc-body">Paper account only. If the AI, news or data fail, no new buys; exits keep running. A health job re-runs missed work and alerts the team. Orders carry fixed IDs, so a retry can never double-buy.</div></details>

      <h2 className="h2">Dashboards</h2>
      <div className="tiles">
        <a href="/karthik" className="tile dark" style={{ color: "var(--text)", textDecoration: "none" }}><div><div className="num">KARTHIK</div><h3>Everything</h3><p>Every trade with its reason and news link, rules, emails, learning, running cost and system health.</p></div><span className="more">Open →</span></a>
        <a href="/family" className="tile dark" style={{ color: "var(--text)", textDecoration: "none" }}><div><div className="num">FAMILIES</div><h3>14 portfolios</h3><p>Each family&apos;s slice: what was bought and sold, where the money is, gains, losses and their own limits.</p></div><span className="more">Open →</span></a>
        <a href="/anand" className="tile dark" style={{ color: "var(--text)", textDecoration: "none" }}><div><div className="num">MR ANAND</div><h3>Summary</h3><p>How the portfolio is doing overall against the S&amp;P 500, in one page.</p></div><span className="more">Open →</span></a>
      </div>
    </Page>
  );
}
