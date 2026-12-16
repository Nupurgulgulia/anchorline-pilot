import { loadDashboard, maskEmail } from "@/lib/dashboard";
import { Page, Section, Table, Tabs, money, ist } from "../ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Anchorline pilot · Settings" };

const AVATAR = ["#b8f5cf", "#a58cff", "#ffd27a", "#8fe3b0", "#ff9e9e"];

export default async function Settings({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab: raw } = await searchParams;
  const tab = ["rules", "people", "emails"].includes(raw ?? "") ? (raw as string) : "rules";
  const d = await loadDashboard();
  const r = (d.rules?.data ?? {}) as Record<string, unknown>;
  const list = (k: string) => ((r[k] as string[] | undefined) ?? []);
  const custom = ((r.custom_conditions as { text: string }[] | undefined) ?? []).map((c) => c.text);
  const byEmail = d.ruleHistory.filter((v) => String(v.changed_by).startsWith("email")).length;

  const rules: { l: string; v: string; n?: string }[] = [
    { l: "Per-stock cap", v: `${r.max_position_pct}%`, n: `each buy ${r.position_pct}% of the account` },
    { l: "Open positions", v: `max ${r.max_open_positions}`, n: `cash floor ${r.cash_floor_pct}%` },
    { l: "Stop-loss", v: `−${r.stop_loss_pct}%`, n: "below the order price, at the broker from purchase; the fill can be lower, so usually 1.5–3% below the price paid" },
    { l: "Take-profit", v: `+${r.take_profit_pct}%`, n: "sits at the broker from purchase" },
    { l: "Holding time", v: `day ${r.normal_exit_day}–${r.max_hold_days}`, n: "buy day = day 1; sold by day " + r.max_hold_days },
    { l: "Entry bar", v: `score ≥ ${r.min_score}`, n: `confidence ≥ ${r.min_confidence}, materiality ≥ ${r.min_materiality}${r.require_two_sources ? ", two sources" : ""}` },
    { l: "Stock filters", v: `≥ $${r.min_price}`, n: `trades ≥ ${money(Number(r.min_adv_usd))}/day, ≤ ${r.max_chase_pct}% move since news` },
    { l: "Buying", v: r.buying_paused ? "Paused" : "Active", n: r.buying_paused ? String(r.pause_reason ?? "") : "new buys allowed" },
    { l: "Evening report", v: `${r.report_time_ist} IST`, n: "on trading days" },
  ];

  return (
    <Page active="settings" dryRun={d.dryRun} kicker={`Rules version ${d.rules?.version ?? 1} · as of ${ist(d.asOf)} IST`} title="Settings"
      subtitle="The rules the system follows, who may change them by email, who gets the evening report, and every email the system has read."
      heroStats={[
        { label: "Rules version", value: d.rules?.version ?? 1 },
        { label: "Changed by email", value: byEmail, soft: true },
        { label: "Instruction senders", value: d.contacts.senders.length, soft: true },
        { label: "Report recipients", value: d.contacts.recipients.length, soft: true },
      ]}>
      <Tabs base="/settings" active={tab} tabs={[
        { key: "rules", label: "Rules", count: d.ruleHistory.length },
        { key: "people", label: "Senders & reports", count: d.contacts.senders.length + d.contacts.recipients.length },
        { key: "emails", label: "Email log", count: d.emails.length },
      ]} />

      {tab === "rules" ? (
        <div className="cols">
          <Section title={`Rules in force · version ${d.rules?.version ?? "–"}`} note="Changed only by a verified email from an authorised sender. Hard limits can never be loosened.">
            <div className="rule-grid">
              {rules.map((x) => <div key={x.l} className="rule"><div className="l">{x.l}</div><div className="v" style={{ color: x.v === "Paused" ? "var(--warn)" : undefined }}>{x.v}</div>{x.n ? <div className="n">{x.n}</div> : null}</div>)}
            </div>
            <div className="kv" style={{ marginTop: 12 }}>
              <div><span>Banned stocks</span><span>{list("banned_symbols").join(", ") || "none"}</span></div>
              <div><span>Banned sectors</span><span>{list("banned_sectors").join(", ") || "none"}</span></div>
              <div><span>No-trade dates</span><span>{list("no_trade_dates").join(", ") || "none"}</span></div>
              <div><span>Extra conditions</span><span>{custom.join(" · ") || "none"}</span></div>
            </div>
          </Section>
          <Section title="Change history" note="Newest first.">
            <div className="timeline">
              {d.ruleHistory.map((v, i) => (
                <div key={String(v.version)} className={`tl${i === d.ruleHistory.length - 1 ? " first" : ""}`}>
                  <div className="when">v{String(v.version)} · {ist(v.created_at)} IST · {String(v.changed_by).startsWith("email") ? "by email" : String(v.changed_by)}</div>
                  <div className="what">{String(v.summary)}</div>
                </div>
              ))}
            </div>
          </Section>
        </div>
      ) : null}

      {tab === "people" ? (
        <>
          <Section title="Who can instruct the system" note="Emails are acted on only from these addresses, and only when Gmail confirms the sender is genuine (DMARC/DKIM/SPF). Addresses are partly hidden on this public page.">
            {d.contacts.senders.length ? (
              <div className="people">
                {d.contacts.senders.map((s, i) => (
                  <div key={s.address} className="person">
                    <div className="avatar" style={{ background: AVATAR[i % AVATAR.length], color: "#0e0e10" }}>{s.address.slice(0, 1).toUpperCase()}</div>
                    <div style={{ minWidth: 0 }}>
                      <div className="who">{s.address}</div>
                      <div style={{ margin: "6px 0", display: "flex", gap: 6, flexWrap: "wrap" }}>
                        <span className="chip ok">{s.instructions} email{s.instructions === 1 ? "" : "s"}</span>
                        {s.refused ? <span className="chip bad">{s.refused} refused</span> : null}
                      </div>
                      <div className="meta">{s.lastAt ? <>Last: {ist(s.lastAt)} IST · “{s.lastSubject ?? "–"}”<br />{(s.lastAction ?? "").slice(0, 140)}</> : "No emails yet."}</div>
                    </div>
                  </div>
                ))}
              </div>
            ) : <div className="empty">No instruction senders set (KARTHIK_FROM).</div>}
          </Section>
          <div className="cols-2">
            <Section title="Evening report goes to">
              {d.contacts.recipients.length ? (
                <div className="people" style={{ gridTemplateColumns: "1fr" }}>
                  {d.contacts.recipients.map((x, i) => (
                    <div key={x.address} className="person">
                      <div className="avatar" style={{ background: AVATAR[(i + 1) % AVATAR.length], color: "#0e0e10" }}>✉</div>
                      <div><div className="who">{x.address}</div><div className="meta">{x.addedByEmail ? "added by an instruction email" : "system setting"}</div></div>
                    </div>
                  ))}
                </div>
              ) : <div className="empty">No report recipients set (REPORT_TO).</div>}
            </Section>
            <Section title="Delivery">
              <div className="kv">
                <div><span>Report time</span><span>{d.contacts.reportTime} IST, trading days</span></div>
                <div><span>Failure alerts go to</span><span>{d.contacts.alerts ?? "–"}</span></div>
                <div><span>Confirmation replies</span><span>to the sender only</span></div>
                <div><span>Mailbox checked</span><span>every 15 minutes, read-only</span></div>
              </div>
            </Section>
          </div>
        </>
      ) : null}

      {tab === "emails" ? (
        <Section title="Email log" note="Only emails from authorised senders, or with “Anchorline” in the subject, are ever read. Everything else is never opened.">
          <Table head={["Received (IST)", "From", "Subject", "Verified", "Type", "What happened", "Replied"]} empty="No emails yet."
            rows={d.emails.map((e) => [ist(e.received_at as string), maskEmail(String(e.from_addr)), String(e.subject),
              <span key="v" className={`chip ${e.auth_ok ? "ok" : "bad"}`}>{e.auth_ok ? "yes" : "no"}</span>, String(e.class), String(e.action_taken ?? "–").slice(0, 220), e.replied ? "yes" : "no"])} />
        </Section>
      ) : null}
    </Page>
  );
}
