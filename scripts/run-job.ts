/** Run a job locally against .env.local: npm run job -- tick | health | inbox */
import { config } from "dotenv";
config({ path: ".env.local" });

async function main() {
  const job = process.argv[2] ?? "tick";
  const jobs = await import("../lib/jobs");
  const out = job === "health" ? await jobs.runHealth() : job === "inbox" ? await (await import("../lib/inbox")).runInbox() : await jobs.runTick();
  console.log(out);
}
main().then(() => process.exit(0), (e) => { console.error(e.message); process.exit(1); });
