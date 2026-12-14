import { timingSafeEqual } from "node:crypto";
import { migrate } from "@/lib/migrate";
import { selfTest } from "@/lib/selftest";
import { redact } from "@/lib/env";
import { q } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function authorised(req: Request): boolean {
  const secret = process.env.JOB_SECRET ?? "";
  const given = (req.headers.get("authorization") ?? "").replace(/^Bearer /, "");
  return !!secret && given.length === secret.length && timingSafeEqual(Buffer.from(given), Buffer.from(secret));
}

/** Protected maintenance actions, answered synchronously: migrate | selftest | status | requeue. Never returns secrets. */
export async function POST(req: Request, ctx: { params: Promise<{ action: string }> }) {
  if (!authorised(req)) return Response.json({ ok: false }, { status: 401 });
  const { action } = await ctx.params;
  try {
    if (action === "migrate") return Response.json({ ok: true, result: await migrate() });
    if (action === "selftest") {
      const checks = await selfTest();
      return Response.json({ ok: checks.every((c) => c.ok), checks });
    }
    if (action === "requeue") {
      // Put back items that were marked read but produced no signal (e.g. after a reader bug), for a fresh read.
      const rows = await q(`UPDATE news_items n SET status='new', ai_attempts=0 WHERE status='read'
        AND NOT EXISTS (SELECT 1 FROM signals s WHERE s.news_id=n.id) RETURNING id`);
      return Response.json({ ok: true, requeued: rows.length });
    }
    if (action === "status") {
      const [news, signals, trades, runs, ai, top] = await Promise.all([
        q(`SELECT source_key, status, count(*)::int n FROM news_items GROUP BY 1,2 ORDER BY 1,2`),
        q(`SELECT status, count(*)::int n FROM signals GROUP BY 1 ORDER BY 1`),
        q(`SELECT status, count(*)::int n FROM trades GROUP BY 1 ORDER BY 1`),
        q(`SELECT job, success, started_at::text, left(summary, 400) summary FROM runs ORDER BY id DESC LIMIT 5`),
        q(`SELECT count(*)::int calls, sum(cost_usd)::float cost, sum(CASE WHEN ok THEN 0 ELSE 1 END)::int failed FROM ai_calls WHERE called_at > now() - interval '24 hours'`),
        q(`SELECT s.symbol, s.event_type, s.direction, s.materiality, s.confidence::float, s.score::float, s.status, left(coalesce(s.reject_reason,''),120) reject, n.source_key, left(n.headline,100) headline
             FROM signals s JOIN news_items n ON n.id=s.news_id ORDER BY s.score DESC NULLS LAST LIMIT 12`),
      ]);
      return Response.json({ ok: true, news, signals, trades, runs, ai_24h: ai[0], top_signals: top });
    }
    return Response.json({ ok: false, error: "unknown action" }, { status: 404 });
  } catch (e) {
    return Response.json({ ok: false, error: redact(String((e as Error).message)).slice(0, 500) }, { status: 500 });
  }
}
