import { loadDashboard, maskEmail } from "@/lib/dashboard";
import { Page, Stats, Section, Table, Link, ValueChart, money, pct, ist, tone, tickerFrom } from "../ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Anchorline pilot · Karthik" };

const SELL_REASON: Record<string, string> = { stop: "stop-loss", target: "take-profit", time: "time limit", bad_news: "bad news", trim: "trim to cap",
  rule_change: "rule change", sell_all: "sell everything", system_fault: "system fault", manual: "manual", week_end: "end of week", banned: "banned" };

export default async function Karthik() {
  const d = await loadDashboard();
  const r = (d.rules?.data ?? {}) as Record<string, unknown>;
  const today = d.costByDay[0];
  const open = d.trades.filter((t) => ["open", "pending", "closing", "submitting"].includes(String(t.status)));
  return (
    <Page active="karthik" dryRun={d.dryRun} kicker={`Account ${d.accountNumber ?? "–"} · as of ${ist(d.asOf)} IST`} title="Full view"
      subtitle={<>Every trade with its reason and source, the rules in force, emails, what the system learned, what it costs to run, and how healthy it is. Last scheduled run {d.lastTickAgeMin ?? "–"} min ago.</>}
      heroStats={[
        { label: "Portfolio value", value: money(d.equity) },
        { label: "Since start", value: pct(d.portfolioPct), color: tone(d.portfolioPct) },
        { label: "Beat the market by", value: d.spyPct === null ? "–" : pct(d.portfolioPct - d.spyPct), color: tone(d.spyPct === null ? null : d.portfolioPct - d.spyPct), soft: true },
        { label: "Running cost today", value: money(today?.cost ?? 0, 2), soft: true },
      ]}
      ticker={tickerFrom(d)}>
      <Stats items={[
        { label: "Portfolio value", value: money(d.equity), note: `started ${money(d.startEquity)}`, variant: "violet" },
        { label: "Return since start", value: pct(d.portfolioPct), color: tone(d.portfolioPct), note: <>S&P 500 (SPY) {pct(d.spyPct)}</> },
        { label: "Beat the market by", value: d.spyPct === null ? "–" : pct(d.portfolioPct - d.spyPct), color: tone(d.spyPct === null ? null : d.portfolioPct - d.spyPct) },
        { label: "Today", value: pct(d.dayPct), color: tone(d.dayPct) },
        { label: "Cash", value: money(d.cash), note: `${d.cashPct.toFixed(1)}% (floor ${r.cash_floor_pct ?? 10}%)` },
        { label: "Completed trades", value: `${d.closed.length} / ${d.completedTarget}`, note: `${d.wins} wins, ${d.losses} losses vs SPY · realised ${money(d.realised)}` },
        { label: "Running cost today", variant: "mint", value: money(today?.cost ?? 0, 2), note: `AI ${today?.calls ?? 0} calls · hosting, database, scheduler $0 (free plans)` },
        { label: "Running cost to date", value: money(d.costTotal?.cost ?? 0, 2), note: `${d.costTotal?.calls ?? 0} AI calls in total` },
      ]} />

      <Section title="Value since the start" note="Portfolio and S&P 500 (SPY) both indexed to 100 at the first snapshot.">
        <ValueChart points={d.series} />
      </Section>

      <Section title={`Holdings now (${d.holdings.length} of max ${r.max_open_positions ?? 14})`} note="Every position has a stop-loss and take-profit order sitting at the broker.">
        <Table head={["Stock", "Shares", "Bought at", "Now", "Value", "P&L", "Stop", "Target", "Day 1", "Sell by", "Why we bought"]} empty="No positions."
          rows={d.holdings.map((h) => [<b key="s">{h.symbol}</b>, h.qty, money(h.avg, 2), money(h.price, 2), money(h.value),
            <span key="p" style={{ color: tone(h.pnl) }}>{money(h.pnl)} ({pct(h.pnlPct)})</span>, money(h.stop, 2), money(h.target, 2), h.buyDay ?? "–", h.exitBy ?? "–",
            <Link key="l" href={h.url}>{(h.reason ?? "–").slice(0, 160)}</Link>])} />
      </Section>

      <Section title="Orders waiting to fill">
        <Table head={["Date", "Stock", "Status", "Shares", "Limit", "Stop", "Target", "Score", "Source", "Reason"]} empty="None."
          rows={open.filter((t) => t.status !== "open").map((t) => [String(t.trade_date), <b key="s">{String(t.symbol)}</b>, String(t.status), String(t.qty_planned),
            money(t.limit_price as number, 2), money(t.stop_price as number, 2), money(t.target_price as number, 2), Number(t.score).toFixed(2),
            `${t.source_key}${t.second_source_key ? " + " + t.second_source_key : ""}`, <Link key="l" href={t.news_url as string}>{String(t.reason).slice(0, 140)}</Link>])} />
      </Section>

      <Section title="Closed trades" note="Win or loss = beat or trailed SPY by more than 0.25% over the same time.">
        <Table head={["Bought", "Stock", "Buy", "Sell", "P&L", "Stock %", "SPY %", "Vs SPY", "Outcome", "Sold because", "News"]} empty="No closed trades yet."
          rows={d.closed.map((t) => [String(t.buy_day ?? t.trade_date), <b key="s">{String(t.symbol)}</b>, money(t.buy_price as number, 2), money(t.sell_price as number, 2),
            <span key="p" style={{ color: tone(t.pnl_usd as number) }}>{money(t.pnl_usd as number)}</span>, pct(t.pnl_pct as number), pct(t.spy_return_pct as number),
            pct(t.excess_pct as number), String(t.outcome ?? "–"), SELL_REASON[String(t.sell_reason)] ?? String(t.sell_reason ?? "–"), <Link key="l" href={t.news_url as string}>link</Link>])} />
      </Section>

      <Section title={`Rules in force: version ${d.rules?.version ?? "–"}`} note="Only an authenticated email from an authorised instruction sender (listed below) can change these. Hard limits cannot be relaxed.">
        <Table head={["Setting", "Value"]} rows={[
          ["Per-stock cap / size of each buy", `${r.max_position_pct}% / ${r.position_pct}%`],
          ["Max open positions / cash floor", `${r.max_open_positions} / ${r.cash_floor_pct}%`],
          ["Stop-loss / take-profit", `-${r.stop_loss_pct}% / +${r.take_profit_pct}%`],
          ["Hold (buy day = day 1)", `normally sold day ${r.normal_exit_day}, always by day ${r.max_hold_days}`],
          ["Entry bar", `score ≥ ${r.min_score}, confidence ≥ ${r.min_confidence}, materiality ≥ ${r.min_materiality}${r.require_two_sources ? ", two sources" : ""}`],
          ["Stock filters", `price ≥ $${r.min_price}, traded ≥ ${money(Number(r.min_adv_usd))}/day, max ${r.max_chase_pct}% move since news`],
          ["Buying", r.buying_paused ? `PAUSED (${r.pause_reason ?? ""})` : "active"],
          ["Banned stocks / sectors", `${(r.banned_symbols as string[] ?? []).join(", ") || "none"} / ${(r.banned_sectors as string[] ?? []).join(", ") || "none"}`],
          ["No-trade dates", (r.no_trade_dates as string[] ?? []).join(", ") || "none"],
          ["Extra conditions", ((r.custom_conditions as { text: string }[]) ?? []).map((c) => c.text).join(" · ") || "none"],
          ["Report", `${r.report_time_ist} IST`],
        ]} />
      </Section>

      <Section title="Rule changes">
        <Table head={["Version", "When (IST)", "By", "What"]} rows={d.ruleHistory.map((v) => [String(v.version), ist(v.created_at), v.changed_by, v.summary])} />
      </Section>

      <Section title="Who can instruct the system, and who gets reports" note="Instructions are acted on only from these addresses, and only if Gmail confirms the sender (DMARC/DKIM/SPF). Addresses are partly hidden on this public page.">
        <Table head={["Instruction sender", "Emails received", "Refused (failed check)", "Last email (IST)", "Last subject", "What happened"]} empty="No instruction senders set (KARTHIK_FROM)."
          rows={d.contacts.senders.map((s) => [<b key="a">{s.address}</b>, s.instructions, s.refused, ist(s.lastAt), s.lastSubject ?? "–", (s.lastAction ?? "–").slice(0, 160)])} />
        <div style={{ height: 8 }} />
        <Table head={["Evening report goes to", "How it was added"]} empty="No report recipients set (REPORT_TO)."
          rows={d.contacts.recipients.map((r) => [<b key="a">{r.address}</b>, r.addedByEmail ? "added by an instruction email" : "system setting"])} />
        <div style={{ fontSize: 13, color: "var(--muted)", marginTop: 6 }}>Report time: {d.contacts.reportTime} IST on trading days · failure alerts go to {d.contacts.alerts ?? "–"} · each sender gets a confirmation reply to their own email.</div>
      </Section>

      <Section title="Emails" note="Only emails from the instruction senders above, or with “Anchorline” in the subject, are ever read. Others are never opened.">
        <Table head={["Received", "From", "Subject", "Verified", "Type", "What happened", "Replied"]} empty="No emails yet."
          rows={d.emails.map((e) => [ist(e.received_at as string), maskEmail(String(e.from_addr)), String(e.subject), e.auth_ok ? "yes" : "no", String(e.class), String(e.action_taken ?? "–").slice(0, 220), e.replied ? "yes" : "no"])} />
      </Section>

      <Section title="What the system learned" note="Only source trust and event multipliers change. Hard limits never do.">
        <Table head={["Source", "Start trust", "Wins", "Losses", "Trust now", "Status"]}
          rows={d.sources.map((s) => [String(s.name), Number(s.starting_trust).toFixed(2), Number(s.wins).toFixed(1), Number(s.losses).toFixed(1), <b key="t">{Number(s.current_trust).toFixed(2)}</b>,
            Number(s.current_trust) >= 0.35 ? "can trigger alone" : Number(s.current_trust) >= 0.2 ? "needs a second source" : "muted"])} />
        <div style={{ height: 8 }} />
        <Table head={["Event type", "Wins", "Losses", "Multiplier"]}
          rows={d.events.map((e) => [String(e.event_type).replace(/_/g, " "), Number(e.wins).toFixed(1), Number(e.losses).toFixed(1), Number(e.multiplier).toFixed(2)])} />
        <div style={{ height: 8 }} />
        <Table head={["When", "What", "Old", "New", "Credit", "Outcome"]} empty="No learning updates yet (first trade must close)."
          rows={d.trustLog.map((t) => [ist(t.created_at as string), `${t.kind} ${t.key}`, Number(t.old_value).toFixed(3), Number(t.new_value).toFixed(3), String(t.credit), String(t.outcome)])} />
      </Section>

      <Section title="Shadow trades (would-be trades from low-trust sources, tracked for learning)">
        <Table head={["Stock", "Source", "Event", "Entry", "Exit", "Vs SPY", "Outcome"]} empty="None yet."
          rows={d.shadows.map((s) => [String(s.symbol), String(s.source_key), String(s.event_type ?? "–"), money(s.entry_price as number, 2), money(s.exit_price as number, 2), pct(s.excess_pct as number), String(s.outcome ?? "open")])} />
      </Section>

      <Section title="News signals, last 24 hours (top 25 by score)">
        <Table head={["Stock", "Event", "Direction", "Mat.", "Conf.", "Score", "Status", "Source", "Headline", "Why not bought"]}
          rows={d.signals.map((s) => [<b key="s">{String(s.symbol)}</b>, String(s.event_type).replace(/_/g, " "), String(s.direction), String(s.materiality), Number(s.confidence).toFixed(2),
            Number(s.score).toFixed(2), String(s.status), String(s.source_key), <Link key="l" href={s.url as string}>{String(s.headline).slice(0, 90)}</Link>, String(s.reject_reason ?? "").slice(0, 120)])} />
      </Section>

      <Section title="Running cost by day (IST)" note="AI is the only paid part. Hosting (Vercel), database (Neon), scheduler (cron-job.org) and market data (Alpaca) are on free plans.">
        <Table head={["Day", "AI calls", "Failed", "AI cost", "Other", "Total"]}
          rows={d.costByDay.map((c) => [c.day, c.calls, c.failed, money(c.cost, 3), "$0.00", <b key="t">{money(c.cost, 2)}</b>])} />
      </Section>

      <Section title="System health: latest scheduled runs" note={d.errors.length ? <span style={{ color: "var(--down)" }}>Some data could not be loaded: {d.errors.join(" · ")}</span> : "All dashboard data loaded."}>
        <Table head={["When (IST)", "Job", "Result", "Summary"]}
          rows={d.runs.map((x) => [ist(x.started_at as string), String(x.job), x.success === null ? "running" : x.success ? "ok" : "FAILED", String(x.summary ?? "").replace(/\n/g, " · ").slice(0, 200)])} />
      </Section>
    </Page>
  );
}
