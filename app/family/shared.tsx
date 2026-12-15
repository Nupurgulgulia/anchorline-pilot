import type { FamilyView, Risk } from "@/lib/families";

const RISK_STYLE: Record<Risk, { bg: string; fg: string }> = {
  "Very conservative": { bg: "#b8f5cf", fg: "#0e0e10" },
  Conservative: { bg: "#8fe3b0", fg: "#0e0e10" },
  Moderate: { bg: "#d8f08a", fg: "#0e0e10" },
  Balanced: { bg: "#ffd27a", fg: "#0e0e10" },
  Growth: { bg: "#a58cff", fg: "#ffffff" },
  Aggressive: { bg: "#ff7a7a", fg: "#0e0e10" },
};

export function RiskBadge({ risk }: { risk: Risk }) {
  const s = RISK_STYLE[risk];
  return <span className="badge" style={{ background: s.bg, color: s.fg }}>{risk}</span>;
}

export function LimitLine({ v }: { v: FamilyView }) {
  const txt = v.limit.status === "beyond" ? `Past the family's ${v.family.lossLimitPct}% loss limit`
    : v.limit.status === "near" ? `Close to the ${v.family.lossLimitPct}% loss limit (${v.limit.usedPct.toFixed(0)}% used)`
    : `Within the ${v.family.lossLimitPct}% loss limit${v.limit.usedPct > 0 ? ` (${v.limit.usedPct.toFixed(0)}% used)` : ""}`;
  const color = v.limit.status === "beyond" ? "var(--down)" : v.limit.status === "near" ? "var(--warn)" : "var(--up)";
  return <span style={{ color }}>{txt}</span>;
}

export function InvestBar({ invested, cash }: { invested: number; cash: number }) {
  const total = invested + cash || 1;
  const w = Math.max(0, Math.min(100, (invested / total) * 100));
  return <div className="bar" title={`Invested ${w.toFixed(0)}%, cash ${(100 - w).toFixed(0)}%`}><div style={{ width: `${w}%` }} /></div>;
}
