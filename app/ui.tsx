import type { ReactNode } from "react";

export const money = (v: number | null | undefined, d = 0) =>
  v === null || v === undefined || !Number.isFinite(v) ? "–" : `${v < 0 ? "-" : ""}$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
export const pct = (v: number | null | undefined, d = 2, sign = true) =>
  v === null || v === undefined || !Number.isFinite(v) ? "–" : `${sign && v > 0 ? "+" : ""}${v.toFixed(d)}%`;
export const ist = (iso: string | null | undefined) =>
  !iso ? "–" : new Date(iso.replace(" ", "T").replace(/\+00$/, "Z")).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
export const tone = (v: number | null | undefined) => (v === null || v === undefined ? undefined : v > 0 ? "var(--up)" : v < 0 ? "var(--down)" : undefined);

type Nav = "home" | "karthik" | "family" | "anand" | "settings";
const LINKS: { key: Nav; href: string; label: string }[] = [
  { key: "home", href: "/", label: "Overview" },
  { key: "karthik", href: "/karthik", label: "Karthik" },
  { key: "family", href: "/family", label: "Families" },
  { key: "anand", href: "/anand", label: "Mr Anand" },
  { key: "settings", href: "/settings", label: "Settings" },
];

/**
 * Some feeds hand over a section/index page (e.g. ".../contracts-list/") instead of the article.
 * An article URL has a long slug, a long number, or a file extension in its last path segment.
 */
export function isArticleUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    const last = u.pathname.replace(/\/+$/, "").split("/").pop() ?? "";
    if (/-list$|^(news|newsroom|latest-news|industry|category|tag|topics?|press-releases?)$/i.test(last)) return false;
    return last.length >= 20 || /\d{5,}/.test(last) || /\.(htm|html|txt|pdf|php|aspx?)$/i.test(last) || u.searchParams.size > 0;
  } catch { return false; }
}

/** Link to the story; if the feed gave an index page, link to a search for the exact headline instead. */
export function NewsLink({ url, headline, children }: { url?: string | null; headline?: string | null; children: ReactNode }) {
  if (isArticleUrl(url)) return <Link href={url}>{children}</Link>;
  if (!headline) return <>{children}</>;
  const host = (() => { try { return url ? new URL(url).hostname.replace(/^www\./, "") : ""; } catch { return ""; } })();
  const q = encodeURIComponent(`"${headline.slice(0, 120)}"${host ? " site:" + host : ""}`);
  return <Link href={`https://www.google.com/search?q=${q}`}>{children}</Link>;
}

/** Pill tabs inside a page, driven by ?tab= so they work without client JavaScript. */
export function Tabs({ base, active, tabs }: { base: string; active: string; tabs: { key: string; label: string; count?: number }[] }) {
  return (
    <nav className="tabs">
      {tabs.map((t) => <a key={t.key} href={`${base}?tab=${t.key}`} className={`tab${active === t.key ? " active" : ""}`}>{t.label}{t.count !== undefined ? <span className="count">{t.count}</span> : null}</a>)}
    </nav>
  );
}

/** Collapsible panel. */
export function Fold({ title, summary, children, open }: { title: string; summary?: ReactNode; children: ReactNode; open?: boolean }) {
  return (
    <details className="acc" open={open}>
      <summary><span>{title}{summary ? <span className="fold-sum">{summary}</span> : null}</span></summary>
      <div className="acc-body" style={{ color: "var(--text)" }}>{children}</div>
    </details>
  );
}

export interface TickerItem { label: string; value: ReactNode }

export function Ticker({ items }: { items: TickerItem[] }) {
  if (!items.length) return null;
  const row = (k: string) => items.map((t, i) => <span key={`${k}${i}`} className="tick">{t.label}<b>{t.value}</b></span>);
  return <div className="ticker" aria-label="Live figures"><div className="ticker-track">{row("a")}{row("b")}</div></div>;
}

export function Page({ title, subtitle, children, active, kicker, hero, heroStats, ticker, dryRun }: {
  title: string; subtitle?: ReactNode; children: ReactNode; active?: Nav; kicker?: string;
  hero?: ReactNode; heroStats?: { label: string; value: ReactNode; soft?: boolean; color?: string }[]; ticker?: TickerItem[]; dryRun?: boolean;
}) {
  return (
    <div className="shell">
      <header className="topbar">
        <a href="/" className="brand"><span className="mark">A</span>Anchorline</a>
        <nav className="pills">
          {LINKS.map((l) => <a key={l.key} href={l.href} className={`pill${active === l.key ? " active" : ""}`}>{l.label}</a>)}
        </nav>
        {dryRun === undefined ? null : <span className={`status${dryRun ? " dry" : ""}`}><span className="dot" />{dryRun ? "Dry run" : "Live · paper"}</span>}
      </header>
      <section className="hero">
        {kicker ? <div className="kicker">{kicker}</div> : null}
        <h1 className={`display${title.length > 26 ? " sm" : ""}`}>{title}</h1>
        {subtitle ? <p className="lede">{subtitle}</p> : null}
        {hero}
        {heroStats?.length ? (
          <div className="hero-stats">
            {heroStats.map((s) => <div key={s.label} className={`hstat${s.soft ? " soft" : ""}`}><div className="v" style={{ color: s.color }}>{s.value}</div><div className="l">{s.label}</div></div>)}
          </div>
        ) : null}
      </section>
      {ticker ? <Ticker items={ticker} /> : null}
      <main style={{ marginTop: 14 }}>{children}</main>
      <footer className="foot">
        <span>Paper trading only (Alpaca paper account, no real money). Not investment advice.</span>
        <span>Refreshes on every visit</span>
      </footer>
    </div>
  );
}

