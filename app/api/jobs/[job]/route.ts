import { after } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { runHealth, runTick } from "@/lib/jobs";
import { redact } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300; // Vercel Hobby with Fluid compute allows up to 300 s

const JOBS: Record<string, () => Promise<string>> = {
  tick: () => runTick(),
  health: () => runHealth(),
  inbox: async () => (await import("@/lib/inbox")).runInbox(),
};

function authorised(req: Request): boolean {
  const secret = process.env.JOB_SECRET ?? "";
  const cronSecret = process.env.CRON_SECRET ?? "";
  if (!secret) return false;
  const header = req.headers.get("authorization") ?? "";
  const given = header.startsWith("Bearer ") ? header.slice(7) : new URL(req.url).searchParams.get("key") ?? "";
  const eq = (a: string, b: string) => !!b && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
  return eq(given, secret) || eq(given, cronSecret);
}

/**
 * Replies within milliseconds (cron-job.org waits at most 30 s and reads at most 64 KB) and
 * finishes the work in the background with after(). Always 200 once authorised, so a failing
 * run never makes cron-job.org disable the job; failures go to the run log and the team alert.
 */
async function handle(req: Request, ctx: { params: Promise<{ job: string }> }) {
  if (!authorised(req)) return Response.json({ ok: false }, { status: 401 });
  const { job } = await ctx.params;
  const fn = JOBS[job];
  if (!fn) return Response.json({ ok: false, error: "unknown job" }, { status: 404 });
  // ?wait=1 (manual testing only): run in the foreground and return the run log
  if (new URL(req.url).searchParams.get("wait") === "1") {
    try { return Response.json({ ok: true, job, log: redact(await fn()).slice(0, 50_000) }); }
    catch (e) { return Response.json({ ok: false, job, error: redact(String((e as Error).message)).slice(0, 2000) }); }
  }
  after(async () => {
    try { await fn(); } catch (e) { console.error(`job ${job} crashed`, (e as Error).message); }
  });
  return Response.json({ ok: true, job, accepted: new Date().toISOString() });
}

export const GET = handle;
export const POST = handle;
