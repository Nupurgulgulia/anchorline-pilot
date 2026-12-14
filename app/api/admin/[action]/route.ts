import { timingSafeEqual } from "node:crypto";
import { migrate } from "@/lib/migrate";
import { selfTest } from "@/lib/selftest";
import { redact } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function authorised(req: Request): boolean {
  const secret = process.env.JOB_SECRET ?? "";
  const given = (req.headers.get("authorization") ?? "").replace(/^Bearer /, "");
  return !!secret && given.length === secret.length && timingSafeEqual(Buffer.from(given), Buffer.from(secret));
}

/** Protected maintenance actions, answered synchronously: migrate | selftest. Never returns secrets. */
export async function POST(req: Request, ctx: { params: Promise<{ action: string }> }) {
  if (!authorised(req)) return Response.json({ ok: false }, { status: 401 });
  const { action } = await ctx.params;
  try {
    if (action === "migrate") return Response.json({ ok: true, result: await migrate() });
    if (action === "selftest") {
      const checks = await selfTest();
      return Response.json({ ok: checks.every((c) => c.ok), checks });
    }
    return Response.json({ ok: false, error: "unknown action" }, { status: 404 });
  } catch (e) {
    return Response.json({ ok: false, error: redact(String((e as Error).message)).slice(0, 500) }, { status: 500 });
  }
}
