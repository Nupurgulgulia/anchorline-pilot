/** Create tables and seed sources, event multipliers and rules version 1. Safe to re-run. */
import { config } from "dotenv";
config({ path: ".env.local" });
import { readFileSync } from "node:fs";
import { q } from "../lib/db";
import { DEFAULT_RULES } from "../lib/rules";
import { EVENT_TYPES } from "../lib/scoring";

const SOURCES: [string, string, number][] = [
  ["sec_8k", "SEC 8-K filings (EDGAR)", 0.8],
  ["us_gov", "US government releases", 0.8],
  ["company_pr", "Company press releases", 0.7],
  ["benzinga", "Benzinga via Alpaca news", 0.6],
  ["blog", "Blogs and aggregators", 0.3],
  ["social", "Social media / anonymous", 0.15],
];

async function main() {
  const ddl = readFileSync("db/schema.sql", "utf8").split(/;\s*$/m).map((s) => s.trim()).filter((s) => s && !/^--[^\n]*$/.test(s));
  for (const stmt of ddl) await q(stmt);
  for (const [key, name, t] of SOURCES) {
    await q(`INSERT INTO sources (key, name, starting_trust, current_trust) VALUES ($1,$2,$3,$3) ON CONFLICT (key) DO NOTHING`, [key, name, t]);
  }
  for (const e of EVENT_TYPES) await q(`INSERT INTO event_multipliers (event_type) VALUES ($1) ON CONFLICT DO NOTHING`, [e]);
  await q(`INSERT INTO rules (version, data, changed_by, summary) VALUES (1, $1, 'seed', 'Rules version 1: defaults from the rubric') ON CONFLICT DO NOTHING`,
    [JSON.stringify(DEFAULT_RULES)]);
  const v = await q<{ version: number }>(`SELECT MAX(version) AS version FROM rules`);
  console.log(`schema ok, ${ddl.length} statements; active rules version ${v[0].version}`);
}
main().catch((e) => { console.error(e.message); process.exit(1); });
