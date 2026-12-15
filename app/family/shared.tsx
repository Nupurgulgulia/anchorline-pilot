import type { FamilyView, Risk } from "@/lib/families";

const RISK_COLOR: Record<Risk, string> = {
  "Very conservative": "#1d6f42", Conservative: "#2f8a57", Moderate: "#6b7d1f", Balanced: "#9a6b00", Growth: "#b4541a", Aggressive: "#b42318",
};

export function RiskBadge({ risk }: { risk: Risk }) {
  return <span style={{ fontSize: 11, fontWeight: 600, color: "#fff", background: RISK_COLOR[risk], borderRadius: 10, padding: "2px 8px", whiteSpace: "nowrap" }}>{risk}</span>;
}

export function LimitLine({ v }: { v: FamilyView }) {
  const txt = v.limit.status === "beyond" ? `Past the family's ${v.family.lossLimitPct}% loss limit`
    : v.limit.status === "near" ? `Close to the ${v.family.lossLimitPct}% loss limit (${v.limit.usedPct.toFixed(0)}% used)`
    : `Within the ${v.family.lossLimitPct}% loss limit${v.limit.usedPct > 0 ? ` (${v.limit.usedPct.toFixed(0)}% used)` : ""}`;
  const color = v.limit.status === "beyond" ? "#b42318" : v.limit.status === "near" ? "#9a6b00" : "#1a7f37";
  return <span style={{ color }}>{txt}</span>;
}

export function InvestBar({ invested, cash }: { invested: number; cash: number }) {
  const total = invested + cash || 1;
  const w = Math.max(0, Math.min(100, (invested / total) * 100));
  return (
    <div title={`Invested ${w.toFixed(0)}%, cash ${(100 - w).toFixed(0)}%`} style={{ display: "flex", height: 8, borderRadius: 4, overflow: "hidden", background: "#e9e7df", margin: "6px 0 2px" }}>
      <div style={{ width: `${w}%`, background: "#2f6fb0" }} />
    </div>
  );
}
