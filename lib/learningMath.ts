/** Pure learning formulas from the rubric. Learning never touches the rules table. */

export const WIN_LOSS_BAND_PCT = 0.25;

export function classifyOutcome(tradeReturnPct: number, spyReturnPct: number): { excess: number; outcome: "win" | "loss" | "neutral" } {
  const excess = tradeReturnPct - spyReturnPct;
  if (excess > WIN_LOSS_BAND_PCT) return { excess, outcome: "win" };
  if (excess < -WIN_LOSS_BAND_PCT) return { excess, outcome: "loss" };
  return { excess, outcome: "neutral" };
}

export function trustFrom(startingTrust: number, wins: number, losses: number): number {
  return (5 * startingTrust + wins) / (5 + wins + losses);
}

export function eventMultiplierFrom(wins: number, losses: number): number {
  return 0.5 + (2.5 + wins) / (5 + wins + losses);
}

/** Sell reasons that are excluded from learning (forced by rules or faults). */
export function excludedFromLearning(sellReason: string | null | undefined): boolean {
  return ["rule_change", "sell_all", "banned", "system_fault", "manual", "trim"].includes(sellReason ?? "");
}
