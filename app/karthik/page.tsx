import { loadDashboard } from "@/lib/dashboard";
import { Page, Stats, Section, Table, Tabs, Fold, NewsLink, ValueChart, Clamp, day, money, pct, ist, tone, tickerFrom } from "../ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Anchorline pilot · Karthik" };

const SELL_REASON: Record<string, string> = { stop: "stop-loss", target: "take-profit", time: "time limit", bad_news: "bad news", trim: "trim to cap",
  rule_change: "rule change", sell_all: "sell everything", system_fault: "system fault", manual: "manual", week_end: "end of week", banned: "banned" };

const TABS = ["trades", "news", "system"] as const;
type Tab = (typeof TABS)[number];

export default async function Karthik({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab: raw } = await searchParams;
  const tab: Tab = (TABS as readonly string[]).includes(raw ?? "") ? (raw as Tab) : "trades";
  const d = await loadDashboard();
  const r = (d.rules?.data ?? {}) as Record<string, unknown>;
  const today = d.costByDay[0];
  const waiting = d.trades.filter((t) => ["pending", "closing", "submitting"].includes(String(t.status)));
  const beat = d.spyPct === null ? null : d.portfolioPct - d.spyPct;
  const invested = d.holdings.reduce((a, h) => a + h.value, 0);
  const unrealised = d.holdings.reduce((a, h) => a + h.pnl, 0);
  const bought = d.signals.filter((s) => s.status === "traded").length;
  const failedRuns = d.runs.filter((x) => x.success === false).length;

  return (
    <Page active="karthik" dryRun={d.dryRun} kicker={`Account ${d.accountNumber ?? "–"} · as of ${ist(d.asOf)} IST`} title="Full view"
      subtitle={<>Every trade with its reason and source, the news the system read, what it learned, what it costs and how healthy it is. Last scheduled run {d.lastTickAgeMin ?? "–"} min ago. Rules and emails are under <a href="/settings" style={{ color: "#fff", textDecoration: "underline" }}>Settings</a>.</>}
      heroStats={[
        { label: "Portfolio value", value: money(d.equity) },
        { label: "Since start", value: pct(d.portfolioPct), color: tone(d.portfolioPct) },
        { label: "Beat the market by", value: beat === null ? "–" : pct(beat), color: tone(beat), soft: true },
        { label: "Today", value: pct(d.dayPct), color: tone(d.dayPct), soft: true },
      ]}
      ticker={tickerFrom(d)}>
      <Tabs base="/karthik" active={tab} tabs={[
        { key: "trades", label: "Trades", count: d.holdings.length + d.closed.length },
        { key: "news", label: "News & learning", count: d.signals.length },
        { key: "system", label: "Cost & health" },
      ]} />

      {tab === "trades" ? (
        <>
          <Stats four items={[
            { label: "Cash", value: money(d.cash), note: `${d.cashPct.toFixed(1)}% · floor ${r.cash_floor_pct ?? 10}%`, variant: "violet" },
            { label: "Invested", value: money(invested), note: `${d.holdings.length} of max ${r.max_open_positions ?? 14} positions · on paper ${money(unrealised)}` },
            { label: "Completed trades", value: `${d.closed.length} / ${d.completedTarget}`, note: `${d.wins} beat SPY · ${d.losses} trailed · realised ${money(d.realised)}` },
            { label: "Running cost today", value: money(today?.cost ?? 0, 2), note: `${today?.calls ?? 0} AI calls · ${money(d.costTotal?.cost ?? 0, 2)} to date`, variant: "mint" },
          ]} />

          <div className="cols" style={{ marginBottom: 14 }}>
            <Section title="Value since the start" note="Portfolio and S&P 500 (SPY) both indexed to 100 at the first snapshot.">
              <ValueChart points={d.series} />
            </Section>
            <Section title="At a glance">
              <div className="kv">
                <div><span>Started with</span><span>{money(d.startEquity)}</span></div>
                <div><span>S&amp;P 500 since start</span><span style={{ color: tone(d.spyPct) }}>{pct(d.spyPct)}</span></div>
                <div><span>Orders waiting to fill</span><span>{waiting.length ? waiting.length : "none, all filled"}</span></div>
                <div><span>Stop-loss / target on every buy</span><span>{String(r.stop_loss_pct)}% below the order price / +{String(r.take_profit_pct)}%</span></div>
                <div><span>Always sold by</span><span>day {String(r.max_hold_days)} (buy day = 1)</span></div>
                <div><span>Stories bought, last 24 h</span><span>{bought} of {d.signals.length} scored</span></div>
                <div><span>Rules</span><span><a href="/settings">version {d.rules?.version ?? 1}</a></span></div>
                <div><span>Buying</span><span style={{ color: r.buying_paused ? "var(--warn)" : "var(--up)" }}>{r.buying_paused ? "paused" : "active"}</span></div>
              </div>
            </Section>
          </div>

          <Section title={`Holdings now · ${d.holdings.length}`} note="Each has a stop-loss and take-profit order sitting at the broker. The stop is set 3% below the order price; the fill is often a little lower, so the stop below the price paid is usually 1.5–3%. Click the reason to open the news story.">
            <Table head={["Stock", "Shares", "Bought at", "Now", "Value", "P&L", "Stop", "Target", "Sell by", "Why we bought"]} empty="No positions right now."
              rows={d.holdings.map((h) => [<b key="s">{h.symbol}</b>, h.qty, money(h.avg, 2), money(h.price, 2), money(h.value),
                <span key="p" style={{ color: tone(h.pnl) }}>{money(h.pnl)} ({pct(h.pnlPct)})</span>, money(h.stop, 2), money(h.target, 2), day(h.exitBy),
                <NewsLink key="l" url={h.url} headline={h.headline} linkOk={h.linkOk}><Clamp text={h.reason} /></NewsLink>])} />
          </Section>

          {waiting.length ? (
            <Section title={`Orders waiting to fill · ${waiting.length}`}>
              <Table head={["Date", "Stock", "Status", "Shares", "Limit", "Stop", "Target", "Score", "Source"]}
                rows={waiting.map((t) => [day(t.trade_date), <b key="s">{String(t.symbol)}</b>, String(t.status), String(t.qty_planned),
                  money(t.limit_price as number, 2), money(t.stop_price as number, 2), money(t.target_price as number, 2), Number(t.score).toFixed(2),
                  `${t.source_key}${t.second_source_key ? " + " + t.second_source_key : ""}`])} />
            </Section>
          ) : null}

          <Section title={`Closed trades · ${d.closed.length}`} note="Win or loss = beat or trailed SPY by more than 0.25% over the same time.">
            <Table head={["Bought", "Stock", "Buy", "Sell", "P&L", "Stock %", "SPY %", "Vs SPY", "Outcome", "Sold because", "News"]} empty="No closed trades yet."
              rows={d.closed.map((t) => [day(t.buy_day ?? t.trade_date), <b key="s">{String(t.symbol)}</b>, money(t.buy_price as number, 2), money(t.sell_price as number, 2),
                <span key="p" style={{ color: tone(t.pnl_usd as number) }}>{money(t.pnl_usd as number)}</span>, pct(t.pnl_pct as number), pct(t.spy_return_pct as number),
                <span key="x" style={{ color: tone(t.excess_pct as number) }}>{pct(t.excess_pct as number)}</span>,
                <span key="o" className={`chip ${t.outcome === "win" ? "ok" : t.outcome === "loss" ? "bad" : ""}`}>{String(t.outcome ?? "–")}</span>,
                SELL_REASON[String(t.sell_reason)] ?? String(t.sell_reason ?? "–"),
                <NewsLink key="l" url={t.news_url as string} headline={t.headline as string} linkOk={t.link_ok as boolean | null}>open story</NewsLink>])} />
          </Section>
        </>
      ) : null}

      {tab === "news" ? (
        <>
          <Section title="News signals, last 24 hours" note="Top 25 by score. Most stories are refused; the reason is shown.">
            <Table head={["Stock", "Event", "Dir.", "Mat.", "Conf.", "Score", "Status", "Source", "Headline", "Why not bought"]} empty="No stories scored in the last 24 hours."
              rows={d.signals.map((s) => [<b key="s">{String(s.symbol)}</b>, String(s.event_type).replace(/_/g, " "), String(s.direction), String(s.materiality), Number(s.confidence).toFixed(2),
                Number(s.score).toFixed(2), <span key="st" className={`chip ${s.status === "traded" ? "ok" : ""}`}>{String(s.status)}</span>, String(s.source_key),
                <NewsLink key="l" url={s.url as string} headline={s.headline as string} linkOk={s.link_ok as boolean | null}><Clamp text={String(s.headline)} lines={2} /></NewsLink>, <Clamp key="w" text={String(s.reject_reason ?? "")} lines={2} />])} />
          </Section>

          <h2 className="h2" style={{ marginTop: 18 }}>What the system learned</h2>
          <p className="sub">Only source trust and event multipliers change after each completed trade. Hard limits never do.</p>
          <Fold title="Trust in each news source" summary={`${d.sources.length} sources`} open>
            <Table head={["Source", "Start trust", "Wins", "Losses", "Trust now", "Status"]}
              rows={d.sources.map((s) => {
                const t = Number(s.current_trust);
                return [String(s.name), Number(s.starting_trust).toFixed(2), Number(s.wins).toFixed(1), Number(s.losses).toFixed(1), <b key="t">{t.toFixed(2)}</b>,
                  <span key="c" className={`chip ${t >= 0.35 ? "ok" : t >= 0.2 ? "warn" : "bad"}`}>{t >= 0.35 ? "can trigger alone" : t >= 0.2 ? "needs a second source" : "muted"}</span>];
              })} />
          </Fold>
          <Fold title="Event-type multipliers" summary={`${d.events.length} event types`}>
            <Table head={["Event type", "Wins", "Losses", "Multiplier"]}
              rows={d.events.map((e) => [String(e.event_type).replace(/_/g, " "), Number(e.wins).toFixed(1), Number(e.losses).toFixed(1), <b key="m">{Number(e.multiplier).toFixed(2)}</b>])} />
          </Fold>
          <Fold title="Learning updates" summary={d.trustLog.length ? `${d.trustLog.length} changes` : "none yet"}>
            <Table head={["When", "What", "Old", "New", "Credit", "Outcome"]} empty="No learning updates yet."
              rows={d.trustLog.map((t) => [ist(t.created_at as string), `${t.kind} ${t.key}`, Number(t.old_value).toFixed(3), Number(t.new_value).toFixed(3), String(t.credit), String(t.outcome)])} />
          </Fold>
          <Fold title="Shadow trades" summary={d.shadows.length ? `${d.shadows.length} tracked` : "none yet"}>
            <p style={{ margin: "0 0 10px", color: "var(--muted)" }}>When a story from a low-trust source would have qualified but no second source confirmed it, the system records a pretend trade to learn whether that source deserves more trust. {d.shadows.length ? "" : "None so far: every story that qualified came from a trusted source."}</p>
            <Table head={["Stock", "Source", "Event", "Entry", "Exit", "Vs SPY", "Outcome"]} empty="No shadow trades yet."
              rows={d.shadows.map((s) => [String(s.symbol), String(s.source_key), String(s.event_type ?? "–"), money(s.entry_price as number, 2), money(s.exit_price as number, 2), pct(s.excess_pct as number), String(s.outcome ?? "open")])} />
          </Fold>
        </>
      ) : null}

      {tab === "system" ? (
        <>
          <Stats four items={[
            { label: "Cost today", value: money(today?.cost ?? 0, 2), note: `${today?.calls ?? 0} AI calls`, variant: "mint" },
            { label: "Cost to date", value: money(d.costTotal?.cost ?? 0, 2), note: `${d.costTotal?.calls ?? 0} AI calls in total` },
            { label: "Last scheduled run", value: d.lastTickAgeMin === null ? "–" : `${d.lastTickAgeMin} min ago` },
            { label: "Failed runs", value: failedRuns, color: failedRuns ? "var(--down)" : "var(--up)", note: `of the last ${d.runs.length}` },
          ]} />
          <div className="cols-2">
            <Section title="Running cost by day (IST)" note="AI is the only paid part. Hosting, database, scheduler and market data are on free plans.">
              <Table head={["Day", "AI calls", "Failed", "AI cost", "Total"]}
                rows={d.costByDay.map((c) => [c.day, c.calls, c.failed, money(c.cost, 3), <b key="t">{money(c.cost, 2)}</b>])} />
            </Section>
            <Section title="Latest scheduled runs" note={d.errors.length ? <span style={{ color: "var(--down)" }}>Some data could not be loaded: {d.errors.join(" · ")}</span> : "All dashboard data loaded."}>
              <Table head={["When (IST)", "Job", "Result", "Summary"]}
                rows={d.runs.map((x) => [ist(x.started_at as string), String(x.job),
                  <span key="r" className={`chip ${x.success === null ? "warn" : x.success ? "ok" : "bad"}`}>{x.success === null ? "running" : x.success ? "ok" : "failed"}</span>,
                  <Clamp key="s" text={String(x.summary ?? "").replace(/\n/g, " · ")} lines={2} />])} />
            </Section>
          </div>
        </>
      ) : null}
    </Page>
  );
}
