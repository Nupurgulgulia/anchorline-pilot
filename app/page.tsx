import { q } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function Home() {
  let runs: { job: string; started_at: string; success: boolean | null; summary: string | null }[] = [];
  try {
    runs = await q(`SELECT job, started_at::text, success, summary FROM runs ORDER BY started_at DESC LIMIT 15`);
  } catch { /* shown as empty */ }
  return (
    <main style={{ maxWidth: 900, margin: "0 auto" }}>
      <h1>Anchorline pilot</h1>
      <p>Dashboard views arrive in Slice 3. Recent scheduled runs:</p>
      <ul>
        {runs.map((r, i) => (
          <li key={i}><b>{r.job}</b> {r.started_at} — {r.success === null ? "running" : r.success ? "ok" : "had failures"}</li>
        ))}
      </ul>
    </main>
  );
}
