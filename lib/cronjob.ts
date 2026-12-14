/**
 * cron-job.org setup, run from the deployed app so CRONJOB_API_KEY and JOB_SECRET never
 * leave Vercel. API: https://docs.cron-job.org/rest-api.html (Bearer key; GET/PUT /jobs).
 * Times are Asia/Kolkata. The job endpoints decide from Alpaca's calendar whether there is
 * anything to do, so these schedules only need to cover every possible US session.
 */
const API = "https://api.cron-job.org";

function key(): string {
  const k = process.env.CRONJOB_API_KEY?.trim();
  if (!k) throw new Error("Missing environment variable CRONJOB_API_KEY");
  return k;
}

async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  // cron-job.org allows about one request per second: pace calls and retry 429s.
  for (let attempt = 0; ; attempt++) {
    await new Promise((r) => setTimeout(r, attempt === 0 ? 1100 : 3000 * attempt));
    try { return await apiOnce<T>(path, init); }
    catch (e) { if (attempt >= 4 || !String((e as Error).message).includes("HTTP 429")) throw e; }
  }
}

async function apiOnce<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(API + path, {
    method: init?.method ?? "GET", cache: "no-store",
    headers: { Authorization: `Bearer ${key()}`, "Content-Type": "application/json" },
    body: init?.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`cron-job.org HTTP ${res.status}: ${text.slice(0, 200)}`);
  return (text ? JSON.parse(text) : {}) as T;
}

interface CronJob { jobId: number; title: string; url: string; enabled: boolean; lastStatus?: number; nextExecution?: number | null; schedule?: unknown }

export async function cronCheck(): Promise<string> {
  const r = await api<{ jobs: CronJob[] }>("/jobs");
  const ours = r.jobs.filter((j) => j.title.startsWith("anchorline"));
  return `API key works; ${r.jobs.length} job(s) on the account, ${ours.length} Anchorline job(s)` +
    (ours.length ? `: ${ours.map((j) => `${j.title} [${j.enabled ? "on" : "off"}, last status ${j.lastStatus ?? "-"}]`).join("; ")}` : "");
}

const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const every = (step: number) => range(0, 59).filter((m) => m % step === 0);

/** The four schedules. US sessions (9:30-16:00 ET, earlier on half days) fall between 19:00 and 02:30 IST. */
export function plannedJobs(baseUrl: string) {
  return [
    // Market window: 16:00-03:59 IST, every 5 minutes, Monday evening to Saturday early morning (IST).
    { title: "anchorline tick (market window)", path: "/api/jobs/tick", hours: [...range(16, 23), ...range(0, 3)], minutes: every(5), wdays: range(1, 6) },
    // Quiet hours: 04:00-15:59 IST every day, every 30 minutes (keeps news fresh; Sunday evening has no session).
    { title: "anchorline tick (quiet hours)", path: "/api/jobs/tick", hours: range(4, 15), minutes: [0, 30], wdays: [-1] },
    { title: "anchorline inbox", path: "/api/jobs/inbox", hours: [-1], minutes: every(15), wdays: [-1] },
    // Two minutes after a tick, so the database is usually already awake.
    { title: "anchorline health", path: "/api/jobs/health", hours: [-1], minutes: [2, 32], wdays: [-1] },
  ].map((j) => ({ ...j, url: baseUrl.replace(/\/$/, "") + j.path }));
}

export async function cronSetup(baseUrl: string): Promise<string[]> {
  const secret = process.env.JOB_SECRET?.trim();
  if (!secret) throw new Error("Missing environment variable JOB_SECRET");
  const existing = (await api<{ jobs: CronJob[] }>("/jobs")).jobs;
  const out: string[] = [];
  for (const p of plannedJobs(baseUrl)) {
    const job = {
      enabled: true, title: p.title, url: p.url, saveResponses: true, requestMethod: 0, requestTimeout: 30,
      redirectSuccess: false,
      schedule: { timezone: "Asia/Kolkata", expiresAt: 0, hours: p.hours, mdays: [-1], minutes: p.minutes, months: [-1], wdays: p.wdays },
      extendedData: { headers: { Authorization: `Bearer ${secret}` }, body: "" },
      // e-mail the account owner if a job keeps failing or gets disabled
      notification: { onFailure: true, onSuccess: false, onDisable: true },
    };
    const found = existing.find((j) => j.title === p.title);
    if (found) {
      await api(`/jobs/${found.jobId}`, { method: "PATCH", body: { job } });
      out.push(`${p.title}: updated (id ${found.jobId})`);
    } else {
      const r = await api<{ jobId: number }>("/jobs", { method: "PUT", body: { job } });
      out.push(`${p.title}: created (id ${r.jobId})`);
    }
  }
  return out;
}
