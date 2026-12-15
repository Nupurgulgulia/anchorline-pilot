import type { CSSProperties, ReactNode } from "react";

export const money = (v: number | null | undefined, d = 0) =>
  v === null || v === undefined || !Number.isFinite(v) ? "–" : `${v < 0 ? "-" : ""}$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
export const pct = (v: number | null | undefined, d = 2, sign = true) =>
  v === null || v === undefined || !Number.isFinite(v) ? "–" : `${sign && v > 0 ? "+" : ""}${v.toFixed(d)}%`;
export const ist = (iso: string | null | undefined) =>
  !iso ? "–" : new Date(iso.replace(" ", "T").replace(/\+00$/, "Z")).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
export const tone = (v: number | null | undefined) => (v === null || v === undefined ? undefined : v > 0 ? "#1a7f37" : v < 0 ? "#b42318" : undefined);

const card: CSSProperties = { background: "#fff", border: "1px solid #e6e4dc", borderRadius: 10, padding: "14px 16px" };

export function Page({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children: ReactNode }) {
  return (
    <main style={{ maxWidth: 1100, margin: "0 auto", lineHeight: 1.45 }}>
      <nav style={{ fontSize: 13, marginBottom: 10, color: "#666" }}>
        <a href="/">Anchorline pilot</a> · <a href="/karthik">Karthik</a> · <a href="/family">Families</a> · <a href="/anand">Mr Anand</a>
      </nav>
      <h1 style={{ margin: "4px 0 2px", fontSize: 26 }}>{title}</h1>
      {subtitle ? <div style={{ color: "#555", marginBottom: 16, fontSize: 14 }}>{subtitle}</div> : null}
      {children}
      <footer style={{ marginTop: 28, fontSize: 12, color: "#777" }}>
        Paper trading only (Alpaca paper account, no real money). Not investment advice. Page refreshes on every visit.
      </footer>
    </main>
  );
}

export function Stats({ items }: { items: { label: string; value: ReactNode; note?: ReactNode; color?: string }[] }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 10, marginBottom: 16 }}>
      {items.map((s) => (
        <div key={s.label} style={card}>
          <div style={{ fontSize: 12, color: "#666", textTransform: "uppercase", letterSpacing: 0.4 }}>{s.label}</div>
          <div style={{ fontSize: 22, fontWeight: 600, color: s.color }}>{s.value}</div>
          {s.note ? <div style={{ fontSize: 12, color: "#666" }}>{s.note}</div> : null}
        </div>
      ))}
    </div>
  );
}

export function Section({ title, children, note }: { title: string; children: ReactNode; note?: ReactNode }) {
  return (
    <section style={{ ...card, marginBottom: 14 }}>
      <h2 style={{ fontSize: 17, margin: "0 0 8px" }}>{title}</h2>
      {note ? <div style={{ fontSize: 13, color: "#666", marginBottom: 8 }}>{note}</div> : null}
      {children}
    </section>
  );
}

export function Table({ head, rows, empty }: { head: string[]; rows: ReactNode[][]; empty?: string }) {
  if (!rows.length) return <div style={{ color: "#777", fontSize: 14 }}>{empty ?? "Nothing yet."}</div>;
  return (
    <div style={{ overflowX: "auto" }}>
      <table style={{ borderCollapse: "collapse", width: "100%", fontSize: 13 }}>
        <thead><tr>{head.map((h) => <th key={h} style={{ textAlign: "left", borderBottom: "1px solid #ddd", padding: "5px 6px", color: "#555", whiteSpace: "nowrap" }}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} style={{ borderBottom: "1px solid #f0eee8", padding: "5px 6px", verticalAlign: "top" }}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

export function Link({ href, children }: { href?: string | null; children: ReactNode }) {
  return href ? <a href={href} target="_blank" rel="noreferrer noopener">{children}</a> : <>{children}</>;
}