export function Stats({ items, four }: { four?: boolean; items: { label: string; value: ReactNode; note?: ReactNode; color?: string; variant?: "violet" | "mint" }[] }) {
  return (
    <div className={`grid-stats${four ? " four" : ""}`}>
      {items.map((s) => (
        <div key={s.label} className={`stat${s.variant ? " " + s.variant : ""}`}>
          <div className="l">{s.label}</div>
          <div className="v" style={{ color: s.color }}>{s.value}</div>
          {s.note ? <div className="n">{s.note}</div> : null}
        </div>
      ))}
    </div>
  );
}

export function Section({ title, children, note }: { title: string; children: ReactNode; note?: ReactNode }) {
  return (
    <section className="section">
      <h2 className="section-title">{title}</h2>
      {note ? <div className="section-note">{note}</div> : null}
      {children}
    </section>
  );
}

export function Table({ head, rows, empty }: { head: string[]; rows: ReactNode[][]; empty?: string }) {
  if (!rows.length) return <div className="empty">{empty ?? "Nothing yet."}</div>;
  return (
    <div className="tbl-wrap">
      <table className="tbl">
        <thead><tr>{head.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

export function Link({ href, children }: { href?: string | null; children: ReactNode }) {
  return href ? <a href={href} target="_blank" rel="noreferrer noopener">{children}</a> : <>{children}</>;
}

/** Portfolio vs S&P 500, both indexed to 100 at the start. */
export function ValueChart({ points }: { points: { t: string; port: number; spy: number | null }[] }) {
  if (points.length < 2) return <div className="empty">The chart appears once the system has a few snapshots.</div>;
  const W = 900, H = 240, P = { l: 44, r: 12, t: 12, b: 26 };
  const vals = points.flatMap((p) => [p.port, ...(p.spy === null ? [] : [p.spy])]);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = Math.max((hi - lo) * 0.15, 0.25); lo -= pad; hi += pad;
  const x = (i: number) => P.l + (i / (points.length - 1)) * (W - P.l - P.r);
  const y = (v: number) => P.t + (1 - (v - lo) / (hi - lo)) * (H - P.t - P.b);
  const line = (k: "port" | "spy") => points.map((p, i) => (p[k] === null ? null : `${x(i).toFixed(1)},${y(p[k] as number).toFixed(1)}`)).filter(Boolean).join(" ");
  const area = `${P.l},${H - P.b} ${line("port")} ${x(points.length - 1).toFixed(1)},${H - P.b}`;
  const ticks = [lo + (hi - lo) * 0.1, (lo + hi) / 2, hi - (hi - lo) * 0.1];
  const labelAt = [0, Math.floor((points.length - 1) / 2), points.length - 1];
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label="Portfolio value against the S&P 500, indexed to 100">
        <defs><linearGradient id="fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#8b6cf0" stopOpacity="0.45" /><stop offset="1" stopColor="#8b6cf0" stopOpacity="0" /></linearGradient></defs>
        {ticks.map((t, i) => <g key={i}><line x1={P.l} x2={W - P.r} y1={y(t)} y2={y(t)} stroke="#2a2a30" strokeDasharray="3 5" /><text x={P.l - 8} y={y(t) + 4} fill="#6f6d78" fontSize="11" textAnchor="end">{t.toFixed(1)}</text></g>)}
        <line x1={P.l} x2={W - P.r} y1={y(100)} y2={y(100)} stroke="#4a4a55" />
        <polygon points={area} fill="url(#fill)" />
        <polyline points={line("spy")} fill="none" stroke="#b8f5cf" strokeWidth="2" strokeDasharray="5 4" />
        <polyline points={line("port")} fill="none" stroke="#a58cff" strokeWidth="2.5" />
        {labelAt.map((i) => <text key={i} x={x(i)} y={H - 6} fill="#6f6d78" fontSize="11" textAnchor={i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"}>{ist(points[i].t)}</text>)}
      </svg>
      <div className="legend"><span><i style={{ background: "#a58cff" }} />Portfolio</span><span><i style={{ background: "#b8f5cf" }} />S&amp;P 500 (SPY)</span><span>Both start at 100</span></div>
    </div>
  );
}

/** The standard live strip shown under every hero. */
export function tickerFrom(d: { equity: number; portfolioPct: number; spyPct: number | null; holdings: unknown[]; closed: unknown[]; cashPct: number; costByDay: { cost: number }[]; rules: { version: number; data: unknown } | null; lastTickAgeMin: number | null; wins: number; losses: number }): TickerItem[] {
  const r = (d.rules?.data ?? {}) as { max_position_pct?: number; buying_paused?: boolean };
  return [
    { label: "Portfolio", value: money(d.equity) },
    { label: "Since start", value: <span style={{ color: tone(d.portfolioPct) }}>{pct(d.portfolioPct)}</span> },
    { label: "S&P 500", value: pct(d.spyPct) },
    { label: "Open positions", value: d.holdings.length },
    { label: "Completed trades", value: `${d.closed.length} / 20` },
    { label: "Beat the market", value: `${d.wins} of ${d.wins + d.losses}` },
    { label: "Cash", value: `${d.cashPct.toFixed(0)}%` },
    { label: "Per-stock cap", value: `${r.max_position_pct ?? 10}%` },
    { label: "Buying", value: r.buying_paused ? "paused" : "active" },
    { label: "Rules version", value: d.rules?.version ?? 1 },
    { label: "Cost today", value: money(d.costByDay[0]?.cost ?? 0, 2) },
    { label: "Last run", value: d.lastTickAgeMin === null ? "–" : `${d.lastTickAgeMin} min ago` },
  ];
}
